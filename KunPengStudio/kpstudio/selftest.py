# -*- coding: utf-8 -*-
"""End-to-end self-test for KunPeng Powertrain Studio (no game required)."""
from __future__ import annotations

import os
import tempfile
import zipfile

from . import __version__, catalog, model as M, presets, project as P, sound, source
from .export import build_export
from .powertrain import ModModel

FAILED: list[str] = []


def check(cond: bool, what: str, detail: str = '') -> None:
    print(f'  [{"ok" if cond else "FAIL"}] {what}' + (f'  {detail}' if detail and not cond else ''))
    if not cond:
        FAILED.append(what)


def pick_source():
    best = None
    for s in source.discover_sources():
        try:
            mm = ModModel.load(s)
        except Exception:
            continue
        if not mm.engines:
            continue
        ev = presets.ev_engine_keys(mm)
        score = len(mm.trucks) + len(mm.engines) * 2 + len(ev) * 20
        if '鲲鹏' in (s.label or '') or 'KunPeng' in (s.label or ''):
            score += 1000
        if best is None or score > best[0]:
            best = (score, s, mm)
    if best is None:
        raise SystemExit('没有找到包含引擎定义的 mod')
    return best[1], best[2]


def main() -> int:
    print(f'KunPeng Powertrain Studio {__version__} selftest')
    src, mm = pick_source()
    print(f'\n[1] 源 mod: {src.label}')
    check(len(mm.trucks) >= 19, f'卡车 {len(mm.trucks)} 台')
    check(len(mm.engines) >= 4, f'引擎 {len(mm.engines)} 个')
    check(len(mm.transmissions) >= 2, f'变速箱 {len(mm.transmissions)} 个')

    print('\n[2] SII 解析往返')
    n = bad = 0
    for rel in src.relpaths():
        if not rel.endswith('.sii'):
            continue
        n += 1
        from . import sii
        text = src.read_text(rel)
        if '\n'.join(sii.SiiDoc(text, rel).lines) != text:
            bad += 1
    check(n > 100 and bad == 0, f'{n} 个文件逐字节往返，{bad} 个被修改')

    print('\n[3] 推荐调校 + 联动模拟')
    tune = presets.recommended(mm, target_hp=4000, target_top_kmh=320)
    if not tune['engines']:
        print('  [FAIL] 推荐调校没有生成引擎（源 mod 缺少 EV 动力总成）')
        return 1
    ek = 'kp16e8n70b' if 'kp16e8n70b' in tune['engines'] else next(iter(tune['engines']))
    spec = dict(mm.engine_spec(ek))
    spec.update(tune['engines'][ek])
    tk = spec.get('paired_transmission')
    tspec = dict(mm.transmission_spec(tk))
    tspec.update(tune['transmissions'].get(tk, {}))
    sim = M.simulate(spec, tspec, None)
    perf = sim['coupled']['performance']
    check(sim['ok'], '模拟成功')
    check(315 <= perf['top_speed_gearing_kmh'] <= 325, f"齿比极速 {perf['top_speed_gearing_kmh']} km/h")
    check(perf['zero_to_100_s'] is not None and perf['zero_to_100_s'] < 10,
          f"0–100 {perf['zero_to_100_s']} s")
    rev = (tspec.get('ratios_reverse') or [])
    if rev:
        rev_top = (spec['rpm_limit'] / (abs(rev[0]) * tspec['differential_ratio'])
                   * M.DEFAULT_WHEEL_CIRCUMFERENCE * 60 / 1000)
        check(8 <= rev_top <= 20, f'倒挡极速 {rev_top:.1f} km/h（目标 8–20）')

    print('\n[4] 项目保存 / 载入')
    p = P.new_project(src, mm, '_selftest')
    p['engines'] = tune['engines']
    p['transmissions'] = tune['transmissions']
    p['chassis']['trucks']['peterbilt.389'] = {'enabled': True, 'mode': '6x6'}
    saved = P.save(p, '_selftest')
    loaded = P.load('_selftest')
    check(loaded.get('name') == '_selftest', '项目名称')
    check('kp16e8n70b' in (loaded.get('engines') or {}), '引擎改动已保存')
    check(loaded['chassis']['trucks']['peterbilt.389']['mode'] == '6x6', '6x6 配置已保存')
    P.delete('_selftest')

    print('\n[5] 6x6 底盘生成')
    check(len(catalog.trucks()) >= 19, f"内置目录 {len(catalog.trucks())} 台车")
    gen = catalog.generate('peterbilt.389', '6x6')
    check(gen['powered'] == [True, True, True], '三轴全驱')
    check('kp6x6' in gen['relpath'] and gen['text'].count('{') == gen['text'].count('}'), 'def 结构完整')
    check(('@include "sound.sui"' in gen['text']), '保留 sound.sui 引用')
    check('conflict_with' not in gen['text'], '移除 cabin 冲突（商店可选）')

    print('\n[6] 声音通道解析')
    si = sound.SoundIndex(mm)
    ch = si.channels('kp16e8n70b')
    check(ch.get('ok') and len(ch.get('channels') or []) >= 1,
          f"通道 {[c['name'] for c in ch.get('channels') or []]}")

    print('\n[7] 导出（覆盖 / 新增 / 声音 / 6x6）')
    tmp = tempfile.mkdtemp(prefix='kp_selftest_')
    p['export']['mode'] = 'override'
    p['export']['mod_name'] = 'zzz_selftest'
    p['sound']['engines']['kp16e8n70b'] = {
        'channels': {'engine': 'def/vehicle/truck/asound/kenworth/sound_engine.soundref'}}
    res = build_export(mm, p, os.path.join(tmp, 'override.scs'))
    check(res['ok'], f"覆盖导出自检 {res['summary']['passed']}/{res['summary']['total']}")
    z = zipfile.ZipFile(res['path'])
    check(any('kp6x6' in n for n in z.namelist()), '6x6 文件在包内')
    check(any('/chassis/' in n for n in z.namelist()), '底盘文件在包内')
    sui = 'def/vehicle/truck/peterbilt.389/engine/sound1.sui'
    check(sui in z.namelist() and '/def/vehicle/truck/asound/kenworth/sound_engine.soundref'
          in z.read(sui).decode('utf-8'), '声音重映射写入 .sui')

    p['export']['mode'] = 'additive'
    res2 = build_export(mm, p, os.path.join(tmp, 'additive.scs'))
    check(res2['ok'], f"新增导出自检 {res2['summary']['passed']}/{res2['summary']['total']}")
    check(any(n.endswith('kp16e8n70btune.sii') for n in res2['entries']), '新增引擎 unit')
    check(any(n.endswith('kpsebtune.sii') for n in res2['entries']), '新增变速箱 unit')

    # Regression: additive mode with only the engine tuned must auto-include
    # its paired transmission and point defaults[] at the generated tune.
    p_auto = P.new_project(src, mm, 'auto-transmission')
    p_auto['engines'] = {'kp16e8n70': tune['engines']['kp16e8n70']}
    p_auto['transmissions'] = {}
    p_auto['export']['mode'] = 'additive'
    res3 = build_export(mm, p_auto, os.path.join(tmp, 'auto-trans.scs'))
    check(res3['ok'], f"自动配对变速箱自检 {res3['summary']['passed']}/{res3['summary']['total']}")
    check(any(n.endswith('kpseatune.sii') for n in res3['entries']), '自动生成配对变速箱')
    with zipfile.ZipFile(res3['path']) as z3:
        rel3 = next((n for n in z3.namelist()
                     if n.endswith('peterbilt.389/engine/kp16e8n70tune.sii')), None)
        defaults = [l for l in z3.read(rel3).decode('utf-8').splitlines()
                    if 'defaults' in l] if rel3 else []
    check(bool(defaults) and 'kpseatune.sii' in defaults[0], 'defaults 指向自动生成的 Tuned 变速箱')

    print('\n' + ('全部通过' if not FAILED else f'{len(FAILED)} 项失败'))
    for f in FAILED:
        print('  FAIL:', f)
    return 0 if not FAILED else 1


if __name__ == '__main__':
    raise SystemExit(main())
