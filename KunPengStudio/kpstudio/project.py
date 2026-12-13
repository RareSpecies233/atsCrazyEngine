# -*- coding: utf-8 -*-
"""Single-file project format (.kpstudio = zip with project.json + assets)."""
from __future__ import annotations

import json
import os
import re
import shutil
import tempfile
import time
import zipfile

from . import __version__, paths
from .powertrain import ModModel

SCHEMA = 1


def _now() -> str:
    return time.strftime('%Y-%m-%dT%H:%M:%S')


def safe_name(name: str) -> str:
    name = re.sub(r'[\\/:*?"<>|]+', '_', (name or '').strip())
    name = name.strip('. ')
    return (name or 'untitled')[:80]


def default_mod_name(source_label: str) -> str:
    base = re.sub(r'[^A-Za-z0-9_\-]+', '', source_label or '')[:18]
    return 'zzz_KunPengStudio' + (('_' + base) if base else '')


def new_project(source, model: ModModel | None = None, name: str = '') -> dict:
    src = source.to_json() if hasattr(source, 'to_json') else dict(source)
    return {
        'schema': SCHEMA,
        'app': __version__,
        'name': name or (src.get('label') or 'KunPeng 项目'),
        'created': _now(),
        'updated': _now(),
        'source': {
            'id': src.get('id'),
            'label': src.get('label'),
            'path': src.get('path'),
            'kind': src.get('kind'),
            'origin': src.get('origin'),
            'fingerprint': getattr(model, 'fingerprint', '') if model else '',
        },
        'engines': {},
        'transmissions': {},
        'deleted': {'engines': [], 'transmissions': []},
        'selected': {'engines': [], 'transmissions': [], 'trucks': None},
        'vehicle': {},
        'sound': {'engines': {}, 'banks': []},
        'chassis': {'trucks': {}},
        'export': {
            'mode': 'override',
            'mod_name': default_mod_name(src.get('label') or ''),
            'mod_version': '1.0.0',
            'author': 'KunPengStudio',
            'description': '',
            'install': False,
        },
        'ui': {'view': 'overview', 'engine': None, 'transmission': None},
    }


def normalize(project: dict) -> dict:
    p = dict(project or {})
    p.setdefault('schema', SCHEMA)
    p.setdefault('app', __version__)
    p.setdefault('name', 'KunPeng 项目')
    p.setdefault('created', _now())
    p.setdefault('updated', _now())
    p.setdefault('source', {})
    p.setdefault('engines', {})
    p.setdefault('transmissions', {})
    p.setdefault('deleted', {})
    p['deleted'].setdefault('engines', [])
    p['deleted'].setdefault('transmissions', [])
    p.setdefault('selected', {})
    p['selected'].setdefault('engines', [])
    p['selected'].setdefault('transmissions', [])
    p['selected'].setdefault('trucks', None)
    p.setdefault('vehicle', {})
    p.setdefault('sound', {})
    p['sound'].setdefault('engines', {})
    p['sound'].setdefault('banks', [])
    p.setdefault('chassis', {})
    p['chassis'].setdefault('trucks', {})
    p.setdefault('export', {})
    p['export'].setdefault('mode', 'override')
    p['export'].setdefault('mod_name', 'zzz_KunPengStudio')
    p['export'].setdefault('mod_version', '1.0.0')
    p['export'].setdefault('author', 'KunPengStudio')
    p['export'].setdefault('description', '')
    p['export'].setdefault('install', False)
    p.setdefault('ui', {})
    p['ui'].setdefault('view', 'overview')
    return p


def _project_path(name: str) -> str:
    return os.path.join(paths.PROJECTS_DIR, safe_name(name) + '.kpstudio')


def save(project: dict, name: str | None = None) -> dict:
    paths.ensure_dirs()
    p = normalize(project)
    p['name'] = name or p.get('name') or 'KunPeng 项目'
    p['updated'] = _now()
    filename = safe_name(p['name'])
    path = _project_path(filename)
    assets = p.pop('_assets_dir', None)
    tmp = path + '.tmp'
    with zipfile.ZipFile(tmp, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('project.json', json.dumps(p, ensure_ascii=False, indent=1))
        if assets and os.path.isdir(assets):
            for dp, _dn, fn in os.walk(assets):
                for f in fn:
                    full = os.path.join(dp, f)
                    rel = os.path.relpath(full, assets).replace('\\', '/')
                    z.write(full, 'assets/' + rel)
    os.replace(tmp, path)
    if assets:
        p['_assets_dir'] = assets
    _add_recent(p)
    return {'path': path, 'name': p['name'], 'updated': p['updated']}


def load(name_or_path: str) -> dict:
    name = name_or_path
    path = name if os.path.isfile(name) else _project_path(name)
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    with zipfile.ZipFile(path) as z:
        p = json.loads(z.read('project.json').decode('utf-8'))
        p = normalize(p)
        assets = tempfile.mkdtemp(prefix='kpstudio_assets_')
        found = False
        for info in z.infolist():
            if info.filename.startswith('assets/') and not info.is_dir():
                rel = info.filename[len('assets/'):]
                dst = os.path.join(assets, rel)
                os.makedirs(os.path.dirname(dst), exist_ok=True)
                with open(dst, 'wb') as f:
                    f.write(z.read(info.filename))
                found = True
        p['_assets_dir'] = assets if found else ''
    p['_path'] = path
    return p


def list_projects() -> list[dict]:
    paths.ensure_dirs()
    out = []
    for fn in sorted(os.listdir(paths.PROJECTS_DIR)):
        if not fn.endswith('.kpstudio') or fn.startswith('_'):
            continue
        full = os.path.join(paths.PROJECTS_DIR, fn)
        item = {'name': os.path.splitext(fn)[0], 'file': fn,
                'path': full, 'size': os.path.getsize(full),
                'modified': time.strftime('%Y-%m-%d %H:%M', time.localtime(os.path.getmtime(full)))}
        try:
            with zipfile.ZipFile(full) as z:
                p = json.loads(z.read('project.json').decode('utf-8'))
                item['project_name'] = p.get('name')
                item['source'] = (p.get('source') or {}).get('label')
                item['mod_name'] = (p.get('export') or {}).get('mod_name')
                item['engine_count'] = len(p.get('engines') or {})
                item['trans_count'] = len(p.get('transmissions') or {})
        except Exception:
            item['project_name'] = item['name']
        out.append(item)
    out.sort(key=lambda x: x['path'], reverse=True)
    return out


def delete(name: str) -> bool:
    path = name if os.path.isfile(name) else _project_path(name)
    if os.path.isfile(path):
        os.remove(path)
        return True
    return False


def autosave(project: dict) -> dict:
    paths.ensure_dirs()
    p = normalize(project)
    p['updated'] = _now()
    assets = p.pop('_assets_dir', None)
    path = os.path.join(paths.PROJECTS_DIR, '_autosave.kpstudio')
    with zipfile.ZipFile(path, 'w', zipfile.ZIP_DEFLATED) as z:
        z.writestr('project.json', json.dumps(p, ensure_ascii=False, indent=1))
        if assets and os.path.isdir(assets):
            for dp, _dn, fn in os.walk(assets):
                for f in fn:
                    full = os.path.join(dp, f)
                    rel = os.path.relpath(full, assets).replace('\\', '/')
                    z.write(full, 'assets/' + rel)
    if assets:
        p['_assets_dir'] = assets
    return {'path': path, 'updated': p['updated']}


def _recent_path() -> str:
    return os.path.join(paths.PROJECTS_DIR, '_recent.json')


def _add_recent(project: dict) -> None:
    try:
        recent = []
        if os.path.isfile(_recent_path()):
            recent = json.load(open(_recent_path(), encoding='utf-8'))
        item = {'name': project.get('name'), 'path': _project_path(project.get('name')),
                'updated': project.get('updated')}
        recent = [r for r in recent if r.get('name') != item['name']]
        recent.insert(0, item)
        with open(_recent_path(), 'w', encoding='utf-8') as f:
            json.dump(recent[:12], f, ensure_ascii=False, indent=1)
    except Exception:
        pass


def recent() -> list[dict]:
    try:
        with open(_recent_path(), encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return []


def clone_assets(src_dir: str | None) -> str:
    """Return a writable asset dir for a project (copying an existing one)."""
    if src_dir and os.path.isdir(src_dir):
        dst = tempfile.mkdtemp(prefix='kpstudio_assets_')
        shutil.copytree(src_dir, dst, dirs_exist_ok=True)
        return dst
    return tempfile.mkdtemp(prefix='kpstudio_assets_')
