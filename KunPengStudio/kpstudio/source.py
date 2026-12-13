# -*- coding: utf-8 -*-
"""Discovery and reading of ATS mod packages (folder / .scs / .zip)."""
from __future__ import annotations

import hashlib
import os
import re
import tempfile
import zipfile
from dataclasses import dataclass, field

from . import paths, sii

ARCHIVE_EXT = ('.scs', '.zip')
_ENV = 'KPSTUDIO'


def _norm(name: str) -> str:
    return name.replace('\\', '/').strip('/')


@dataclass
class ModSource:
    id: str
    label: str
    kind: str                 # 'folder' | 'archive'
    path: str
    origin: str = ''          # 'workshop' | 'local' | 'manual'
    detail: str = ''
    _error: str = ''
    _files: dict[str, str] = field(default_factory=dict, repr=False)

    def _load(self) -> None:
        if self._files or self._error:
            return
        try:
            if self.kind == 'folder':
                for dp, _dn, fn in os.walk(self.path):
                    for f in fn:
                        full = os.path.join(dp, f)
                        self._files[_norm(os.path.relpath(full, self.path))] = full
            else:
                with zipfile.ZipFile(self.path) as z:
                    for info in z.infolist():
                        if not info.is_dir():
                            self._files[_norm(info.filename)] = info.filename
        except Exception as exc:
            # HashFS v2 archives (base-game style .scs) are not ZIPs and are not
            # editable sources; keep the entry visible but mark it unreadable.
            self._error = str(exc)
            self._files = {}

    def relpaths(self) -> list[str]:
        self._load()
        return sorted(self._files)

    def exists(self, rel: str) -> bool:
        self._load()
        return _norm(rel) in self._files

    def read_bytes(self, rel: str) -> bytes:
        self._load()
        rel = _norm(rel)
        if rel not in self._files:
            raise FileNotFoundError(rel)
        if self.kind == 'folder':
            with open(self._files[rel], 'rb') as f:
                return f.read()
        with zipfile.ZipFile(self.path) as z:
            return z.read(self._files[rel])

    def read_text(self, rel: str) -> str:
        return sii.decode(self.read_bytes(rel))

    def local_path(self, rel: str) -> str:
        """A real filesystem path for ``rel`` (archives are materialised to temp)."""
        self._load()
        rel = _norm(rel)
        if rel not in self._files:
            raise FileNotFoundError(rel)
        if self.kind == 'folder':
            return self._files[rel]
        cache = os.path.join(tempfile.gettempdir(), 'kpstudio_cache',
                             hashlib.sha1(os.path.abspath(self.path).encode()).hexdigest()[:12])
        dst = os.path.join(cache, rel.replace('/', os.sep))
        if not os.path.isfile(dst):
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            with open(dst, 'wb') as f:
                f.write(self.read_bytes(rel))
        return dst

    def engine_defs(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        rx = re.compile(r'^def/vehicle/truck/([^/]+)/engine/[^/]+\.sii$')
        for rel in self.relpaths():
            m = rx.match(rel)
            if m:
                out.setdefault(m.group(1), []).append(rel)
        return out

    def transmission_defs(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        rx = re.compile(r'^def/vehicle/truck/([^/]+)/transmission/[^/]+\.sii$')
        for rel in self.relpaths():
            m = rx.match(rel)
            if m:
                out.setdefault(m.group(1), []).append(rel)
        return out

    def chassis_defs(self) -> dict[str, list[str]]:
        out: dict[str, list[str]] = {}
        rx = re.compile(r'^def/vehicle/truck/([^/]+)/chassis/[^/]+\.sii$')
        for rel in self.relpaths():
            m = rx.match(rel)
            if m:
                out.setdefault(m.group(1), []).append(rel)
        return out

    def has_truck_defs(self) -> bool:
        try:
            return any(r.startswith('def/vehicle/truck/') and r.endswith('.sii')
                       for r in self.relpaths())
        except Exception:
            return False

    def fingerprint(self) -> str:
        """Stable hash of this source's truck defs (engine/transmission/chassis)."""
        h = hashlib.sha1()
        for rel in self.relpaths():
            if not (rel.startswith('def/vehicle/truck/') and rel.endswith('.sii')):
                continue
            if not any(f'/{d}/' in rel for d in ('engine', 'transmission', 'chassis')):
                continue
            h.update(rel.encode('utf-8'))
            h.update(b'\0')
            try:
                h.update(self.read_bytes(rel))
            except OSError:
                pass
            h.update(b'\0')
        return h.hexdigest()[:20]

    def to_json(self) -> dict:
        return {'id': self.id, 'label': self.label, 'kind': self.kind,
                'path': self.path, 'origin': self.origin, 'detail': self.detail,
                'has_truck_defs': self.has_truck_defs(),
                'readable': not self._error, 'error': self._error}


SOURCES: dict[str, ModSource] = {}


def _title_of(folder: str) -> str:
    for cand in ('universal/mod_description.txt', 'mod_description.txt',
                 'latest/mod_description.txt'):
        p = os.path.join(folder, cand)
        if not os.path.isfile(p):
            continue
        try:
            txt = open(p, encoding='utf-8', errors='replace').read()
        except OSError:
            continue
        lines = []
        for line in txt.splitlines()[:25]:
            line = re.sub(r'\[[a-z]+\]', '', line).strip()
            if line:
                lines.append(line)
        if not lines:
            continue

        def score(l: str) -> int:
            s = 0
            if re.search(r'\d+\.\d+\.\d+', l):
                s += 4
            if re.search(r'[A-Za-z]{4,}', l):
                s += 2
            if re.search(r'mod|engine|series|引擎|包', l, re.I):
                s += 2
            return s

        best = max(lines, key=score)
        return (best if score(best) > 0 else lines[0])[:90]
    return ''


def _packages_in(item_dir: str) -> list[tuple[str, str]]:
    out: list[tuple[str, str]] = []
    versions = os.path.join(item_dir, 'versions.sii')
    names: list[str] = []
    if os.path.isfile(versions):
        try:
            doc = sii.SiiDoc(open(versions, encoding='utf-8', errors='replace').read())
            for u in doc.units_of_type('package_version_info'):
                n = u.get('package_name')
                if n:
                    names.append(n)
        except Exception:
            names = []
    for n in names:
        d = os.path.join(item_dir, n)
        if os.path.isdir(d):
            out.append(('folder', d))
            continue
        for ext in ARCHIVE_EXT:
            f = os.path.join(item_dir, n + ext)
            if os.path.isfile(f):
                out.append(('archive', f))
                break
        else:
            for f in sorted(os.listdir(item_dir)):
                if f.lower().startswith(n.lower()) and f.lower().endswith(ARCHIVE_EXT):
                    out.append(('archive', os.path.join(item_dir, f)))
                    break
    if out:
        return out
    arch = [os.path.join(item_dir, f) for f in sorted(os.listdir(item_dir))
            if f.lower().endswith(ARCHIVE_EXT)]
    if arch:
        return [('archive', a) for a in arch]
    if os.path.isdir(os.path.join(item_dir, 'def')):
        return [('folder', item_dir)]
    for f in sorted(os.listdir(item_dir)):
        d = os.path.join(item_dir, f)
        if os.path.isdir(d) and os.path.isdir(os.path.join(d, 'def')):
            out.append(('folder', d))
    return out


def discover_sources(force: bool = False) -> list[ModSource]:
    global SOURCES
    if SOURCES and not force:
        return list(SOURCES.values())
    SOURCES = {}
    found: list[ModSource] = []

    def add(kind: str, path: str, origin: str, label: str, detail: str = '') -> None:
        sid = os.path.normcase(os.path.normpath(path))
        if sid in SOURCES:
            return
        s = ModSource(id=sid, label=label, kind=kind, path=path, origin=origin, detail=detail)
        SOURCES[sid] = s
        found.append(s)

    for wsdir in paths.workshop_dirs():
        try:
            items = sorted(os.listdir(wsdir))
        except OSError:
            continue
        for item in items:
            item_dir = os.path.join(wsdir, item)
            if not os.path.isdir(item_dir):
                continue
            title = _title_of(item_dir)
            for kind, path in _packages_in(item_dir):
                base = os.path.basename(path)
                add(kind, path, 'workshop', title or base, f'workshop {item} · {base}')

    mdir = paths.ats_mod_dir()
    if os.path.isdir(mdir):
        for name in sorted(os.listdir(mdir)):
            p = os.path.join(mdir, name)
            if os.path.isfile(p) and name.lower().endswith(ARCHIVE_EXT):
                add('archive', p, 'local', f'{name} (本地 mod)', 'local mod folder')
            elif os.path.isdir(p):
                for kind, path in _packages_in(p):
                    add(kind, path, 'local', f'{name} (本地 mod 文件夹)', 'local mod folder')
    found.sort(key=lambda s: (s.origin != 'workshop', s.label.lower()))
    return found


def add_manual_source(path: str) -> ModSource:
    path = os.path.abspath(path)
    if os.path.isfile(path) and path.lower().endswith(ARCHIVE_EXT):
        s = ModSource(id=os.path.normcase(path), label=os.path.basename(path) + ' (手动)',
                      kind='archive', path=path, origin='manual', detail='manual path')
    elif os.path.isdir(path):
        pkgs = _packages_in(path)
        kind, p = (pkgs[0] if pkgs else ('folder', path))
        s = ModSource(id=os.path.normcase(p), label=os.path.basename(p) + ' (手动)',
                      kind=kind, path=p, origin='manual', detail='manual path')
    else:
        raise FileNotFoundError(path)
    SOURCES[s.id] = s
    return s


def get_source(sid: str) -> ModSource:
    if sid in SOURCES:
        return SOURCES[sid]
    for k, v in SOURCES.items():
        if os.path.normcase(k) == os.path.normcase(sid):
            return v
    # the project may have saved a path instead of an id
    if os.path.exists(sid):
        return add_manual_source(sid)
    raise KeyError(sid)
