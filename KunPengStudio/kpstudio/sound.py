# -*- coding: utf-8 -*-
"""Sound graph: engine .sui -> .soundref -> bank#event, plus bank GUID lookup."""
from __future__ import annotations

import os
import re
import tempfile

from . import sii
from .powertrain import ModModel

SOUNDREF_RX = re.compile(r'source\s*=\s*"([^"#]+)#([^"]+)"')
BANK_RX = re.compile(r'source\s*=\s*"([^"#]+\.bank)(?:#([^"]+))?"')
SUI_RX = re.compile(r'^(\s*)sounds\[\]:\s*"([^|]*)\|([^"]*)"\s*$', re.M)


def parse_soundref(text: str) -> dict:
    m = SOUNDREF_RX.search(text)
    if not m:
        return {'bank': '', 'event': ''}
    return {'bank': m.group(1).lstrip('/'), 'event': m.group(2)}


def parse_sui(text: str) -> list[dict]:
    out = []
    for m in SUI_RX.finditer(text):
        ref = m.group(3).strip()
        out.append({'name': m.group(2).strip(), 'soundref': ref.lstrip('/') if ref else ''})
    return out


def parse_guids(text: str) -> dict:
    """{'event:/engine/engine': 'guid', 'bank:/etech': 'guid'}"""
    out = {}
    for line in text.splitlines():
        m = re.match(r'\{([0-9a-fA-F-]{36})\}\s*(\S+)', line.strip())
        if m:
            out[m.group(2)] = m.group(1)
    return out


class SoundIndex:
    def __init__(self, mm: ModModel):
        self.mm = mm
        self._refs: dict[str, dict] | None = None

    # ------------------------------------------------------------------ refs
    def refs(self) -> dict[str, dict]:
        if self._refs is not None:
            return self._refs
        out: dict[str, dict] = {}
        for rel in self.mm.source.relpaths():
            if not rel.endswith('.soundref'):
                continue
            try:
                info = parse_soundref(self.mm.source.read_text(rel))
            except Exception:
                continue
            out[rel] = {
                'relpath': rel,
                'bank': info['bank'],
                'event': info['event'],
                'bank_exists': bool(info['bank']) and self.mm.source.exists(info['bank']),
            }
        self._refs = out
        return out

    def ref(self, rel: str) -> dict | None:
        rel = (rel or '').lstrip('/')
        return self.refs().get(rel)

    def refs_json(self) -> list[dict]:
        return sorted(self.refs().values(), key=lambda r: (r['bank'], r['event']))

    def banks(self) -> list[str]:
        return sorted({r['bank'] for r in self.refs().values() if r['bank']})

    # -------------------------------------------------------------- channels
    def channels(self, engine_key: str) -> dict:
        var = self.mm.engines.get(engine_key)
        if not var:
            return {'ok': False, 'error': f'未知引擎 {engine_key}'}
        inst = var.sample
        text = self.mm.source.read_text(inst.relpath)
        includes = re.findall(r'@include\s+"([^"]+)"', text)
        base = os.path.dirname(inst.relpath)
        suis = []
        channels = []
        for inc in includes:
            sui_rel = f'{base}/{inc}'.replace('\\', '/')
            if not self.mm.source.exists(sui_rel):
                continue
            try:
                parsed = parse_sui(self.mm.source.read_text(sui_rel))
            except Exception:
                continue
            suis.append(sui_rel)
            for item in parsed:
                ref = self.ref(item['soundref'])
                channels.append({
                    'name': item['name'],
                    'soundref': item['soundref'],
                    'bank': (ref or {}).get('bank', ''),
                    'event': (ref or {}).get('event', ''),
                    'exists': bool(ref and ref.get('bank_exists')),
                    'sui': sui_rel,
                })
        return {'ok': True, 'engine': engine_key, 'trucks': [i.truck for i in var.instances],
                'includes': includes, 'suis': suis, 'channels': channels}

    # ---------------------------------------------------------------- banks
    def bank_events(self, bank_rel: str) -> list[dict]:
        guids_rel = bank_rel.lstrip('/') + '.guids'
        if not self.mm.source.exists(guids_rel):
            return []
        guids = parse_guids(self.mm.source.read_text(guids_rel))
        return [{'path': p.replace('event:/', ''), 'guid': g}
                for p, g in guids.items() if p.startswith('event:/')]

    def custom_bank(self, name: str, bank_bytes: bytes, guids_bytes: bytes,
                    project: dict) -> dict:
        """Write an imported bank into the project asset dir and index its events."""
        assets = project.get('_assets_dir') or ''
        if not assets or not os.path.isdir(assets):
            assets = tempfile.mkdtemp(prefix='kpstudio_assets_')
            project['_assets_dir'] = assets
        slug = re.sub(r'[^A-Za-z0-9_.-]+', '_', os.path.splitext(name)[0]) or 'custom'
        rel = f'sound/truck/{slug}.bank'
        bank_dir = os.path.join(assets, 'bank')
        os.makedirs(bank_dir, exist_ok=True)
        bank_file = os.path.join(bank_dir, slug + '.bank')
        guids_file = bank_file + '.guids'
        with open(bank_file, 'wb') as f:
            f.write(bank_bytes)
        with open(guids_file, 'wb') as f:
            f.write(guids_bytes or b'')
        events = []
        if guids_bytes:
            events = [{'path': p.replace('event:/', ''), 'guid': g}
                      for p, g in parse_guids(guids_bytes.decode('utf-8', errors='replace')).items()
                      if p.startswith('event:/')]
        entry = {
            'name': slug,
            'rel': rel,
            'asset': f'bank/{slug}.bank',
            'guids_asset': f'bank/{slug}.bank.guids',
            'events': events,
        }
        banks = project.setdefault('sound', {}).setdefault('banks', [])
        banks[:] = [b for b in banks if b.get('name') != slug]
        banks.append(entry)
        return entry

    def status(self) -> dict:
        return {
            'available': bool(self.refs()),
            'soundrefs': len(self.refs()),
            'banks': self.banks(),
        }
