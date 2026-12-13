# -*- coding: utf-8 -*-
"""Built-in chassis catalogue used by the 6x6 generator.

The catalogue is generated once from the locally installed game by
``python -m kpstudio.catalog build``.  It keeps the *raw text* of a 6x4 and an
8x6 chassis definition per truck, so the generator can clone them without any
runtime dependency on HashFS parsing.
"""
from __future__ import annotations

import json
import os
import re
from functools import lru_cache

from . import paths, sii

CHASSIS_TYPE = 'accessory_chassis_data'


def _nums(props) -> list[float]:
    out = []
    for p in sorted(props, key=lambda p: int(p.index) if p.index.isdigit() else 0):
        try:
            out.append(float(p.value))
        except ValueError:
            pass
    return out


def _bools(props) -> list[bool]:
    out = []
    for p in sorted(props, key=lambda p: int(p.index) if p.index.isdigit() else 0):
        out.append(p.value.strip().lower() in ('true', '1', 'yes'))
    return out


def _pref(name: str) -> tuple:
    """Prefer short2 -> short -> mid2 -> mid -> long2 -> long, then others."""
    order = ['short2', 'short', 'mid2', 'mid', 'long2', 'long']
    stem = os.path.splitext(os.path.basename(name))[0]
    for i, key in enumerate(order):
        if stem.startswith(key):
            return (i, len(stem), stem)
    return (len(order), len(stem), stem)


def build_catalog(raw_dir: str | None = None, out_path: str | None = None) -> dict:
    raw_dir = raw_dir or os.path.join(paths.GAME_CHASSIS_DIR, '_raw')
    out_path = out_path or paths.CHASSIS_CATALOG
    truck_root = os.path.join(raw_dir, 'def', 'vehicle', 'truck')
    catalog: dict = {'schema': 1, 'trucks': {}}
    if not os.path.isdir(truck_root):
        raise FileNotFoundError(truck_root)

    for truck in sorted(os.listdir(truck_root)):
        cdir = os.path.join(truck_root, truck, 'chassis')
        if not os.path.isdir(cdir):
            continue
        candidates = []
        for fn in sorted(os.listdir(cdir)):
            if not fn.endswith('.sii'):
                continue
            full = os.path.join(cdir, fn)
            try:
                text = sii.decode(open(full, 'rb').read())
                doc = sii.SiiDoc(text, fn)
            except Exception:
                continue
            for unit in doc.units_of_type(CHASSIS_TYPE):
                powered = _bools(unit.family('powered_axle'))
                residual = _nums(unit.family('residual_travel'))
                axles = max(len(powered), len(residual))
                if axles < 3:
                    continue
                candidates.append({
                    'file': fn,
                    'unit': unit.name,
                    'text': text,
                    'axles': axles,
                    'powered': powered,
                    'name': unit.get('name') or '',
                    'model': unit.get('model') or '',
                    'variant': unit.get('variant') or 'default',
                    'tank_size': unit.get_number('tank_size', 0),
                    'price': unit.get_number('price', 0),
                    'unlock': unit.get_number('unlock', 0),
                })
        if not candidates:
            continue
        # choose one 3-axle 6x4-ish template and one 4-axle 8x6-ish template
        c3 = [c for c in candidates if c['axles'] == 3]
        c4 = [c for c in candidates if c['axles'] == 4]

        def is_6x4(c):
            return c['powered'][:3] == [False, True, True]

        def is_8x6(c):
            return c['powered'][:4] == [False, True, True, True]

        pick3 = sorted([c for c in c3 if is_6x4(c)] or c3, key=lambda c: _pref(c['file']))
        pick4 = sorted([c for c in c4 if is_8x6(c)] or c4, key=lambda c: _pref(c['file']))
        catalog['trucks'][truck] = {
            '6x4': pick3[0] if pick3 else None,
            '8x6': pick4[0] if pick4 else None,
            'chassis_count': len(candidates),
        }
    tmp = out_path + '.tmp'
    with open(tmp, 'w', encoding='utf-8') as f:
        json.dump(catalog, f, ensure_ascii=False, indent=1)
    os.replace(tmp, out_path)
    return catalog


@lru_cache(maxsize=1)
def load_catalog() -> dict:
    if not os.path.isfile(paths.CHASSIS_CATALOG):
        return {'schema': 1, 'trucks': {}}
    try:
        with open(paths.CHASSIS_CATALOG, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return {'schema': 1, 'trucks': {}}


def trucks() -> list[str]:
    return sorted(load_catalog().get('trucks', {}))


def template(truck: str, kind: str = '6x4') -> dict | None:
    return (load_catalog().get('trucks', {}).get(truck) or {}).get(kind)


def catalog_json() -> dict:
    cat = load_catalog()
    out = {'schema': cat.get('schema', 1), 'trucks': {}}
    for truck, item in cat.get('trucks', {}).items():
        out['trucks'][truck] = {
            'chassis_count': item.get('chassis_count', 0),
            'modes': {
                '6x4': bool(item.get('6x4')),
                '6x6': bool(item.get('6x4')),
                '8x6': bool(item.get('8x6')),
            },
        }
    return out


# --------------------------------------------------------------------- generation
def _rewrite(text: str, old_unit: str, new_unit: str, name: str, info: str,
             powered: list[bool], price: float, unlock: float) -> str:
    doc = sii.SiiDoc(text)
    unit = doc.unit(old_unit)
    if unit is None:
        raise KeyError(old_unit)
    changes: dict = {
        'name': sii.quote(name),
        'info': [sii.quote(info)],
        'powered_axle': ['true' if b else 'false' for b in powered],
        'price': sii.fmt_num(price, 0),
        'unlock': sii.fmt_num(unlock, 0),
        # The source 6x4 def is often bound to one cabin style.  A new 6x6
        # accessory should be selectable with any cabin, so drop the old
        # cabin conflict list instead of hiding the chassis in the shop.
        'conflict_with': None,
    }
    doc.apply(old_unit, changes)
    # unit declaration line still carries the old name -> replace exactly once
    return doc.text.replace(f': {old_unit}', f': {new_unit}', 1)


def generate(truck: str, mode: str = '6x6', name: str | None = None,
             price: float | None = None) -> dict:
    mode = mode.lower()
    if mode not in ('6x4', '6x6', '8x6'):
        raise ValueError(mode)
    kind = '8x6' if mode == '8x6' else '6x4'
    tpl = template(truck, kind)
    if not tpl:
        raise KeyError(f'no {kind} chassis template for {truck}')
    powered = list(tpl['powered'])
    axles = tpl['axles']
    if mode == '6x6':
        powered = [True] * axles
        info = '6x6'
        label = name or '6x6 全驱'
    elif mode == '6x4':
        powered = [False] + [True] * (axles - 1)
        info = '6x4'
        label = name or '6x4 双后驱'
    else:
        powered = [False] + [True] * (axles - 1)
        info = '8x6'
        label = name or '8x6 三后驱'
    stem = 'kp6x6' if mode == '6x6' else ('kp6x4' if mode == '6x4' else 'kp8x6')
    new_unit = f'{stem}.{truck}.chassis'
    rel = f'def/vehicle/truck/{truck}/chassis/{stem}.sii'
    text = _rewrite(tpl['text'], tpl['unit'], new_unit, label, info, powered,
                    price if price is not None else max(25000.0, float(tpl.get('price') or 0)),
                    0)
    return {
        'truck': truck,
        'mode': mode,
        'relpath': rel,
        'unit': new_unit,
        'text': text,
        'title': label,
        'axles': axles,
        'powered': powered,
        'model': tpl.get('model'),
        'variant': tpl.get('variant'),
        'source_file': tpl.get('file'),
    }


def _main(argv=None) -> int:
    import argparse
    ap = argparse.ArgumentParser(prog='python -m kpstudio.catalog')
    sub = ap.add_subparsers(dest='cmd')
    b = sub.add_parser('build', help='build the catalogue from an extracted game dir')
    b.add_argument('--raw')
    b.add_argument('--out')
    sub.add_parser('info', help='show catalogue summary')
    args = ap.parse_args(argv)
    if args.cmd == 'build':
        cat = build_catalog(args.raw, args.out)
        print(f"catalog: {len(cat['trucks'])} trucks -> {args.out or paths.CHASSIS_CATALOG}")
        for t, v in sorted(cat['trucks'].items()):
            print(f'  {t:28s} 6x4={bool(v["6x4"])} 8x6={bool(v["8x6"])} ({v["chassis_count"]})')
        return 0
    if args.cmd == 'info':
        cat = load_catalog()
        print(json.dumps(catalog_json(), ensure_ascii=False, indent=1))
        return 0
    ap.print_help()
    return 0


if __name__ == '__main__':
    raise SystemExit(_main())
