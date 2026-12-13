# -*- coding: utf-8 -*-
"""ATS-compatible powertrain physics and the coupled drivetrain simulator.

    wheel_rpm   = engine_rpm / (gear_ratio * differential_ratio)
    speed[km/h] = wheel_rpm * circumference[m] * 60 / 1000
    power[kW]   = torque[Nm] * rpm * 2*pi/60 / 1000
    force[N]    = torque(rpm) * gear_ratio * diff * efficiency / wheel_radius
    drag[N]     = air_resistance * v^2 + rolling_resistance
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field, asdict

HP_PER_KW = 1.0 / 0.745699872
GRAVITY = 9.81

DEFAULT_WHEEL_CIRCUMFERENCE = 3.13
DEFAULT_AIR_RESISTANCE = 3.0
DEFAULT_RRC = 6.0
DEFAULT_MASS = 36000.0
DEFAULT_EFFICIENCY = 0.92
DEFAULT_MU = 0.80
DEFAULT_TOTAL_AXLES = 3
DEFAULT_DRIVEN_AXLES = 2
DEFAULT_SHIFT_FRACTION = 0.955

DEFAULT_VEHICLE = {
    'wheel_circumference': DEFAULT_WHEEL_CIRCUMFERENCE,
    'air_resistance': DEFAULT_AIR_RESISTANCE,
    'rrc': DEFAULT_RRC,
    'mass': DEFAULT_MASS,
    'efficiency': DEFAULT_EFFICIENCY,
    'mu': DEFAULT_MU,
    'total_axles': DEFAULT_TOTAL_AXLES,
    'driven_axles': DEFAULT_DRIVEN_AXLES,
    'shift_fraction': DEFAULT_SHIFT_FRACTION,
}


# --------------------------------------------------------------------- basics
def kw_from_torque(torque_nm: float, rpm: float) -> float:
    return torque_nm * rpm * (2.0 * math.pi / 60.0) / 1000.0


def hp_from_kw(kw: float) -> float:
    return kw * HP_PER_KW


def torque_at(curve: list[tuple[float, float]], peak_nm: float, rpm: float) -> float:
    if not curve:
        return peak_nm
    pts = sorted(curve, key=lambda p: p[0])
    if rpm <= pts[0][0]:
        return peak_nm * pts[0][1]
    if rpm >= pts[-1][0]:
        return peak_nm * pts[-1][1]
    for (r0, f0), (r1, f1) in zip(pts, pts[1:]):
        if r0 <= rpm <= r1:
            t = 0.0 if r1 == r0 else (rpm - r0) / (r1 - r0)
            return peak_nm * (f0 + (f1 - f0) * t)
    return peak_nm * pts[-1][1]


def _flat_span(curve: list[tuple[float, float]]) -> float:
    pts = sorted(curve, key=lambda p: p[0])
    fmax = max([f for _, f in pts], default=1.0)
    last = 0.0
    for r, f in pts:
        if f >= fmax - 1e-9:
            last = r
    return last


def peak_stats(peak_nm: float, curve: list[tuple[float, float]], rpm_limit: float) -> dict:
    step = max(10.0, rpm_limit / 240.0)
    best = {'kw': 0.0, 'rpm': 0.0, 'torque': 0.0}
    r = 0.0
    while r <= max(rpm_limit, 1.0) + 1e-9:
        t = torque_at(curve, peak_nm, r)
        kw = kw_from_torque(t, r)
        if kw > best['kw']:
            best = {'kw': kw, 'rpm': r, 'torque': t}
        r += step
    return {
        'peak_kw': best['kw'],
        'peak_hp': hp_from_kw(best['kw']),
        'peak_power_rpm': best['rpm'],
        'peak_torque_nm': peak_nm * max([f for _, f in curve], default=1.0),
        'flat_torque_rpm': _flat_span(curve),
    }


def engine_power_curve(peak_nm: float, curve: list[tuple[float, float]],
                       rpm_limit: float, step: float = 50.0) -> list[dict]:
    top = max(rpm_limit, max([p[0] for p in curve], default=rpm_limit))
    out = []
    r = 0.0
    while r <= top + 1e-9:
        t = torque_at(curve, peak_nm, r)
        kw = kw_from_torque(t, r)
        out.append({'rpm': round(r, 1), 'torque': round(t, 1),
                    'kw': round(kw, 2), 'hp': round(hp_from_kw(kw), 1)})
        r += step
    return out


def wheel_rpm(engine_rpm: float, ratio: float, diff: float) -> float:
    d = abs(ratio) * abs(diff)
    return engine_rpm / d if d else 0.0


def speed_kmh(engine_rpm: float, ratio: float, diff: float, circumference: float) -> float:
    return wheel_rpm(engine_rpm, ratio, diff) * circumference * 60.0 / 1000.0


def engine_rpm_for_speed(kmh: float, ratio: float, diff: float, circumference: float) -> float:
    wheel = (kmh * 1000.0 / 60.0) / circumference
    return wheel * abs(ratio) * abs(diff)


def top_ratio_for_speed(target_kmh: float, rpm_limit: float, diff: float,
                        circumference: float) -> float:
    if target_kmh <= 0:
        return 0.0
    return rpm_limit * circumference * 60.0 / (1000.0 * target_kmh * abs(diff))


def wheel_radius(circumference: float) -> float:
    return circumference / (2.0 * math.pi)


def engine_force_n(torque_nm: float, ratio: float, diff: float,
                   efficiency: float, circumference: float) -> float:
    r = wheel_radius(circumference)
    return torque_nm * abs(ratio) * abs(diff) * efficiency / r if r else 0.0


# ------------------------------------------------------------------ drag model
def drag_force_n(v_ms: float, air: float = DEFAULT_AIR_RESISTANCE,
                 rrc: float = DEFAULT_RRC, mass: float = DEFAULT_MASS) -> float:
    return air * v_ms * v_ms + (rrc * mass / 1000.0) * GRAVITY


def traction_limit_n(vehicle: dict) -> float:
    mass = float(vehicle.get('mass', DEFAULT_MASS))
    mu = float(vehicle.get('mu', DEFAULT_MU))
    driven = float(vehicle.get('driven_axles', DEFAULT_DRIVEN_AXLES))
    total = max(1.0, float(vehicle.get('total_axles', DEFAULT_TOTAL_AXLES)))
    return mu * mass * GRAVITY * (driven / total)


def normalized_vehicle(v: dict | None) -> dict:
    out = dict(DEFAULT_VEHICLE)
    if v:
        for k in out:
            if v.get(k) is not None:
                try:
                    out[k] = float(v[k])
                except (TypeError, ValueError):
                    pass
    out['total_axles'] = max(1, int(out['total_axles']))
    out['driven_axles'] = max(0, min(int(out['driven_axles']), out['total_axles']))
    return out


# ------------------------------------------------------------------- curves
def make_ev_curve(base_rpm: float, limit_rpm: float, step: float = 500.0) -> list[tuple[float, float]]:
    base_rpm = max(1.0, float(base_rpm))
    limit_rpm = max(base_rpm + step, float(limit_rpm))
    pts: list[tuple[float, float]] = [(0.0, 1.0)]
    r = step
    while r < base_rpm - 1e-6:
        pts.append((round(r, 1), 1.0))
        r += step
    pts.append((round(base_rpm, 1), 1.0))
    r = base_rpm + step
    while r < limit_rpm - 1e-6:
        pts.append((round(r, 1), round(base_rpm / r, 4)))
        r += step
    pts.append((round(limit_rpm, 1), round(base_rpm / limit_rpm, 4)))
    return pts


def make_flat_curve(limit_rpm: float, step: float = 500.0) -> list[tuple[float, float]]:
    pts = [(0.0, 1.0)]
    r = step
    while r < limit_rpm - 1e-6:
        pts.append((round(r, 1), 1.0))
        r += step
    pts.append((round(limit_rpm, 1), 1.0))
    return pts


def scale_curve(curve, rpm_scale: float = 1.0, factor_scale: float = 1.0):
    return [(round(r * rpm_scale, 1), round(f * factor_scale, 4)) for r, f in curve]


def torque_for_power_hp(target_hp: float, rpm: float) -> float:
    if rpm <= 0:
        return 0.0
    kw = target_hp / HP_PER_KW
    return kw * 1000.0 / (rpm * (2.0 * math.pi / 60.0))


def ladder_from_top(top_ratio: float, gears: int, step: float) -> list[float]:
    gears = max(1, int(gears))
    step = max(1.01, float(step))
    return [round(top_ratio * (step ** i), 3) for i in range(gears - 1, -1, -1)]


def ratio_steps(ratios: list[float]) -> list[float]:
    out = []
    for a, b in zip(ratios, ratios[1:]):
        out.append(round(abs(a) / abs(b), 3) if b else 0.0)
    return out


def build_info_lines(peak_nm: float, curve, rpm_limit: float,
                     flat_rpm: float | None = None) -> list[str]:
    st = peak_stats(peak_nm, curve, rpm_limit)
    hp = int(round(st['peak_hp']))
    kw = int(round(st['peak_kw']))
    nm = int(round(st['peak_torque_nm']))
    flat = int(round(flat_rpm if flat_rpm is not None else st['flat_torque_rpm']))
    return [f'{hp} @@hp@@ ({kw}@@kw@@)', f'{nm} @@nm@@', f'0-{flat} @@rpm@@']


# ------------------------------------------------------------------ simulator
def _engine_spec(engine: dict) -> dict:
    return {
        'torque': float(engine.get('torque') or 0),
        'curve': [(float(a), float(b)) for a, b in (engine.get('torque_curve') or [])],
        'rpm_limit': float(engine.get('rpm_limit') or 1),
        'rpm_idle': float(engine.get('rpm_idle') or 0),
        'name': engine.get('name') or '',
    }


def simulate(engine: dict | None, transmission: dict | None,
             vehicle: dict | None = None) -> dict:
    """Coupled engine + transmission + vehicle simulation."""
    veh = normalized_vehicle(vehicle)
    circ = veh['wheel_circumference']
    eff = veh['efficiency']
    mass = veh['mass']
    mu_limit = traction_limit_n(veh)

    if not engine or not transmission:
        return {'ok': False, 'error': 'missing engine or transmission', 'vehicle': veh}

    eng = _engine_spec(engine)
    peak = eng['torque']
    curve = eng['curve']
    limit = max(1.0, eng['rpm_limit'])
    idle = min(max(0.0, eng['rpm_idle']), limit)
    ratios = [float(r) for r in (transmission.get('ratios_forward') or []) if float(r) > 0]
    if not ratios:
        return {'ok': False, 'error': '变速箱没有前进档速比', 'vehicle': veh}
    diff = float(transmission.get('differential_ratio') or 1.0)
    names = transmission.get('names') or [f'G{i + 1}' for i in range(len(ratios))]
    shift_rpm = min(limit, max(idle + 100.0, limit * veh['shift_fraction']))

    # per-gear data -------------------------------------------------------
    gears = []
    gear_lines = []
    force_lines = []
    for i, ratio in enumerate(ratios):
        total = abs(ratio) * abs(diff)
        v_idle = speed_kmh(max(idle, 1.0), ratio, diff, circ)
        v_limit = speed_kmh(limit, ratio, diff, circ)
        speeds = {
            'idle': round(v_idle, 1),
            '1000': round(speed_kmh(1000.0, ratio, diff, circ), 1),
            'peak_torque': round(speed_kmh(max(peak_stats(peak, curve, limit)['flat_torque_rpm'], 1.0),
                                           ratio, diff, circ), 1),
            'limit': round(v_limit, 1),
        }
        # speed/rpm line
        n = 40
        line = []
        for k in range(n + 1):
            v = v_idle + (v_limit - v_idle) * k / n
            rpm = engine_rpm_for_speed(v, ratio, diff, circ)
            line.append([round(v, 2), round(rpm, 1)])
        gear_lines.append({'gear': i, 'name': names[i] if i < len(names) else f'G{i + 1}',
                           'ratio': ratio, 'total_ratio': round(total, 3), 'points': line})
        # wheel force line
        fl = []
        for k in range(61):
            v = v_idle + (v_limit - v_idle) * k / 60
            rpm = engine_rpm_for_speed(v, ratio, diff, circ)
            tq = torque_at(curve, peak, rpm)
            f = engine_force_n(tq, ratio, diff, eff, circ)
            fl.append([round(v, 2), round(f, 0), round(min(f, mu_limit), 0)])
        force_lines.append({'gear': i, 'name': names[i] if i < len(names) else f'G{i + 1}',
                            'points': fl})
        gears.append({
            'index': i,
            'name': names[i] if i < len(names) else f'G{i + 1}',
            'ratio': round(ratio, 4),
            'total_ratio': round(total, 3),
            'speeds': speeds,
            'force_at_limit': round(engine_force_n(torque_at(curve, peak, limit), ratio, diff, eff, circ), 0),
            'force_at_peak_torque': round(engine_force_n(peak, ratio, diff, eff, circ), 0),
        })

    # acceleration integration (upshift at shift_rpm) ---------------------
    dt = 0.01
    v = 0.0
    t = 0.0
    gear = 0
    accel_points = [[0.0, 0.0, 0.0]]  # kmh, m/s2, time
    zero_to_100 = None
    max_v = 0.0
    top_reached = None
    while t < 120.0 and v < 120.0:
        ratio = ratios[gear]
        rpm = engine_rpm_for_speed(v * 3.6, ratio, diff, circ) if v > 0.01 else max(idle, 1.0)
        if rpm > shift_rpm and gear < len(ratios) - 1:
            gear += 1
            continue
        tq = torque_at(curve, peak, min(rpm, limit))
        f = engine_force_n(tq, ratio, diff, eff, circ)
        f = min(f, mu_limit)
        drag = drag_force_n(v, veh['air_resistance'], veh['rrc'], mass)
        a = (f - drag) / mass
        if a <= 0.0 and v > 1.0:
            top_reached = v
            break
        v += a * dt
        t += dt
        if v > max_v:
            max_v = v
        if zero_to_100 is None and v * 3.6 >= 100.0:
            zero_to_100 = t
        if len(accel_points) < 4000 and int(t / dt) % 20 == 0:
            accel_points.append([round(v * 3.6, 1), round(a, 3), round(t, 2)])

    gearing_top = speed_kmh(limit, ratios[-1], diff, circ) if ratios else 0.0
    top_speed = (top_reached or max_v) * 3.6 if max_v else 0.0
    # gradeability in first gear at 10 km/h
    grade = 0.0
    if ratios:
        rpm_g = engine_rpm_for_speed(10.0, ratios[0], diff, circ)
        if rpm_g > limit:
            rpm_g = limit
        f_g = engine_force_n(torque_at(curve, peak, rpm_g), ratios[0], diff, eff, circ)
        grade = max(0.0, (min(f_g, mu_limit) - drag_force_n(10 / 3.6, veh['air_resistance'],
                                                           veh['rrc'], mass)) / (mass * GRAVITY)) * 100

    st = peak_stats(peak, curve, limit)
    return {
        'ok': True,
        'vehicle': veh,
        'engine': {
            'name': eng['name'],
            'peak_hp': round(st['peak_hp'], 1),
            'peak_kw': round(st['peak_kw'], 1),
            'peak_torque_nm': round(st['peak_torque_nm'], 1),
            'peak_power_rpm': round(st['peak_power_rpm'], 0),
            'rpm_limit': limit,
            'rpm_idle': idle,
            'curve': engine_power_curve(peak, curve, limit, step=max(25.0, limit / 180.0)),
        },
        'transmission': {
            'ratios_forward': ratios,
            'differential_ratio': diff,
            'names': names,
            'gears': gears,
        },
        'coupled': {
            'gear_lines': gear_lines,
            'force_lines': force_lines,
            'accel_points': accel_points,
            'drag_line': [[round(kmh, 1), round(drag_force_n(kmh / 3.6, veh['air_resistance'],
                                                             veh['rrc'], mass), 0)]
                          for kmh in range(0, 321, 10)],
            'traction_limit_n': round(mu_limit, 0),
            'shift_rpm': round(shift_rpm, 0),
            'performance': {
                'top_speed_gearing_kmh': round(gearing_top, 1),
                'top_speed_drag_kmh': round(top_speed, 1),
                'top_speed_kmh': round(min(gearing_top, top_speed) if top_speed else gearing_top, 1),
                'zero_to_100_s': round(zero_to_100, 2) if zero_to_100 else None,
                'grade_percent': round(grade, 1),
                'power_to_weight_hp_t': round(st['peak_hp'] / (mass / 1000.0), 1),
                'driven_axles': int(veh['driven_axles']),
                'total_axles': int(veh['total_axles']),
            },
        },
    }
