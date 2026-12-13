# -*- coding: utf-8 -*-
"""Ready-made tuning presets, including the EV torque-curve generator."""
from __future__ import annotations

from . import model as M
from .powertrain import ModModel


def ev_transmission_keys(mm: ModModel) -> list[str]:
    return sorted(k for k, v in mm.transmissions.items()
                  if int(v.sample.data.get('crawls') or 0) >= 1)


def ev_engine_keys(mm: ModModel) -> list[str]:
    tkeys = set(ev_transmission_keys(mm))
    return sorted(k for k, v in mm.engines.items()
                  if v.sample.data.get('paired_transmission') in tkeys)


def highest_power_ev_engines(mm: ModModel, tolerance: float = 0.01) -> list[str]:
    keys = ev_engine_keys(mm)
    if not keys:
        return []
    hp = {k: mm.engines[k].sample.data['peak_hp'] for k in keys}
    top = max(hp.values())
    return [k for k in keys if hp[k] >= top * (1.0 - tolerance)]


def ref_diff(mm: ModModel, engine_keys: list[str]) -> float:
    diffs = []
    for k in engine_keys:
        pk = mm.engines[k].sample.data.get('paired_transmission')
        if pk and pk in mm.transmissions:
            diffs.append(mm.transmissions[pk].sample.data['differential_ratio'])
    return max(diffs) if diffs else 9.84


def recommended(mm: ModModel, target_hp: float = 4000.0, target_top_kmh: float = 320.0,
                base_rpm: float = 4000.0, rpm_limit: float = 9000.0,
                driving_gears: int = 3, ratio_step: float = 1.45,
                crawl_factor: float = 1.9,
                wheel_circumference: float = M.DEFAULT_WHEEL_CIRCUMFERENCE,
                engine_keys: list[str] | None = None,
                reverse_top_kmh: float = 12.0, reverse_gears: int = 1,
                reverse_step: float = 1.5) -> dict:
    """Return ``{'engines': {...}, 'transmissions': {...}}`` tune specs."""
    engine_keys = engine_keys or highest_power_ev_engines(mm)
    if not engine_keys:
        engine_keys = ev_engine_keys(mm)
    d_ref = ref_diff(mm, engine_keys)
    motor_torque = M.torque_for_power_hp(target_hp, base_rpm)
    motor_curve = M.make_ev_curve(base_rpm, rpm_limit)
    top_ratio = M.top_ratio_for_speed(target_top_kmh, rpm_limit, d_ref, wheel_circumference)
    driving = M.ladder_from_top(top_ratio, driving_gears, ratio_step)
    crawl = round(driving[0] * crawl_factor, 3)
    ratios = [crawl] + driving
    names = ['C'] + [f'D{i}' for i in range(1, driving_gears)] + ['OD']

    engines: dict[str, dict] = {}
    tkeys: set[str] = set()
    for key in engine_keys:
        var = mm.engines[key]
        pk = var.sample.data.get('paired_transmission')
        if not pk or pk not in mm.transmissions:
            continue
        d = mm.transmissions[pk].sample.data['differential_ratio']
        scale = d_ref / d if d else 1.0
        torque = round(motor_torque * scale)
        curve = M.scale_curve(motor_curve, rpm_scale=1.0 / scale, factor_scale=1.0)
        limit = round(rpm_limit / scale, 1)
        idle = round(var.sample.data.get('rpm_idle', 0.0) / scale, 1)
        neutral = round((var.sample.data.get('rpm_limit_neutral') or rpm_limit) / scale, 1)
        base = round(base_rpm / scale, 1)
        band = [round(base), round(limit * 0.955)]
        engines[key] = {
            'paired_transmission': pk,
            'torque': torque,
            'torque_curve': [list(p) for p in curve],
            'rpm_idle': idle,
            'rpm_limit': limit,
            'rpm_limit_neutral': neutral,
            'rpm_range_low': band,
            'rpm_range_high': band,
            'rpm_range_power': band,
            'info': M.build_info_lines(torque, curve, limit, flat_rpm=base),
        }
        tkeys.add(pk)

    transmissions: dict[str, dict] = {}
    for tk in sorted(tkeys):
        var = mm.transmissions.get(tk)
        if var is None:
            continue
        d = var.sample.data['differential_ratio']
        g_top = M.top_ratio_for_speed(target_top_kmh, rpm_limit, d_ref, wheel_circumference)
        drive = M.ladder_from_top(g_top, driving_gears, ratio_step)
        # Reverse ladder: a numerically larger |ratio| means a slower reverse.
        # This keeps a 4000 hp powertrain from reversing like a missile.
        if reverse_gears and reverse_gears > 0 and reverse_top_kmh > 0:
            eng_limit = rpm_limit
            for _k, e in engines.items():
                if e.get('paired_transmission') == tk and e.get('rpm_limit'):
                    eng_limit = float(e['rpm_limit'])
                    break
            rev_base = eng_limit * wheel_circumference * 60.0 / (
                1000.0 * max(1.0, float(reverse_top_kmh)) * d)
            rev = [-round(rev_base * (reverse_step ** (reverse_gears - 1 - i)), 3)
                   for i in range(int(reverse_gears))]
        else:
            rev = var.sample.data['ratios_reverse']
        transmissions[tk] = {
            'ratios_forward': [round(drive[0] * crawl_factor, 3)] + drive,
            'ratios_reverse': rev,
            'differential_ratio': d,
            'crawls': 1,
            'names': names,
        }
    return {'engines': engines, 'transmissions': transmissions}


def preset_stats(mm: ModModel, tune: dict, vehicle: dict | None = None) -> dict:
    veh = M.normalized_vehicle(vehicle)
    out = {'engines': [], 'transmissions': []}
    best = None
    for key, spec in (tune.get('engines') or {}).items():
        var = mm.engines.get(key)
        if not var:
            continue
        before = var.sample.data
        torque = float(spec.get('torque') if spec.get('torque') is not None else before['torque'])
        curve = spec.get('torque_curve') or before['torque_curve']
        limit = float(spec.get('rpm_limit') if spec.get('rpm_limit') is not None else before['rpm_limit'])
        st = M.peak_stats(torque, curve, limit)
        out['engines'].append({
            'variant': key,
            'name': before.get('name'),
            'before_hp': round(before['peak_hp']),
            'after_hp': round(st['peak_hp']),
            'before_torque': round(before['peak_torque_nm']),
            'after_torque': round(st['peak_torque_nm']),
            'before_rpm_limit': before['rpm_limit'],
            'after_rpm_limit': limit,
            'peak_power_rpm': round(st['peak_power_rpm']),
            'type': before.get('type'),
        })
        if best is None or st['peak_hp'] > best[1]:
            best = (key, st['peak_hp'], torque, curve, limit)

    for key, spec in (tune.get('transmissions') or {}).items():
        var = mm.transmissions.get(key)
        if not var:
            continue
        before = var.sample.data
        ratios = spec.get('ratios_forward') or before['ratios_forward']
        diff = float(spec.get('differential_ratio') if spec.get('differential_ratio') is not None
                     else before['differential_ratio'])
        sim = None
        if best:
            eng = {'torque': best[2], 'torque_curve': best[3], 'rpm_limit': best[4],
                   'rpm_idle': 0, 'name': best[0]}
            trans = {'ratios_forward': ratios, 'differential_ratio': diff,
                     'names': spec.get('names') or before['names']}
            sim = M.simulate(eng, trans, veh)
        out['transmissions'].append({
            'variant': key,
            'name': before.get('name'),
            'before_ratios': before['ratios_forward'],
            'after_ratios': ratios,
            'before_diff': before['differential_ratio'],
            'after_diff': diff,
            'steps': M.ratio_steps(ratios),
            'gears': sim['transmission']['gears'] if sim and sim.get('ok') else [],
            'performance': sim['coupled']['performance'] if sim and sim.get('ok') else None,
        })
    return out
