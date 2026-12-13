import { esc, fmt, num, toast } from '../ui.js';
import { gearSpeedChart, forceChart, accelChart, legend, color } from '../charts.js';
import {
  state, engineSpec, transSpec, effectiveTransKey, vehicle, selectEngine, selectTrans,
  updateVehicle, setAudioParam, stopPreview,
} from '../store.js';
import { previewChannel } from '../flows.js';
import { peakOf } from '../physics.js';

function speedAtRpm(rpm, ratio, diff, circ) {
  const total = Math.abs(ratio) * Math.abs(diff);
  return total ? rpm / total * circ * 60 / 1000 : 0;
}

export function render(state) {
  const sim = state.sim?.ok ? state.sim : null;
  const eng = engineSpec();
  const trans = transSpec(effectiveTransKey());
  const veh = vehicle();
  const perf = sim?.coupled?.performance;
  const rpm = state.audioRpm;
  const circ = veh.wheel_circumference;
  const gears = sim?.transmission?.gears || (trans?.ratios_forward || []).map((r, i) => ({
    name: (trans.names || [])[i] || `G${i + 1}`, ratio: r,
  }));
  const rows = gears.map((g) => ({
    ...g,
    speed: speedAtRpm(rpm, g.ratio, trans?.differential_ratio || 1, circ),
    top: speedAtRpm(eng?.rpm_limit || 1, g.ratio, trans?.differential_ratio || 1, circ),
  }));
  return `
  <div class="page-head">
    <div>
      <div class="page-title">联动模拟</div>
      <div class="page-sub">引擎曲线 × 档位速比 × 主减速比 × 轮周长，实时联动；拖动转速游标可同步试听。</div>
    </div>
    <div class="page-actions">
      <button class="btn ghost sm" data-action="preset">推荐调校</button>
      <button class="btn ghost sm" data-goto="export">导出</button>
    </div>
  </div>

  <div class="grid cols-4">
    <div class="stat"><div class="stat-label">极速（齿比）</div><div class="stat-value amber">${perf ? fmt(perf.top_speed_gearing_kmh) : '—'}<small>km/h</small></div><div class="stat-hint">最高档 @ 断油</div></div>
    <div class="stat"><div class="stat-label">极速（风阻）</div><div class="stat-value cyan">${perf ? fmt(perf.top_speed_drag_kmh) : '—'}<small>km/h</small></div><div class="stat-hint">功率平衡点</div></div>
    <div class="stat"><div class="stat-label">0–100 km/h</div><div class="stat-value green">${perf?.zero_to_100_s ? fmt(perf.zero_to_100_s, 2) : '—'}<small>s</small></div><div class="stat-hint">无打滑理想估算</div></div>
    <div class="stat"><div class="stat-label">爬坡能力</div><div class="stat-value">${perf ? fmt(perf.grade_percent, 1) : '—'}<small>%</small></div><div class="stat-hint">一档 10 km/h</div></div>
  </div>

  <div class="grid side mt14">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>动力总成</div>
        <span class="badge ${sim ? 'green' : ''}">${state.simLoading ? '计算中…' : (sim ? '实时' : '等待')}</span></div>
      <div class="form-row">
        <label class="field"><span>引擎</span>
          <select data-sel="engine">${state.model.engines.map((e) => {
            const hp = peakOf(engineSpec(e.key)).hp;
            return `<option value="${esc(e.key)}" ${e.key === state.engineKey ? 'selected' : ''}>${esc(e.name || e.key)} · ${fmt(hp)}hp</option>`;
          }).join('')}</select>
        </label>
        <label class="field"><span>变速箱</span>
          <select data-sel="trans">${state.model.transmissions.map((t) => `<option value="${esc(t.key)}" ${t.key === effectiveTransKey() ? 'selected' : ''}>${esc(t.name || t.key)}</option>`).join('')}</select>
        </label>
      </div>
      <div class="row mt14 between">
        <div class="row"><span class="badge">断油 ${fmt(eng?.rpm_limit)}</span><span class="badge">升档 ${sim ? fmt(sim.coupled.shift_rpm) : '—'}</span><span class="badge">${fmt(perf?.power_to_weight_hp_t || 0, 1)} hp/t</span></div>
        <div class="row"><span class="muted small">主减速比</span><strong class="mono">${fmt(trans?.differential_ratio, 3)}</strong></div>
      </div>

      <div class="card-head mt20"><div class="card-title"><span class="bar"></span>转速游标 → 各档车速</div>
        <div class="row"><button class="btn ghost sm" id="btnPlay">${state.audioOn ? '停止试听' : '试听此转速'}</button></div></div>
      <div class="range-row">
        <span class="mono muted" style="width:64px">${fmt(rpm)}</span>
        <input type="range" id="rpmRange" min="0" max="${eng?.rpm_limit || 9000}" step="25" value="${rpm}">
        <span class="mono muted" style="width:52px;text-align:right">rpm</span>
      </div>
      <div class="table-wrap mt8">
        <table class="tbl">
          <thead><tr><th>档</th><th class="num">速比</th><th class="num">该转速车速</th><th class="num">断油车速</th></tr></thead>
          <tbody>
            ${rows.map((g) => `<tr>
              <td>${esc(g.name)}</td><td class="num">${fmt(g.ratio, 3)}</td>
              <td class="num amber">${fmt(g.speed, 1)}</td><td class="num dim">${fmt(g.top, 1)}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="note mt8">拖动游标时，声音工作室会按当前引擎的 engine 通道实时变速（本机扬声器播放）；未开始试听时只更新数值。</div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>车辆参数</div></div>
      <div class="form-row">
        <label class="field"><span>车轮周长 m</span><input data-vfield="wheel_circumference" type="number" step="0.01" value="${veh.wheel_circumference}"></label>
        <label class="field"><span>总质量 kg</span><input data-vfield="mass" type="number" step="500" value="${veh.mass}"></label>
        <label class="field"><span>空气阻力</span><input data-vfield="air_resistance" type="number" step="0.1" value="${veh.air_resistance}"></label>
        <label class="field"><span>滚动阻力 kg/t</span><input data-vfield="rrc" type="number" step="0.5" value="${veh.rrc}"></label>
        <label class="field"><span>驱动轴数</span><input data-vfield="driven_axles" type="number" step="1" min="0" max="4" value="${veh.driven_axles}"></label>
        <label class="field"><span>总轴数</span><input data-vfield="total_axles" type="number" step="1" min="1" max="4" value="${veh.total_axles}"></label>
        <label class="field"><span>附着系数 μ</span><input data-vfield="mu" type="number" step="0.05" value="${veh.mu}"></label>
        <label class="field"><span>传动效率</span><input data-vfield="efficiency" type="number" step="0.01" value="${veh.efficiency}"></label>
      </div>
      <div class="note mt8">牵引力上限 = μ × 质量 × g × 驱动轴数 ÷ 总轴数：当前 ${fmt(sim?.coupled?.traction_limit_n || 0)} N。6x6 把驱动轴提到 3 根后会同步变化。</div>
    </div>
  </div>

  <div class="grid charts mt14">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>车速–转速</div><span class="card-sub">每条线一个档位</span></div>
      ${sim ? gearSpeedChart(sim) : `<div class="empty">等待模拟数据…</div>`}
      ${sim ? legend(sim.transmission.gears.map((g, i) => [g.name, color(i)])) : ''}
    </div>
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>轮上驱动力</div><span class="card-sub">红线 = 风阻 + 滚阻</span></div>
      ${sim ? forceChart(sim) : `<div class="empty">等待模拟数据…</div>`}
      ${sim ? legend([['各档驱动力', '#f5b642'], ['行驶阻力', '#ff6b6b']]) : ''}
    </div>
  </div>

  <div class="card mt14">
    <div class="card-head"><div class="card-title"><span class="bar"></span>加速度</div><span class="card-sub">理想无打滑</span></div>
    ${sim ? accelChart(sim) : `<div class="empty">等待模拟数据…</div>`}
  </div>`;
}

export function bind(root, state) {
  root.querySelector('[data-sel="engine"]')?.addEventListener('change', (e) => selectEngine(e.target.value));
  root.querySelector('[data-sel="trans"]')?.addEventListener('change', (e) => selectTrans(e.target.value));
  root.querySelector('[data-action="preset"]')?.addEventListener('click', () => import('../flows.js').then((m) => m.applyRecommended()));

  root.querySelectorAll('[data-vfield]').forEach((input) => {
    input.addEventListener('change', () => {
      updateVehicle({ [input.dataset.vfield]: num(input.value) });
    });
  });

  const range = root.querySelector('#rpmRange');
  if (range) {
    range.addEventListener('input', () => {
      state.audioRpm = num(range.value);
      const label = range.parentElement.querySelector('span');
      if (label) label.textContent = fmt(state.audioRpm);
      if (state.audioOn) setAudioParam({ rpm: state.audioRpm, load: state.audioLoad });
    });
    range.addEventListener('change', () => {
      if (state.audioOn) setAudioParam({ rpm: state.audioRpm, load: state.audioLoad });
    });
  }

  const play = root.querySelector('#btnPlay');
  play?.addEventListener('click', async () => {
    if (state.audioOn) { stopPreview(); return; }
    await previewChannel('engine', { rpm: state.audioRpm, load: state.audioLoad });
    if (state.audioOn) toast('正在按 ' + fmt(state.audioRpm) + ' rpm 试听');
  });
}
