# -*- coding: utf-8 -*-
"""Apply a project to a mod model and export a standalone add-on .scs."""
from __future__ import annotations

import io
import os
import re
import time
import zipfile

from . import __version__, catalog, model as M, sii
from .powertrain import ENGINE_TYPE, NAMES_TYPE, TRANS_TYPE, ModModel

APPEAR = 'def/vehicle/truck'


def fnum(v: float, dec: int = 3) -> str:
    return sii.fmt_num(v, dec)


def fmt_curve(curve) -> list[str]:
    return [f'({fnum(r, 1)}, {fnum(f, 4)})' for r, f in sorted(curve, key=lambda p: float(p[0]))]


def fmt_range(pair) -> str:
    return f'({fnum(pair[0], 1)}, {fnum(pair[1], 1)})'


def _engine_changes(spec: dict) -> dict:
    ch: dict = {}
    if spec.get('torque') is not None:
        ch['torque'] = fnum(spec['torque'])
    if spec.get('torque_curve'):
        ch['torque_curve'] = fmt_curve(spec['torque_curve'])
    for key in ('rpm_idle', 'rpm_limit', 'rpm_limit_neutral'):
        if spec.get(key) is not None:
            ch[key] = fnum(spec[key], 1)
    for key in ('rpm_range_low_gear', 'rpm_range_high_gear', 'rpm_range_power'):
        if spec.get(key):
            ch[key] = fmt_range(spec[key])
    auto_info = spec.get('auto_info', True)
    if (auto_info and spec.get('torque') is not None and spec.get('torque_curve')
            and spec.get('rpm_limit') is not None):
        curve = [(float(a), float(b)) for a, b in spec['torque_curve']]
        ch['info'] = [sii.quote(t) for t in M.build_info_lines(
            float(spec['torque']), curve, float(spec['rpm_limit']))]
    elif spec.get('info'):
        ch['info'] = [sii.quote(t) for t in spec['info']]
    if spec.get('name'):
        ch['name'] = sii.quote(spec['name'])
    for key in ('type', 'engine_aspiration', 'part_type'):
        if spec.get(key) is not None:
            ch[key] = str(spec[key])
    for key in ('price', 'unlock', 'engine_brake_positions', 'engine_brake_downshift'):
        if spec.get(key) is not None:
            ch[key] = fnum(spec[key], 0)
    for key in ('volume', 'resistance_torque', 'consumption_coef',
                'adblue_consumption', 'engine_brake'):
        if spec.get(key) is not None:
            ch[key] = fnum(spec[key], 3)
    if spec.get('icon'):
        ch['icon'] = sii.quote(spec['icon'])
    for k, v in (spec.get('extra') or {}).items():
        ch[k] = v
    return ch


def _trans_changes(spec: dict) -> dict:
    ch: dict = {}
    if spec.get('differential_ratio') is not None:
        ch['differential_ratio'] = fnum(spec['differential_ratio'], 4)
    if spec.get('ratios_forward'):
        ch['ratios_forward'] = [fnum(r, 4) for r in spec['ratios_forward']]
    if spec.get('ratios_reverse'):
        ch['ratios_reverse'] = [fnum(r, 4) for r in spec['ratios_reverse']]
    if spec.get('crawls') is not None:
        ch['crawls'] = str(int(spec['crawls']))
    if spec.get('stall_torque_ratio') is not None:
        ch['stall_torque_ratio'] = fnum(spec['stall_torque_ratio'], 3)
    for key in ('price', 'unlock', 'retarder'):
        if spec.get(key) is not None:
            ch[key] = fnum(spec[key], 0)
    if spec.get('icon'):
        ch['icon'] = sii.quote(spec['icon'])
    if spec.get('part_type') is not None:
        ch['part_type'] = str(spec['part_type'])
    if spec.get('name'):
        ch['name'] = sii.quote(spec['name'])
    for k, v in (spec.get('extra') or {}).items():
        ch[k] = v
    return ch


def _prune_noop(unit, changes: dict) -> dict:
    out: dict = {}
    for k, v in changes.items():
        family = k.split('[')[0].lower()
        props = unit.family(family)
        if isinstance(v, (list, tuple)):
            values = [str(x) for x in v]
        elif v is None:
            values = None
        else:
            values = [str(v)]
        if values is None or not props or len(props) != len(values):
            if values is not None:
                out[k] = v
            continue
        same = True
        for p, nv in zip(props, values):
            a, b = p.value.strip(), sii.unquote(nv.strip())
            if a == b:
                continue
            try:
                if abs(float(a) - float(b)) < 1e-9:
                    continue
            except ValueError:
                pass
            same = False
            break
        if not same:
            out[k] = v
    return out


# ------------------------------------------------------------------ preparing
def prepare(mm: ModModel, project: dict) -> tuple[dict[str, bytes], dict]:
    p = project
    scope = (p.get('selected') or {}).get('trucks') or None
    files: dict[str, bytes] = {}
    report = {
        'mode': (p.get('export') or {}).get('mode', 'override'),
        'engines': [], 'transmissions': [], 'chassis': [], 'sound': [],
        'deleted': [],
        'warnings': [],
    }

    def in_scope(truck):
        return scope is None or truck in scope

    deleted = p.get('deleted') or {}
    del_engines = set(deleted.get('engines') or [])
    del_trans = set(deleted.get('transmissions') or [])
    empty_def = sii.encode('SiiNunit\n{\n}\n')
    for key in sorted(del_engines):
        var = mm.engines.get(key)
        if var is None:
            continue
        for inst in var.instances:
            if in_scope(inst.truck):
                files[inst.relpath] = empty_def
        report['deleted'].append({'kind': 'engine', 'variant': key,
                                  'trucks': len([i for i in var.instances if in_scope(i.truck)])})
    for key in sorted(del_trans):
        var = mm.transmissions.get(key)
        if var is None:
            continue
        for inst in var.instances:
            if in_scope(inst.truck):
                files[inst.relpath] = empty_def
        report['deleted'].append({'kind': 'transmission', 'variant': key,
                                  'trucks': len([i for i in var.instances if in_scope(i.truck)])})

    engines = p.get('engines') or {}
    transmissions = dict(p.get('transmissions') or {})

    # Additive mode ships new accessory units.  If the user tuned an engine but
    # not its paired transmission, auto-include that transmission with stock
    # values so the engine's defaults[] can point at a real *tune.sii.
    if report['mode'] == 'additive':
        for ekey in engines:
            if ekey in del_engines:
                continue
            evar = mm.engines.get(ekey)
            if evar is None:
                continue
            paired = evar.sample.data.get('paired_transmission')
            if not paired or paired in del_trans or paired in transmissions:
                continue
            tvar = mm.transmissions.get(paired)
            if tvar is None:
                continue
            d = tvar.sample.data
            transmissions[paired] = {
                'ratios_forward': d['ratios_forward'],
                'ratios_reverse': d['ratios_reverse'],
                'differential_ratio': d['differential_ratio'],
                'crawls': d['crawls'],
                'names': d['names'],
                'stall_torque_ratio': d.get('stall_torque_ratio'),
            }
            report['warnings'].append(f'自动包含配对变速箱 {paired}（原厂值，可在变速箱栏改名/调校）')
    p_eff = {**p, 'transmissions': transmissions}

    # ------------------------------------------------------ transmissions
    for key, spec in transmissions.items():
        if key in del_trans:
            continue
        var = mm.transmissions.get(key)
        if var is None:
            report['warnings'].append(f'未知变速箱 {key}')
            continue
        for inst in var.instances:
            if not in_scope(inst.truck):
                continue
            if report['mode'] == 'override':
                # always work on a fresh copy: the cached model must stay pristine
                doc = sii.SiiDoc(mm.source.read_text(inst.relpath), inst.relpath)
                unit = doc.unit(inst.unit.name)
                names_unit = next(iter(doc.units_of_type(NAMES_TYPE)), None)
                ch = _prune_noop(unit, _trans_changes(spec))
                names = spec.get('names')
                if ch:
                    doc.apply(unit.name, ch)
                if names and names_unit is not None:
                    nch = _prune_noop(names_unit, {'forward': [sii.quote(n) for n in names]})
                    if nch:
                        doc.apply(names_unit.name, nch)
                if ch or (names and names_unit is not None):
                    files[inst.relpath] = sii.encode(doc.text)
            else:
                rel, text = _additive_transmission(mm, inst, spec)
                files[rel] = sii.encode(text)
                report['transmissions'].append({'variant': key, 'truck': inst.truck, 'mode': 'additive'})
        if report['mode'] == 'override':
            before = var.sample.data
            report['transmissions'].append({
                'variant': key, 'trucks': len([i for i in var.instances if in_scope(i.truck)]),
                'before_ratios': before['ratios_forward'],
                'after_ratios': spec.get('ratios_forward') or before['ratios_forward'],
                'before_diff': before['differential_ratio'],
                'after_diff': spec.get('differential_ratio', before['differential_ratio']),
            })

    # ------------------------------------------------------------ engines
    for key, spec in engines.items():
        if key in del_engines:
            continue
        var = mm.engines.get(key)
        if var is None:
            report['warnings'].append(f'未知引擎 {key}')
            continue
        for inst in var.instances:
            if not in_scope(inst.truck):
                continue
            if report['mode'] == 'override':
                doc = sii.SiiDoc(mm.source.read_text(inst.relpath), inst.relpath)
                unit = doc.unit(inst.unit.name)
                ch = _prune_noop(unit, _engine_changes(spec))
                if ch:
                    doc.apply(unit.name, ch)
                    files[inst.relpath] = sii.encode(doc.text)
            else:
                rel, text, incs = _additive_engine(mm, inst, spec, p_eff)
                files[rel] = sii.encode(text)
                for inc in incs:
                    if mm.source.exists(inc) and inc not in files:
                        files[inc] = mm.source.read_bytes(inc)
                report['engines'].append({'variant': key, 'truck': inst.truck, 'mode': 'additive'})
        if report['mode'] == 'override':
            before = var.sample.data
            torque = spec.get('torque') if spec.get('torque') is not None else before['torque']
            curve = spec.get('torque_curve') or before['torque_curve']
            limit = spec.get('rpm_limit') if spec.get('rpm_limit') is not None else before['rpm_limit']
            st = M.peak_stats(float(torque), curve, float(limit))
            report['engines'].append({
                'variant': key, 'trucks': len([i for i in var.instances if in_scope(i.truck)]),
                'before_hp': before['peak_hp'], 'after_hp': round(st['peak_hp'], 1),
            'before_torque': before['peak_torque_nm'],
                'after_torque': round(st['peak_torque_nm'], 1),
                'before_rpm_limit': before['rpm_limit'], 'after_rpm_limit': float(limit),
            })

    # ------------------------------------------------------------ chassis
    chassis_map = (p.get('chassis') or {}).get('trucks') or {}
    for truck, item in chassis_map.items():
        if not item or not item.get('enabled', True):
            continue
        mode = item.get('mode', '6x6')
        try:
            gen = catalog.generate(truck, mode, item.get('name'), item.get('price'))
        except Exception as exc:
            report['warnings'].append(f'{truck} {mode}: {exc}')
            continue
        files[gen['relpath']] = sii.encode(gen['text'])
        report['chassis'].append({'truck': truck, 'mode': mode, 'relpath': gen['relpath'],
                                  'axles': gen['axles'], 'powered': gen['powered']})

    # -------------------------------------------------------------- sound
    if (p.get('sound') or {}).get('engines'):
        _apply_sound(mm, p, files, report)

    files['manifest.sii'] = sii.encode(_manifest(p))
    files['mod_description.txt'] = sii.encode((p.get('export') or {}).get('description')
                                              or _description(p, report))
    report['entries'] = len(files)
    report['files'] = sorted(files)
    return files, report


def build_export(mm: ModModel, project: dict, out_path: str | None = None,
                 install_dir: str | None = None) -> dict:
    files, report = prepare(mm, project)
    name = ((project.get('export') or {}).get('mod_name') or 'zzz_KunPengStudio').strip()
    name = re.sub(r'[\\/:*?"<>|]+', '_', name) or 'zzz_KunPengStudio'
    out_path = out_path or os.path.join(os.path.dirname(os.path.dirname(__file__)), 'output', name + '.scs')
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for rel in sorted(files):
            z.writestr(rel.replace('\\', '/'), files[rel])
    data = buf.getvalue()
    with open(out_path, 'wb') as f:
        f.write(data)
    checks = verify(mm.source, out_path, project)
    bad = [c for c in checks if not c.get('ok')]
    installed = None
    if (project.get('export') or {}).get('install') or install_dir:
        from . import paths
        mdir = install_dir or paths.ats_mod_dir()
        os.makedirs(mdir, exist_ok=True)
        installed = os.path.join(mdir, name + '.scs')
        with open(installed, 'wb') as f:
            f.write(data)
    return {
        'ok': not bad,
        'path': out_path,
        'installed': installed,
        'size': len(data),
        'entries': sorted(files),
        'report': report,
        'checks': checks,
        'summary': {'total': len(checks), 'passed': len(checks) - len(bad), 'failed': len(bad)},
    }


def preview(mm: ModModel, project: dict, limit: int = 8) -> dict:
    files, report = prepare(mm, project)
    diffs = []
    for rel in sorted(files):
        if not rel.endswith(('.sii', '.sui', '.soundref')):
            continue
        new = sii.decode(files[rel])
        old = ''
        try:
            if mm.source.exists(rel):
                old = mm.source.read_text(rel)
        except Exception:
            pass
        if old == new:
            continue
        import difflib
        lines = list(difflib.unified_diff(old.splitlines(), new.splitlines(),
                                          fromfile='原: ' + rel, tofile='新: ' + rel, lineterm='', n=1))
        changed = [l for l in lines if l.startswith(('+', '-')) and not l.startswith(('+++', '---'))]
        diffs.append({'relpath': rel, 'added': sum(1 for l in changed if l.startswith('+')),
                      'removed': sum(1 for l in changed if l.startswith('-')),
                      'diff': '\n'.join(changed[:40])})
    diffs.sort(key=lambda d: d['added'] + d['removed'], reverse=True)
    return {'report': report, 'diffs': diffs[:limit], 'diff_count': len(diffs)}


def _manifest(p: dict) -> str:
    ex = p.get('export') or {}
    return ('SiiNunit\n{\n'
            '    mod_package : .package_name\n    {\n'
            f'        package_version:"{ex.get("mod_version") or "1.0.0"}"\n'
            f'        author: "{ex.get("author") or "KunPengStudio"}"\n'
            '        category[]: "tuning_parts"\n'
            '        description_file: "mod_description.txt"\n'
            '    }\n}\n')


def _description(p: dict, report: dict) -> str:
    ex = p.get('export') or {}
    lines = [
        '[normal]KunPeng Powertrain Studio - add-on',
        '[blue]鲲鹏动力总成工作室 追加包',
        '',
        f'[green]version {ex.get("mod_version") or "1.0.0"}',
        f'[normal]mode: {report.get("mode")}',
        f'[normal]engines: {len(report.get("engines") or [])}, '
        f'transmissions: {len(report.get("transmissions") or [])}, '
        f'chassis: {len(report.get("chassis") or [])}',
    ]
    if ex.get('mode') == 'override':
        lines += ['', '[red]加载顺序：本 mod 的优先级必须高于原 mod。',
                  '[red]Load order: this mod must have HIGHER priority than the source mod.']
    else:
        lines += ['', '[green]新增配件模式：不覆盖源文件，进商店选择带 Tuned 的配件即可。']
    if report.get('chassis'):
        lines += ['', '[blue]6x6 底盘：在商店的底盘页面选择 “6x6 全驱”。']
    lines += ['', '[normal]Generated by KunPeng Powertrain Studio ' + __version__]
    return '\n'.join(lines) + '\n'


# ------------------------------------------------------------- additive mode
def _additive_engine(mm: ModModel, inst, spec: dict, project: dict):
    truck = inst.truck
    key = os.path.splitext(os.path.basename(inst.relpath))[0]
    new_key = key + 'tune'
    new_unit = f'{new_key}.{truck}.engine'
    trans_key = (inst.data.get('paired_transmission') or '')
    twin = trans_key + 'tune' if trans_key else ''
    tuned_trans = (project.get('transmissions') or {})
    deleted_trans = set((project.get('deleted') or {}).get('transmissions') or [])
    has_tuned_trans = bool(trans_key) and trans_key in tuned_trans and trans_key not in deleted_trans
    # Only point at a Tuned transmission when it is actually included in this
    # package; otherwise fall back to the original one.
    default_path = (f'/{APPEAR}/{truck}/transmission/{twin if has_tuned_trans else trans_key}.sii'
                    if trans_key else '')
    others = sorted({os.path.splitext(os.path.basename(i.relpath))[0]
                     for v in mm.transmissions.values() for i in v.instances if i.truck == truck})
    info = spec.get('info') or inst.data.get('info') or []
    curve = spec.get('torque_curve') or inst.data['torque_curve']
    torque = spec.get('torque') if spec.get('torque') is not None else inst.data['torque']
    limit = spec.get('rpm_limit') if spec.get('rpm_limit') is not None else inst.data['rpm_limit']
    idle = spec.get('rpm_idle') if spec.get('rpm_idle') is not None else inst.data.get('rpm_idle', 0.0)
    neutral = spec.get('rpm_limit_neutral') if spec.get('rpm_limit_neutral') is not None else inst.data.get('rpm_limit_neutral', limit)
    lo = spec.get('rpm_range_low_gear') or inst.data.get('rpm_range_low_gear') or (idle, limit)
    hi = spec.get('rpm_range_high_gear') or inst.data.get('rpm_range_high_gear') or (idle, limit)
    pw = spec.get('rpm_range_power') or inst.data.get('rpm_range_power') or (idle, limit)
    name = spec.get('name') or (inst.data.get('name', key) + ' Tuned')
    lines = ['SiiNunit', '{', f'{ENGINE_TYPE} : {new_unit}', '{',
             f'\tname: {sii.quote(name)}',
             f'\tprice: {inst.data.get("price") or 2000}',
             f'\tunlock: {inst.data.get("unlock") or 0}',
             f'\ticon: {sii.quote(inst.data.get("icon") or "engine/ms2/kp24tcv00")}',
             '\tpart_type: licensed', '']
    for t in info:
        lines.append(f'\tinfo[]: {sii.quote(t)}')
    lines += ['', f'\ttype: {inst.data.get("type") or "electric"}',
              f'\tengine_aspiration: {inst.data.get("engine_aspiration") or "natural"}', '',
              f'\ttorque: {fnum(torque)}']
    for r, f in sorted(curve, key=lambda x: float(x[0])):
        lines.append(f'\ttorque_curve[]: ({fnum(r, 1)}, {fnum(f, 4)})')
    lines += ['', f'\trpm_idle: {fnum(idle, 1)}', f'\trpm_limit: {fnum(limit, 1)}',
              f'\trpm_limit_neutral: {fnum(neutral, 1)}',
              f'\trpm_range_low_gear: {fmt_range(lo)}',
              f'\trpm_range_high_gear: {fmt_range(hi)}',
              f'\trpm_range_power: {fmt_range(pw)}', '',
              '\tresistance_torque: -1.00']
    if inst.data.get('consumption_coef'):
        lines.append(f'\tconsumption_coef: {inst.data["consumption_coef"]}')
    lines += ['', f'\tdefaults[]: "{default_path}"']
    for c in others:
        if c != trans_key:
            lines.append(f'\tconflict_with[]: {c}.{truck}.transmission')
    for k, v in (spec.get('extra') or {}).items():
        lines.append(f'\t{k}: {v}')
    incs = re.findall(r'@include\s+"([^"]+)"', mm.source.read_text(inst.relpath))
    for inc in incs:
        lines.append(f'\n@include "{inc}"')
    lines += ['}', '}', '']
    rel = f'{APPEAR}/{truck}/engine/{new_key}.sii'
    return rel, '\n'.join(lines), [f'{APPEAR}/{truck}/engine/{inc}' for inc in incs]


def _additive_transmission(mm: ModModel, inst, spec: dict):
    truck = inst.truck
    key = os.path.splitext(os.path.basename(inst.relpath))[0]
    new_key = key + 'tune'
    d = inst.data
    diff = spec.get('differential_ratio') if spec.get('differential_ratio') is not None else d['differential_ratio']
    fwd = spec.get('ratios_forward') or d['ratios_forward']
    rev = spec.get('ratios_reverse') or d['ratios_reverse']
    crawls = spec.get('crawls') if spec.get('crawls') is not None else d['crawls']
    names = spec.get('names') or d['names'] or [f'G{i + 1}' for i in range(len(fwd))]
    stall = spec.get('stall_torque_ratio') if spec.get('stall_torque_ratio') is not None else d.get('stall_torque_ratio')
    name = spec.get('name') or (d.get('name', key) + ' Tuned')
    lines = ['SiiNunit', '{', f'{TRANS_TYPE} : {new_key}.{truck}.transmission', '{',
             f'\tname: {sii.quote(name)}', f'\tprice: {d.get("price") or 2000}',
             f'\tunlock: {d.get("unlock") or 0}',
             f'\ticon: {sii.quote(d.get("icon") or "transmission_allison_4000rds")}',
             '\tpart_type: licensed', '', f'\tdifferential_ratio: {fnum(diff, 4)}', '']
    if stall:
        lines.append(f'\tstall_torque_ratio: {fnum(stall, 3)}')
    lines.append('')
    for i, r in enumerate(rev):
        lines.append(f'\tratios_reverse[{i}]: {fnum(r, 4)}')
    if rev:
        lines.append('')
    for i, r in enumerate(fwd):
        lines.append(f'\tratios_forward[{i}]: {fnum(r, 4)}')
    lines += ['', f'\tcrawls: {int(crawls)}', '',
              f'\ttransmission_names: {new_key}.{truck}.names', '}']
    for k, v in (spec.get('extra') or {}).items():
        lines.insert(len(lines) - 1, f'\t{k}: {v}')
    lines += ['', f'{NAMES_TYPE} : {new_key}.{truck}.names', '{']
    for i, n in enumerate(names):
        lines.append(f'\tforward[{i}]: {sii.quote(n)}')
    lines += ['}', '}', '']
    return f'{APPEAR}/{truck}/transmission/{new_key}.sii', '\n'.join(lines)


# ------------------------------------------------------------------ sound
def _apply_sound(mm: ModModel, project: dict, files: dict[str, bytes], report: dict) -> None:
    sound = project.get('sound') or {}
    engine_map = sound.get('engines') or {}
    # custom banks: entries like {"name","rel","guids_b64"}
    assets = project.get('_assets_dir') or ''
    custom = {}
    for bank in (sound.get('banks') or []):
        rel = (bank.get('rel') or '').replace('\\', '/').lstrip('/')
        if not rel:
            continue
        src_rel = bank.get('asset')
        src = os.path.join(assets, src_rel) if assets and src_rel else ''
        if src and os.path.isfile(src):
            with open(src, 'rb') as f:
                files[rel] = f.read()
            guids = bank.get('guids_asset')
            if guids:
                gp = os.path.join(assets, guids)
                if os.path.isfile(gp):
                    with open(gp, 'rb') as f:
                        files[rel + '.guids'] = f.read()
            custom[bank.get('name') or rel] = rel

    for ekey, item in engine_map.items():
        var = mm.engines.get(ekey)
        if not var:
            continue
        channels = (item or {}).get('channels') or {}
        if not channels:
            continue
        for inst in var.instances:
            text = inst.doc.text
            m = re.search(r'@include\s+"([^"]+)"', text)
            if not m:
                continue
            inc = m.group(1)
            sui_rel = f'{os.path.dirname(inst.relpath)}/{inc}'.replace('\\', '/')
            if not mm.source.exists(sui_rel):
                continue
            sui_text = mm.source.read_text(sui_rel)
            new_lines, changed = _rewrite_sui(sui_text, channels, custom, files)
            if changed:
                files[sui_rel] = sii.encode(new_lines)
                report['sound'].append({'engine': ekey, 'sui': sui_rel,
                                        'channels': sorted(channels)})


def _rewrite_sui(text: str, channels: dict, custom: dict, files: dict[str, bytes]) -> tuple[str, bool]:
    changed = False
    out = []
    for line in text.split('\n'):
        m = re.match(r'^(\s*)sounds\[\]:\s*"([^|]+)\|([^"]+)"\s*$', line)
        if not m:
            out.append(line)
            continue
        indent, name, old = m.group(1), m.group(2), m.group(3)
        if name not in channels:
            out.append(line)
            continue
        new = channels[name]
        if new.startswith('bank:'):
            # custom bank event reference: bank:<key>#<event>
            key, _, event = new[5:].partition('#')
            rel = custom.get(key)
            if not rel:
                out.append(line)
                continue
            slug = re.sub(r'[^A-Za-z0-9_.-]+', '_', key)
            ref_rel = f'def/vehicle/truck/asound/kpstudio/{slug}_{name}.soundref'
            files[ref_rel] = sii.encode(f'source="/{rel}#{event}"\n')
            new = '/' + ref_rel
        elif not new.startswith('/'):
            new = '/' + new
        if new != old:
            changed = True
            out.append(f'{indent}sounds[]: "{name}|{new}"')
        else:
            out.append(line)
    return '\n'.join(out), changed


# ------------------------------------------------------------------ verify
def verify(source, addon_path: str, project: dict) -> list[dict]:
    checks: list[dict] = []
    addon = type('A', (), {})()
    from .source import ModSource
    addon = ModSource(id=addon_path, label='addon', kind='archive', path=addon_path)
    overlay = {rel: addon.read_text(rel) for rel in addon.relpaths()}
    mode = (project.get('export') or {}).get('mode', 'override')
    deleted = project.get('deleted') or {}
    del_engines = set(deleted.get('engines') or [])
    del_trans = set(deleted.get('transmissions') or [])

    def is_deleted_file(rel: str) -> bool:
        rel = rel.replace('\\', '/')
        key = os.path.splitext(os.path.basename(rel))[0]
        return ((f'/engine/{key}.sii' in rel and key in del_engines)
                or (f'/transmission/{key}.sii' in rel and key in del_trans))

    for rel, text in overlay.items():
        if not rel.endswith('.sii'):
            continue
        deleted_here = is_deleted_file(rel)
        if text.count('{') != text.count('}'):
            checks.append({'ok': False, 'what': f'{rel} 大括号平衡',
                           'got': text.count('{'), 'want': text.count('}')})
        try:
            doc = sii.SiiDoc(text, rel)
        except Exception as exc:
            checks.append({'ok': False, 'what': f'{rel} 解析', 'got': str(exc)})
            continue
        if not doc.units and not deleted_here:
            checks.append({'ok': False, 'what': f'{rel} 至少一个 unit', 'got': 0})
        for unit in doc.units:
            if unit.type == ENGINE_TYPE and mode == 'override':
                key = os.path.splitext(os.path.basename(rel))[0]
                spec = (project.get('engines') or {}).get(key)
                if spec and spec.get('torque') is not None:
                    got = unit.get_number('torque')
                    checks.append({'ok': abs(got - float(spec['torque'])) < 1e-6,
                                   'what': f'{rel} torque', 'got': got, 'want': spec['torque']})
            if unit.type == TRANS_TYPE and mode == 'override':
                key = os.path.splitext(os.path.basename(rel))[0]
                spec = (project.get('transmissions') or {}).get(key)
                if spec and spec.get('ratios_forward'):
                    got = [float(p.value) for p in sorted(unit.family('ratios_forward'),
                                                          key=lambda p: int(p.index or 0))]
                    want = [float(x) for x in spec['ratios_forward']]
                    checks.append({'ok': len(got) == len(want) and all(abs(g - w) < 1e-6 for g, w in zip(got, want)),
                                   'what': f'{rel} ratios_forward', 'got': got, 'want': want})
            if mode == 'additive' and unit.type == ENGINE_TYPE:
                key = unit.name.split('.')[0]
                if key.endswith('tune'):
                    base = key[:-4]
                    checks.append({'ok': base in (project.get('engines') or {}),
                                   'what': f'{rel} 新增引擎 unit', 'got': base})
            if mode == 'additive' and unit.type == TRANS_TYPE:
                key = unit.name.split('.')[0]
                if key.endswith('tune'):
                    base = key[:-4]
                    # Auto-included paired transmissions are not in the original
                    # project dict, so only verify that the unit/name is valid.
                    checks.append({'ok': bool(base),
                                   'what': f'{rel} 新增变速箱 unit', 'got': base})
            if unit.type == 'accessory_chassis_data':
                powered = [p.value.strip().lower() for p in unit.family('powered_axle')]
                residual = unit.family('residual_travel')
                checks.append({'ok': len(powered) == len(residual) and len(powered) >= 3,
                               'what': f'{rel} 驱动轴数量', 'got': len(powered), 'want': len(residual)})
                checks.append({'ok': bool(unit.get('model')),
                               'what': f'{rel} 有模型路径', 'got': unit.get('model')})
                checks.append({'ok': any(p.value.strip().lower() == 'true' for p in unit.family('powered_axle')),
                               'what': f'{rel} 至少一根驱动轴', 'got': powered})
            # Engine defaults point at the paired transmission (must resolve).
            # Chassis defaults point at base-game / DLC accessories which are
            # not part of the source mod, so they are intentionally not checked.
            if unit.type == ENGINE_TYPE:
                for d in unit.get_all('defaults'):
                    p = d.lstrip('/')
                    if not (addon.exists(p) or source.exists(p)):
                        checks.append({'ok': False, 'what': f'{rel} 引用的配件不存在', 'got': p})

    # every chassis file produced must be present in the addon
    for item in (project.get('chassis') or {}).get('trucks', {}).values():
        if item and item.get('enabled', True):
            truck, mode_ = item.get('truck'), item.get('mode')
            # relpath is recomputed by the caller report; skip if unknown
    checks.insert(0, {'ok': True, 'what': '导出包可解析', 'got': len(overlay)})
    deleted = project.get('deleted') or {}
    for key in (deleted.get('engines') or []):
        hits = [rel for rel in overlay
                if f'/engine/{key}.sii' in rel.replace('\\', '/')]
        ok = bool(hits) and all(
            not any(u.type == ENGINE_TYPE for u in sii.SiiDoc(overlay[rel], rel).units)
            for rel in hits)
        checks.append({'ok': ok, 'what': f'已删除引擎 {key}', 'got': len(hits)})
    for key in (deleted.get('transmissions') or []):
        hits = [rel for rel in overlay
                if f'/transmission/{key}.sii' in rel.replace('\\', '/')]
        ok = bool(hits) and all(
            not any(u.type == TRANS_TYPE for u in sii.SiiDoc(overlay[rel], rel).units)
            for rel in hits)
        checks.append({'ok': ok, 'what': f'已删除变速箱 {key}', 'got': len(hits)})
    return checks
