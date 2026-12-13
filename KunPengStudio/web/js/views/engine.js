import { esc, fmt, clamp, num, toast } from '../ui.js';
import { engineChart, legend } from '../charts.js';
import {
  state, engineSpec, selectEngine, updateEngine, mutateProject,
  undo, redo,
} from '../store.js';
import { applyRecommended } from '../flows.js';
import { peakOf, interp, evCurve, torqueForHp } from '../physics.js';

function round(v, d = 1) { const p = 10 ** d; return Math.round(v * p) / p; }

function pairText(pair) {
  return Array.isArray(pair) ? `(${fmt(pair[0], 0)}, ${fmt(pair[1], 0)})` : '';
}

function parsePair(text) {
  const nums = String(text || '').match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) return null;
  return [Number(nums[0]), Number(nums[1])];
}

export function render(state) {
  const engines = state.model?.engines || [];
  if (!engines.length) return `<div class="empty">源 mod 中没有引擎定义。</div>`;
  const spec = engineSpec();
  const p = peakOf(spec);
  const curve = (spec.torque_curve || []).slice().sort((a, b) => a[0] - b[0]);
  return `
  <div class="page-head">
    <div>
      <div class="page-title">引擎曲线</div>
      <div class="page-sub">拖动橙点改扭矩系数；双击空白新增点；右键删点。商店文本会在导出时按物理重算。</div>
    </div>
    <div class="page-actions">
      <button class="btn ghost sm" data-action="undo" title="Ctrl+Z">撤销</button>
      <button class="btn ghost sm" data-action="redo" title="Ctrl+Shift+Z">重做</button>
      <button class="btn ghost" data-action="reset-engine">恢复原厂</button>
      <button class="btn primary" data-action="preset">推荐调校</button>
    </div>
  </div>

  <div class="grid side">
    <div class="card">
      <div class="card-head">
        <div class="card-title"><span class="bar"></span>${esc(spec.name || spec.key)}</div>
        <div class="row" style="gap:6px">
          <span class="badge ${spec.type === 'electric' ? 'cyan' : ''}">${esc(spec.type)}</span>
          <span class="badge">${esc(spec.key)}</span>
        </div>
      </div>
      <div class="stat-grid">
        <div class="stat"><div class="stat-label">峰值马力</div><div class="stat-value amber">${fmt(p.hp)}<small>hp</small></div><div class="stat-hint">@ ${fmt(p.rpm)} rpm</div></div>
        <div class="stat"><div class="stat-label">峰值扭矩</div><div class="stat-value cyan">${fmt(p.torque)}<small>Nm</small></div><div class="stat-hint">平台至 ${fmt(p.flat)} rpm</div></div>
        <div class="stat"><div class="stat-label">断油转速</div><div class="stat-value">${fmt(spec.rpm_limit)}<small>rpm</small></div><div class="stat-hint">怠速 ${fmt(spec.rpm_idle)}</div></div>
        <div class="stat"><div class="stat-label">曲线点</div><div class="stat-value">${curve.length}</div><div class="stat-hint">${curve.length ? `${fmt(curve[0][0])}–${fmt(curve[curve.length - 1][0])} rpm` : '—'}</div></div>
      </div>
      <div class="chart-wrap mt14" id="engineChart">
        ${engineChart(spec, state.audioRpm)}
        <div class="chart-legend">
          <span><i style="background:#f5b642"></i>扭矩 Nm</span>
          <span><i style="background:#43d9ff"></i>功率 hp</span>
          <span><i style="background:#ff8f8f;opacity:.7"></i>断油</span>
          <span class="dim">拖动圆点修改系数（0–1.2）</span>
        </div>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>按目标马力生成</div></div>
      <div class="form-row">
        <label class="field"><span>目标峰值马力 hp</span><input id="genHp" type="number" value="${fmt(spec.peak_hp || 4000, 0).replace(/,/g, '')}" step="100"></label>
        <label class="field"><span>扭矩平台到 rpm</span><input id="genBase" type="number" value="${fmt(spec.flat_torque_rpm || 4000, 0).replace(/,/g, '')}" step="100"></label>
        <label class="field"><span>断油转速 rpm</span><input id="genLimit" type="number" value="${fmt(spec.rpm_limit, 0).replace(/,/g, '')}" step="100"></label>
      </div>
      <button class="btn primary mt8" id="btnGenEv" style="width:100%">生成 EV 曲线（恒扭矩 + 恒功率）</button>

      <div class="card-head mt20"><div class="card-title"><span class="bar"></span>引擎参数</div></div>
      <div class="form-row">
        <label class="field"><span>torque 峰值 Nm</span><input data-field="torque" type="number" value="${spec.torque}" step="1"></label>
        <label class="field"><span>rpm_idle 怠速</span><input data-field="rpm_idle" type="number" value="${spec.rpm_idle}" step="50"></label>
        <label class="field"><span>rpm_limit 断油</span><input data-field="rpm_limit" type="number" value="${spec.rpm_limit}" step="100"></label>
        <label class="field"><span>rpm_limit_neutral</span><input data-field="rpm_limit_neutral" type="number" value="${spec.rpm_limit_neutral || spec.rpm_limit}" step="100"></label>
      </div>
      <div class="form-row mt8">
        <label class="field"><span>rpm_range_low_gear</span><input data-field="rpm_range_low_gear" type="text" value="${pairText(spec.rpm_range_low_gear)}"></label>
        <label class="field"><span>rpm_range_high_gear</span><input data-field="rpm_range_high_gear" type="text" value="${pairText(spec.rpm_range_high_gear)}"></label>
        <label class="field"><span>rpm_range_power</span><input data-field="rpm_range_power" type="text" value="${pairText(spec.rpm_range_power)}"></label>
      </div>
      <label class="field mt8"><span>商店显示名称（留空 = 不改）</span><input data-field="name" type="text" value="${esc(spec.name || '')}"></label>
      <div class="note mt8">提示：扭矩系数必须在 0–1.2；曲线定义域外会被钳制到端点值。断油转速建议不超过 10000 rpm。</div>
      <div class="warn mt8">原 mod 的电动引擎把“电机空间”和“HUD 写法”按主减速比做了换算；推荐调校会同时处理两种写法，手动改扭矩时注意配对变速箱。</div>
    </div>
  </div>

  <div class="card mt14">
    <div class="card-head"><div class="card-title"><span class="bar"></span>引擎变体</div>
      <span class="card-sub">同名变体在全部卡车上一起修改</span></div>
    <div class="list">
      ${engines.map((e) => `
        <div class="list-item ${e.key === state.engineKey ? 'active' : ''}" data-engine="${esc(e.key)}">
          <div class="li-main">
            <div class="li-title">${esc(e.name || e.key)}</div>
            <div class="li-sub">${esc(e.key)} · ${esc(e.type)} · ${e.instance_count} 台车 ${e.paired_transmission ? '· ' + esc(e.paired_transmission) : ''}</div>
          </div>
          <div class="li-val">${fmt(e.peak_hp)} hp</div>
        </div>`).join('')}
    </div>
  </div>`;
}

export function bind(root, state) {
  const spec = engineSpec();
  const key = state.engineKey;

  root.querySelectorAll('[data-engine]').forEach((el) => {
    el.addEventListener('click', () => selectEngine(el.dataset.engine));
  });

  root.querySelector('[data-action="undo"]')?.addEventListener('click', undo);
  root.querySelector('[data-action="redo"]')?.addEventListener('click', redo);
  root.querySelector('[data-action="preset"]')?.addEventListener('click', () => applyRecommended());
  root.querySelector('[data-action="reset-engine"]')?.addEventListener('click', () => {
    mutateProject((p) => { delete p.engines[key]; });
    toast('已恢复原厂引擎参数');
  });

  root.querySelector('#btnGenEv')?.addEventListener('click', () => {
    const hp = num(root.querySelector('#genHp').value, 4000);
    const base = num(root.querySelector('#genBase').value, 4000);
    const limit = Math.max(base + 500, num(root.querySelector('#genLimit').value, 9000));
    const torque = Math.round(torqueForHp(hp, base));
    const curve = evCurve(base, limit);
    updateEngine(key, {
      torque,
      torque_curve: curve,
      rpm_idle: 0,
      rpm_limit: limit,
      rpm_limit_neutral: Math.round(limit * 0.95),
      rpm_range_low_gear: [base, Math.round(limit * 0.955)],
      rpm_range_high_gear: [base, Math.round(limit * 0.955)],
      rpm_range_power: [base, Math.round(limit * 0.955)],
    });
    toast(`已生成 ${fmt(hp)} hp / ${fmt(limit)} rpm 曲线`);
  });

  root.querySelectorAll('[data-field]').forEach((input) => {
    input.addEventListener('change', () => {
      const field = input.dataset.field;
      if (field === 'name') { updateEngine(key, { name: input.value }); return; }
      if (field.startsWith('rpm_range')) {
        const pair = parsePair(input.value);
        if (pair) updateEngine(key, { [field]: pair });
        return;
      }
      updateEngine(key, { [field]: num(input.value, 0) });
    });
  });

  // ---------------------------------------------------------- curve editing
  const wrap = root.querySelector('#engineChart');
  const svg = wrap?.querySelector('svg');
  if (!svg) return;
  const W = 720, H = 320, PAD = { l: 52, r: 52, t: 18, b: 34 };
  const plotH = H - PAD.t - PAD.b;
  const limit = Math.max(1, num(spec.rpm_limit, 1));
  const curve = (spec.torque_curve || []).slice().sort((a, b) => a[0] - b[0]);
  const maxT = Math.max(1, ...curve.map(([, f]) => num(spec.torque) * f));
  // the view is re-rendered on every edit, so always resolve the live <svg>
  const liveSvg = () => document.querySelector('#engineChart svg') || svg;
  const toFactor = (clientY) => {
    const rect = liveSvg().getBoundingClientRect();
    const y = ((clientY - rect.top) / rect.height) * H;
    const frac = (H - PAD.b - y) / plotH;
    return clamp(frac * (maxT * 1.12) / Math.max(1, num(spec.torque)), 0, 1.2);
  };
  const toRpm = (clientX) => {
    const rect = liveSvg().getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    return clamp(((x - PAD.l) / (W - PAD.l - PAD.r)) * limit, 0, limit);
  };

  let drag = null;
  wrap.addEventListener('pointerdown', (e) => {
    const pt = e.target.closest('.curve-pt');
    if (!pt) return;
    e.preventDefault();
    drag = { i: Number(pt.dataset.i), first: true };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, { once: true });
  });

  function onMove(e) {
    if (!drag) return;
    const next = curve.map((p) => p.slice());
    next[drag.i][1] = Number(toFactor(e.clientY).toFixed(4));
    updateEngine(key, { torque_curve: next }, { history: drag.first });
    drag.first = false;
  }
  function onUp() {
    drag = null;
    window.removeEventListener('pointermove', onMove);
  }

  wrap.addEventListener('dblclick', (e) => {
    if (e.target.closest('.curve-pt')) return;
    const rpm = Math.round(toRpm(e.clientX));
    if (rpm <= 0 || rpm >= limit) return;
    const factor = Number(interp(curve, rpm).toFixed(4));
    const next = curve.concat([[rpm, factor]]).sort((a, b) => a[0] - b[0]);
    updateEngine(key, { torque_curve: next });
  });

  wrap.addEventListener('contextmenu', (e) => {
    const pt = e.target.closest('.curve-pt');
    if (!pt) return;
    e.preventDefault();
    if (curve.length <= 2) { toast('至少保留两个点', 'bad'); return; }
    const i = Number(pt.dataset.i);
    const next = curve.filter((_, idx) => idx !== i);
    updateEngine(key, { torque_curve: next });
  });
}
