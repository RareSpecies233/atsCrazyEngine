# -*- coding: utf-8 -*-
"""Local HTTP API + static file server for KunPeng Powertrain Studio."""
from __future__ import annotations

import base64
import json
import mimetypes
import os
import threading
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

from . import __app_name__, __version__, catalog, paths, presets, project as P, sound
from . import model as M
from .export import build_export, preview as export_preview
from .fmod_ext import BRIDGE
from .powertrain import ModModel
from .source import add_manual_source, discover_sources, get_source

_MODELS: dict[str, ModModel] = {}
_SOUNDS: dict[str, sound.SoundIndex] = {}
_LOCK = threading.RLock()
_SESSION: dict = {'project': None, 'assets_dir': ''}

MIME = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
    '.ico': 'image/x-icon',
    '.map': 'application/json',
}


def load_model(sid: str) -> ModModel:
    with _LOCK:
        if sid not in _MODELS:
            _MODELS[sid] = ModModel.load(get_source(sid))
        return _MODELS[sid]


def _sound(sid: str) -> sound.SoundIndex:
    mm = load_model(sid)
    if sid not in _SOUNDS:
        _SOUNDS[sid] = sound.SoundIndex(mm)
    return _SOUNDS[sid]


def _adopt(body: dict) -> dict:
    p = P.normalize(body.get('project') or {})
    if _SESSION.get('assets_dir'):
        p['_assets_dir'] = _SESSION['assets_dir']
    _SESSION['project'] = p
    return p


class Handler(BaseHTTPRequestHandler):
    server_version = 'KunPengStudio/' + __version__

    def log_message(self, fmt, *args):
        if '/api/' in (args[0] if args else ''):
            return
        print('[web]', fmt % args)

    # ------------------------------------------------------------- plumbing
    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header('Content-Type', ctype)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def _json(self, obj, code: int = 200) -> None:
        self._send(code, json.dumps(obj, ensure_ascii=False, default=str).encode('utf-8'),
                   'application/json; charset=utf-8')

    def _body(self) -> dict:
        n = int(self.headers.get('Content-Length') or 0)
        if not n:
            return {}
        raw = self.rfile.read(n)
        if not raw:
            return {}
        return json.loads(raw.decode('utf-8'))

    def _static(self, rel: str) -> None:
        rel = rel.lstrip('/') or 'index.html'
        path = os.path.normpath(os.path.join(paths.WEB_DIR, rel))
        if not path.startswith(os.path.normpath(paths.WEB_DIR)) or not os.path.isfile(path):
            self._send(404, b'not found', 'text/plain; charset=utf-8')
            return
        with open(path, 'rb') as f:
            data = f.read()
        ctype = MIME.get(os.path.splitext(path)[1].lower(),
                         mimetypes.guess_type(path)[0] or 'application/octet-stream')
        self._send(200, data, ctype)

    def _qs(self) -> dict:
        return {k: v[0] for k, v in parse_qs(urlparse(self.path).query).items()}

    # ----------------------------------------------------------------- GET
    def do_GET(self) -> None:
        p = urlparse(self.path).path
        try:
            if p == '/api/health':
                self._json({
                    'ok': True,
                    'app': __app_name__,
                    'version': __version__,
                    'ats_dir': paths.ats_user_dir(),
                    'mod_dir': paths.ats_mod_dir(),
                    'workshop_dirs': paths.workshop_dirs(),
                    'ats_install': paths.ats_install_dir(),
                    'audio': BRIDGE.status(),
                    'catalog_trucks': len(catalog.trucks()),
                    'projects': len(P.list_projects()),
                    'output_dir': paths.OUTPUT_DIR,
                })
            elif p == '/api/sources':
                srcs = discover_sources(force=self._qs().get('force') == '1')
                self._json({'sources': [s.to_json() for s in srcs],
                            'mod_dir': paths.ats_mod_dir(),
                            'ats_dir': paths.ats_user_dir()})
            elif p == '/api/projects':
                self._json({'projects': P.list_projects(), 'recent': P.recent()})
            elif p == '/api/chassis':
                self._json(catalog.catalog_json())
            elif p == '/api/audio/status':
                self._json(BRIDGE.status())
            elif p.startswith('/api/'):
                self._json({'error': 'unknown endpoint'}, 404)
            else:
                self._static(p)
        except Exception:
            self._json({'error': traceback.format_exc()}, 500)

    # ---------------------------------------------------------------- POST
    def do_POST(self) -> None:
        p = urlparse(self.path).path
        try:
            body = self._body()
            if p == '/api/open':
                sid = body.get('id') or body.get('path')
                if not sid:
                    raise KeyError('id')
                mm = load_model(sid)
                self._json({
                    'model': mm.json(),
                    'catalog': catalog.catalog_json(),
                    'audio': BRIDGE.status(),
                    'defaults': dict(M.DEFAULT_VEHICLE),
                    'sound': _sound(sid).status(),
                })
            elif p == '/api/discover_path':
                s = add_manual_source(body['path'])
                self._json({'source': s.to_json()})
            elif p == '/api/simulate':
                sim = M.simulate(body.get('engine'), body.get('transmission'),
                                 body.get('vehicle'))
                self._json({'sim': sim})
            elif p == '/api/preset':
                mm = load_model(body['id'])
                tune = presets.recommended(
                    mm,
                    target_hp=float(body.get('target_hp', 4000)),
                    target_top_kmh=float(body.get('target_top', 320)),
                    base_rpm=float(body.get('base_rpm', 4000)),
                    rpm_limit=float(body.get('rpm_limit', 9000)),
                    driving_gears=int(body.get('driving_gears', 3)),
                    ratio_step=float(body.get('ratio_step', 1.45)),
                    crawl_factor=float(body.get('crawl_factor', 1.9)),
                    reverse_top_kmh=float(body.get('reverse_top', 12)),
                    reverse_gears=int(body.get('reverse_gears', 1)),
                    reverse_step=float(body.get('reverse_step', 1.5)),
                    wheel_circumference=float(body.get('wheel_circumference',
                                                       M.DEFAULT_WHEEL_CIRCUMFERENCE)),
                )
                stats = presets.preset_stats(mm, tune, body.get('vehicle'))
                self._json({'tune': tune, 'stats': stats})
            elif p == '/api/sound/channels':
                mm = load_model(body['id'])
                self._json(_sound(body['id']).channels(body['engine']))
            elif p == '/api/sound/refs':
                self._json({'refs': _sound(body['id']).refs_json(),
                            'banks': _sound(body['id']).banks()})
            elif p == '/api/sound/import':
                self._json(self._import_bank(body))
            elif p == '/api/audio/play':
                self._json(self._audio_play(body))
            elif p == '/api/audio/param':
                self._json(BRIDGE.set_params(int(body['handle']), body.get('params') or {}))
            elif p == '/api/audio/volume':
                self._json(BRIDGE.set_volume(int(body['handle']), float(body.get('volume', 0.8))))
            elif p == '/api/audio/stop':
                h = body.get('handle')
                self._json(BRIDGE.stop(None if h is None else int(h)))
            elif p == '/api/project/save':
                pj = _adopt(body)
                res = P.save(pj, body.get('name'))
                _SESSION['project'] = pj
                self._json({'ok': True, 'saved': res})
            elif p == '/api/project/autosave':
                pj = _adopt(body)
                self._json({'ok': True, 'saved': P.autosave(pj)})
            elif p == '/api/project/load':
                pj = P.load(body.get('name') or body.get('path'))
                _SESSION['project'] = pj
                _SESSION['assets_dir'] = pj.get('_assets_dir') or ''
                sid = (pj.get('source') or {}).get('id')
                model = None
                warning = ''
                try:
                    model = load_model(sid).json()
                except Exception as exc:
                    warning = f'源 mod 无法读取: {exc}'
                self._json({'project': pj, 'model': model, 'warning': warning,
                            'catalog': catalog.catalog_json()})
            elif p == '/api/project/delete':
                self._json({'ok': P.delete(body.get('name') or body.get('path'))})
            elif p == '/api/project/new':
                pj = _adopt(body)
                self._json({'project': pj})
            elif p == '/api/export/preview':
                pj = _adopt(body)
                mm = load_model(pj['source']['id'])
                self._json(export_preview(mm, pj))
            elif p == '/api/export':
                pj = _adopt(body)
                mm = load_model(pj['source']['id'])
                res = build_export(mm, pj)
                self._json({'result': res})
            elif p == '/api/chassis/preview':
                gen = catalog.generate(body['truck'], body.get('mode', '6x6'),
                                       body.get('name'), body.get('price'))
                self._json({'preview': gen})
            else:
                self._json({'error': 'unknown endpoint'}, 404)
        except KeyError as exc:
            self._json({'error': f'缺少参数: {exc}'}, 400)
        except FileNotFoundError as exc:
            self._json({'error': f'找不到: {exc}'}, 404)
        except Exception:
            self._json({'error': traceback.format_exc()}, 500)

    # ------------------------------------------------------------- helpers
    def _import_bank(self, body: dict) -> dict:
        pj = _adopt(body)
        name = body.get('filename') or 'custom.bank'
        bank = base64.b64decode(body['bank_b64'])
        guids = base64.b64decode(body.get('guids_b64') or '')
        entry = _session_sound_index().custom_bank(name, bank, guids, pj)
        return {'ok': True, 'bank': entry}

    def _audio_play(self, body: dict) -> dict:
        sid = (body.get('id') or (_SESSION.get('project') or {}).get('source', {}).get('id'))
        if not sid:
            return {'ok': False, 'error': '未打开源 mod'}
        ref_rel = body.get('soundref')
        if ref_rel:
            si = _sound(sid)
            ref = si.ref(ref_rel)
            if not ref:
                return {'ok': False, 'error': 'soundref 不存在'}
            bank_rel, event = ref['bank'], ref['event']
            mm = load_model(sid)
            try:
                bank_path = mm.source.local_path(bank_rel)
            except FileNotFoundError:
                return {'ok': False, 'error': 'bank 文件不在源 mod 中'}
            guids = bank_path + '.guids'
            return BRIDGE.play(bank_path, guids, event,
                               body.get('params') or {}, float(body.get('volume', 0.8)))
        # custom bank: {bank: 'sound/truck/x.bank', event: '...'}
        bank_rel = (body.get('bank') or '').lstrip('/')
        event = body.get('event') or ''
        assets = _SESSION.get('assets_dir') or ''
        bank_path = os.path.join(assets, 'bank', os.path.basename(bank_rel)) if assets else ''
        if not os.path.isfile(bank_path):
            return {'ok': False, 'error': '自定义 bank 不存在'}
        guids = bank_path + '.guids'
        return BRIDGE.play(bank_path, guids, event,
                           body.get('params') or {}, float(body.get('volume', 0.8)))

    def _session_sound_index(self) -> sound.SoundIndex:
        sid = (_SESSION.get('project') or {}).get('source', {}).get('id')
        if not sid:
            raise RuntimeError('no active project')
        return _sound(sid)


def serve(port: int = 8765, host: str = '127.0.0.1') -> ThreadingHTTPServer:
    paths.ensure_dirs()
    httpd = ThreadingHTTPServer((host, port), Handler)
    return httpd
