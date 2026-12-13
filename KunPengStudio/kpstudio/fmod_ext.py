# -*- coding: utf-8 -*-
"""Live FMOD Studio playback using the ATS installation's own runtime.

The studio only controls parameters; audio is rendered by FMOD on this machine.
No FMOD SDK is redistributed: ``fmodstudio.dll`` and ``master.bank`` come from
the installed game / the bundled 13 KB bus definition.
"""
from __future__ import annotations

import ctypes
import os
import threading
import time
import uuid

from . import paths

HEADER_VERSION = 0x0002030B  # FMOD 2.3.11 (ATS 1.6x)
MASTER = 'master.bank'
MASTER_STRINGS = 'master.strings.bank'


class AudioUnavailable(RuntimeError):
    pass


class _GUID(ctypes.Structure):
    _fields_ = [('Data1', ctypes.c_uint32), ('Data2', ctypes.c_uint16),
                ('Data3', ctypes.c_uint16), ('Data4', ctypes.c_ubyte * 8)]


def _guid(s: str) -> _GUID:
    u = uuid.UUID(s)
    g = _GUID()
    g.Data1, g.Data2, g.Data3 = u.fields[0], u.fields[1], u.fields[2]
    for i, b in enumerate(u.bytes[8:]):
        g.Data4[i] = b
    return g


def _sig(fn, args, res=ctypes.c_int):
    fn.argtypes = args
    fn.restype = res


def parse_guids_text(text: str) -> dict[str, str]:
    out = {}
    for line in text.splitlines():
        line = line.strip()
        if not line.startswith('{'):
            continue
        try:
            g, path = line.split('}', 1)
            path = path.strip()
            out[path] = g.strip('{')
        except ValueError:
            continue
    return out


class AudioBridge:
    def __init__(self):
        self._lock = threading.RLock()
        self._dll = None
        self._system = None
        self._banks: dict[str, ctypes.c_void_p] = {}
        self._events: dict[tuple[str, str], ctypes.c_void_p] = {}
        self._instances: dict[int, dict] = {}
        self._next = 1
        self._running = False
        self._thread = None
        self._error = ''
        self._initialized = False

    # ----------------------------------------------------------- lifecycle
    def available(self) -> bool:
        return paths.fmod_studio_dll() is not None and os.path.isfile(
            os.path.join(paths.AUDIO_DIR, 'master', MASTER))

    def status(self) -> dict:
        states = {}
        if self._initialized and self._dll:
            for h, item in list(self._instances.items()):
                try:
                    st = ctypes.c_int(0)
                    self._dll.FMOD_Studio_EventInstance_GetPlaybackState(
                        item['inst'], ctypes.byref(st))
                    states[h] = st.value
                except Exception:
                    states[h] = -1
        return {
            'available': self.available(),
            'initialized': self._initialized,
            'playing': len(self._instances),
            'dll': paths.fmod_studio_dll(),
            'error': self._error,
            'handles': sorted(self._instances),
            'states': states,
        }

    def _init(self) -> None:
        if self._initialized:
            return
        dll_path = paths.fmod_studio_dll()
        if not dll_path or not os.path.isfile(dll_path):
            raise AudioUnavailable('找不到 fmodstudio.dll，请确认已安装 ATS')
        master_dir = os.path.join(paths.AUDIO_DIR, 'master')
        master = os.path.join(master_dir, MASTER)
        strings = os.path.join(master_dir, MASTER_STRINGS)
        if not os.path.isfile(master):
            raise AudioUnavailable('缺少随包的 master.bank')
        os.add_dll_directory(os.path.dirname(dll_path))
        dll = ctypes.WinDLL(dll_path)
        _sig(dll.FMOD_Studio_System_Create, [ctypes.POINTER(ctypes.c_void_p), ctypes.c_uint])
        _sig(dll.FMOD_Studio_System_Initialize,
             [ctypes.c_void_p, ctypes.c_int, ctypes.c_uint, ctypes.c_uint, ctypes.c_void_p])
        _sig(dll.FMOD_Studio_System_LoadBankFile,
             [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_uint, ctypes.POINTER(ctypes.c_void_p)])
        _sig(dll.FMOD_Studio_System_GetEventByID,
             [ctypes.c_void_p, ctypes.POINTER(_GUID), ctypes.POINTER(ctypes.c_void_p)])
        _sig(dll.FMOD_Studio_System_Update, [ctypes.c_void_p])
        _sig(dll.FMOD_Studio_EventDescription_CreateInstance,
             [ctypes.c_void_p, ctypes.POINTER(ctypes.c_void_p)])
        _sig(dll.FMOD_Studio_EventInstance_SetParameterByName,
             [ctypes.c_void_p, ctypes.c_char_p, ctypes.c_float, ctypes.c_int])
        _sig(dll.FMOD_Studio_EventInstance_SetVolume, [ctypes.c_void_p, ctypes.c_float])
        _sig(dll.FMOD_Studio_EventInstance_Start, [ctypes.c_void_p])
        _sig(dll.FMOD_Studio_EventInstance_GetPlaybackState,
             [ctypes.c_void_p, ctypes.POINTER(ctypes.c_int)])
        _sig(dll.FMOD_Studio_EventInstance_Stop, [ctypes.c_void_p, ctypes.c_int])
        _sig(dll.FMOD_Studio_EventInstance_Release, [ctypes.c_void_p])
        _sig(dll.FMOD_Studio_System_Release, [ctypes.c_void_p])

        system = ctypes.c_void_p()
        rc = dll.FMOD_Studio_System_Create(ctypes.byref(system), HEADER_VERSION)
        if rc != 0:
            raise AudioUnavailable(f'FMOD System_Create 失败: {rc}')
        rc = dll.FMOD_Studio_System_Initialize(system, 64, 0, 0, None)
        if rc != 0:
            raise AudioUnavailable(f'FMOD 初始化失败: {rc}')
        self._dll = dll
        self._system = system
        self._load_bank(master)
        if os.path.isfile(strings):
            self._load_bank(strings)
        self._initialized = True
        self._error = ''
        self._running = True
        self._thread = threading.Thread(target=self._loop, name='fmod-update', daemon=True)
        self._thread.start()

    def close(self) -> None:
        self._running = False
        try:
            if self._system and self._dll:
                self._dll.FMOD_Studio_System_Release(self._system)
        except Exception:
            pass
        self._initialized = False

    def _loop(self) -> None:
        while self._running:
            try:
                self._dll.FMOD_Studio_System_Update(self._system)
            except Exception:
                pass
            time.sleep(0.016)

    def _load_bank(self, path: str) -> ctypes.c_void_p:
        path = os.path.abspath(path)
        if path in self._banks:
            return self._banks[path]
        bank = ctypes.c_void_p()
        rc = self._dll.FMOD_Studio_System_LoadBankFile(
            self._system, path.encode('utf-8'), 0, ctypes.byref(bank))
        if rc != 0:
            raise AudioUnavailable(f'加载 bank 失败 {os.path.basename(path)}: {rc}')
        self._banks[path] = bank
        return bank

    # ------------------------------------------------------------- playback
    def play(self, bank_path: str, guids_path: str, event_path: str,
             params: dict | None = None, volume: float = 0.8) -> dict:
        with self._lock:
            self._init()
            if not os.path.isfile(bank_path):
                raise AudioUnavailable(f'bank 不存在: {bank_path}')
            self._load_bank(bank_path)
            key = (os.path.abspath(bank_path), event_path)
            ev = self._events.get(key)
            if ev is None:
                guid = None
                if guids_path and os.path.isfile(guids_path):
                    try:
                        guids = parse_guids_text(open(guids_path, encoding='utf-8', errors='replace').read())
                        guid = guids.get('event:/' + event_path.lstrip('/'))
                    except OSError:
                        guid = None
                if not guid:
                    raise AudioUnavailable(f'找不到事件 GUID: {event_path}')
                ev = ctypes.c_void_p()
                rc = self._dll.FMOD_Studio_System_GetEventByID(
                    self._system, ctypes.byref(_guid(guid)), ctypes.byref(ev))
                if rc != 0:
                    raise AudioUnavailable(f'取事件失败 {event_path}: {rc}')
                self._events[key] = ev
            inst = ctypes.c_void_p()
            rc = self._dll.FMOD_Studio_EventDescription_CreateInstance(ev, ctypes.byref(inst))
            if rc != 0:
                raise AudioUnavailable(f'创建实例失败: {rc}')
            self._dll.FMOD_Studio_EventInstance_SetVolume(inst, float(volume))
            applied = {}
            params = dict(params or {})
            # Engine events are gated by a "play" parameter whose default is 0;
            # without it the event stops at its first sustain point.
            params.setdefault('play', 1.0)
            for name, value in params.items():
                rc = self._dll.FMOD_Studio_EventInstance_SetParameterByName(
                    inst, str(name).encode('utf-8'), float(value), 0)
                if rc == 0:
                    applied[name] = value
            rc = self._dll.FMOD_Studio_EventInstance_Start(inst)
            if rc != 0:
                raise AudioUnavailable(f'播放失败: {rc}')
            handle = self._next
            self._next += 1
            self._instances[handle] = {'inst': inst, 'bank': bank_path, 'event': event_path,
                                       'params': applied}
            return {'ok': True, 'handle': handle, 'event': event_path,
                    'params': applied, 'volume': volume}

    def set_params(self, handle: int, params: dict) -> dict:
        with self._lock:
            item = self._instances.get(int(handle))
            if not item:
                return {'ok': False, 'error': 'no such handle'}
            applied = {}
            for name, value in (params or {}).items():
                rc = self._dll.FMOD_Studio_EventInstance_SetParameterByName(
                    item['inst'], str(name).encode('utf-8'), float(value), 0)
                if rc == 0:
                    applied[name] = value
                    item['params'][name] = value
            return {'ok': True, 'handle': int(handle), 'params': applied}

    def stop(self, handle: int | None = None) -> dict:
        with self._lock:
            handles = [int(handle)] if handle is not None else list(self._instances)
            stopped = []
            for h in handles:
                item = self._instances.pop(h, None)
                if not item:
                    continue
                try:
                    self._dll.FMOD_Studio_EventInstance_Stop(item['inst'], 0)
                except Exception:
                    pass
                try:
                    self._dll.FMOD_Studio_EventInstance_Release(item['inst'])
                except Exception:
                    pass
                stopped.append(h)
            return {'ok': True, 'stopped': stopped}

    def set_volume(self, handle: int, volume: float) -> dict:
        with self._lock:
            item = self._instances.get(int(handle))
            if not item:
                return {'ok': False, 'error': 'no such handle'}
            self._dll.FMOD_Studio_EventInstance_SetVolume(item['inst'], float(volume))
            return {'ok': True, 'handle': int(handle), 'volume': float(volume)}


BRIDGE = AudioBridge()
