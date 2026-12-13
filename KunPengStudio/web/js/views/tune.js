import { esc, fmt, num, toast, openModal, closeModal } from '../ui.js';
import {
  state, engineSpec, transSpec, effectiveTransKey, vehicle, selectEngine, selectTrans,
  updateEngine, updateTrans, updateVehicle, stopPreview, setAudioParam,
  mutateProject, emit,
} from '../store.js';
import { previewChannel } from '../flows.js';
import { peakOf, interp, evCurve, torqueForHp } from '../physics.js';
import { engineChart, gearSpeedChart, forceChart, accelChart } from '../charts.js';

function speedAt(rpm, ratio, diff, circ) {
  const total = Math.abs(ratio) * Math.abs(diff);
  return total ? (rpm / total) * circ * 60 / 1000 : 0;
}

function reverseTop() {
  const t = transSpec(effectiveTransKey());
  const e = engineSpec();
  const veh = vehicle();
  const rev = t?.ratios_reverse || [];
  if (!rev.length) return 0;
  return Math.max(...rev.map((r) => speedAt(e?.rpm_limit || 1, r, t?.differential_ratio || 1, veh.wheel_circumference)));
}

function parsePair(text) {
  const nums = String(text || '').match(/-?\d+(?:\.\d+)?/g);
  if (!nums || nums.length < 2) return null;
  return [Number(nums[0]), Number(nums[1])];
}

function parseExtra(text) {
  const out = {};
  for (const line of String(text || '').split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9_\[\]]+)\s*:\s*(.+?)\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

function pairText(pair) {
  return Array.isArray(pair) ? `(${fmt(pair[0], 0)}, ${fmt(pair[1], 0)})` : '';
}

function ladder({ topKmh, gears, step, crawl, diff, circ, limit }) {
  const topRatio = limit * circ * 60 / (1000 * Math.max(1, topKmh) * Math.max(0.01, diff));
  const driving = [];
  for (let i = 0; i < gears; i++) driving.push(topRatio * Math.pow(step, gears - 1 - i));
  const ratios = crawl > 0 ? [driving[0] * crawl, ...driving] : driving;
  const names = [];
  if (crawl > 0) names.push('C');
  for (let i = 0; i < gears; i++) names.push(i === gears - 1 ? 'OD' : `D${i + 1}`);
  return { ratios: ratios.map((r) => Math.round(r * 1000) / 1000), names };
}

export function render(state) {
  const m = state.model;
  if (!m) return `<div class="empty">尚未打开源 mod。</div>`;
  const delE = new Set(state.project?.deleted?.engines || []);
  const delT = new Set(state.project?.deleted?.transmissions || []);
  const availableEngines = m.engines.filter((e) => !delE.has(e.key));
  const availableTrans = m.transmissions.filter((t) => !delT.has(t.key));
  const deletedCount = delE.size + delT.size;
  const spec = engineSpec();
  const tkey = effectiveTransKey();
  const trans = transSpec(tkey);
  const veh = vehicle();
  const p = peakOf(spec);
  const perf = state.sim?.coupled?.performance;
  const revTop = reverseTop();
  const gears = trans?.ratios_forward || [];
  const names = trans?.names || [];
  const rev = trans?.ratios_reverse || [];
  const engLimit = spec?.rpm_limit || 9000;
  const diff = trans?.differential_ratio || 1;
  const rpm = state.audioRpm;
  const gearRows = gears.map((r, i) => ({
    name: names[i] || `G${i + 1}`, ratio: r, total: r * diff,
    speed: speedAt(rpm, r, diff, veh.wheel_circumference),
  }));
  const revRows = rev.map((r, i) => ({
    ratio: r, speed: speedAt(engLimit, r, diff, veh.wheel_circumference),
  }));
  const extraE = Object.entries(spec?.extra || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  const extraT = Object.entries(trans?.extra || {}).map(([k, v]) => `${k}: ${v}`).join('\n');
  const infoText = (spec?.info || []).join('\n');

  return `
  <div class="wb">
    <div class="wb-toolbar">
      <div class="wb-group">
        <select id="tuneEngine" class="select-xs">
          ${availableEngines.map((e) => {
            const hp = peakOf(engineSpec(e.key)).hp;
            return `<option value="${esc(e.key)}" ${e.key === state.engineKey ? 'selected' : ''}>${esc(e.name || e.key)} · ${fmt(hp)}hp</option>`;
          }).join('')}
        </select>
        <select id="tuneTrans" class="select-xs">
          ${availableTrans.map((t) => `<option value="${esc(t.key)}" ${t.key === tkey ? 'selected' : ''}>${esc(t.name || t.key)}</option>`).join('')}
        </select>
      </div>
      <div class="wb-kpis">
        <span><b>${fmt(p.hp)}</b> hp</span>
        <span><b>${fmt(p.torque)}</b> Nm</span>
        <span><b>${perf ? fmt(perf.top_speed_kmh) : '—'}</b> km/h</span>
        <span><b>${perf?.zero_to_100_s ? fmt(perf.zero_to_100_s, 2) : '—'}</b> s 0-100</span>
        <span class="${revTop > 20 ? 'bad' : ''}"><b>${revTop ? fmt(revTop, 1) : '—'}</b> km/h 倒车</span>
        <span><b>${gears.length}</b> 档 · ${veh.driven_axles}/${veh.total_axles} 驱</span>
      </div>
      <div class="wb-group">
        <button class="tbtn" data-action="undo" title="Ctrl+Z">撤销</button>
        <button class="tbtn" data-action="redo" title="Ctrl+Shift+Z">重做</button>
        <button class="tbtn" data-action="preset">推荐</button>
        ${deletedCount ? `<button class="tbtn" id="btnTrash">已删除 ${deletedCount}</button>` : ''}
        <button class="tbtn" data-goto="sound">声音</button>
        <button class="tbtn" data-goto="chassis">6x6</button>
        <button class="tbtn primary" data-goto="export">导出</button>
      </div>
    </div>

    <div class="wb-grid">
      <section class="pane">
        <div class="pane-head"><span>引擎</span>
          <span class="row" style="gap:6px">
            <span class="dim">${esc(spec?.type || '')} · ${fmt(engLimit)} rpm</span>
            <button class="tbtn xs" id="btnDeleteEngine">删除</button>
          </span>
        </div>
        <div class="pane-body">
          <div class="chart-compact" id="engineChart">${engineChart(spec, rpm, { w: 620, h: 194, xTickCount: 5 })}</div>
          <div class="row-inline">
            <label class="f"><span>目标 hp</span><input id="genHp" type="number" step="100" value="${fmt(p.hp, 0).replace(/,/g, '')}"></label>
            <label class="f"><span>平台 rpm</span><input id="genBase" type="number" step="100" value="${fmt(p.flat || 4000, 0).replace(/,/g, '')}"></label>
            <label class="f"><span>断油 rpm</span><input id="genLimit" type="number" step="100" value="${fmt(engLimit, 0).replace(/,/g, '')}"></label>
            <button class="tbtn accent" id="btnGenEv">生成 EV</button>
          </div>
          <div class="form-grid">
            <label class="f"><span>torque Nm</span><input data-ef="torque" type="number" value="${spec?.torque}"></label>
            <label class="f"><span>rpm_idle</span><input data-ef="rpm_idle" type="number" value="${spec?.rpm_idle}"></label>
            <label class="f"><span>rpm_limit</span><input data-ef="rpm_limit" type="number" value="${spec?.rpm_limit}"></label>
            <label class="f"><span>neutral</span><input data-ef="rpm_limit_neutral" type="number" value="${spec?.rpm_limit_neutral || spec?.rpm_limit}"></label>
            <label class="f"><span>low range</span><input data-ef="rpm_range_low_gear" value="${pairText(spec?.rpm_range_low_gear)}"></label>
            <label class="f"><span>high range</span><input data-ef="rpm_range_high_gear" value="${pairText(spec?.rpm_range_high_gear)}"></label>
            <label class="f"><span>power range</span><input data-ef="rpm_range_power" value="${pairText(spec?.rpm_range_power)}"></label>
            <label class="f"><span>name</span><input data-ef="name" value="${esc(spec?.name || '')}"></label>
          </div>
          <div class="form-grid three">
            <label class="f"><span>type</span><select data-ex="type"><option value="electric" ${spec?.type === 'electric' ? 'selected' : ''}>electric</option><option value="diesel" ${spec?.type === 'diesel' ? 'selected' : ''}>diesel</option></select></label>
            <label class="f"><span>aspiration</span><input data-ex="engine_aspiration" value="${esc(spec?.engine_aspiration || '')}"></label>
            <label class="f"><span>price</span><input data-ex="price" type="number" value="${num(spec?.price)}"></label>
            <label class="f"><span>unlock</span><input data-ex="unlock" type="number" value="${num(spec?.unlock)}"></label>
            <label class="f"><span>icon</span><input data-ex="icon" value="${esc(spec?.icon || '')}"></label>
            <label class="f"><span>part_type</span><input data-ex="part_type" value="${esc(spec?.part_type || '')}"></label>
            <label class="f"><span>volume</span><input data-ex="volume" type="number" step="0.1" value="${num(spec?.volume)}"></label>
            <label class="f"><span>resistance_torque</span><input data-ex="resistance_torque" type="number" step="0.01" value="${num(spec?.resistance_torque)}"></label>
            <label class="f"><span>consumption_coef</span><input data-ex="consumption_coef" type="number" step="0.01" value="${num(spec?.consumption_coef)}"></label>
            <label class="f"><span>adblue</span><input data-ex="adblue_consumption" type="number" step="0.1" value="${num(spec?.adblue_consumption)}"></label>
            <label class="f"><span>engine_brake</span><input data-ex="engine_brake" type="number" step="0.1" value="${num(spec?.engine_brake)}"></label>
            <label class="f"><span>brake_positions</span><input data-ex="engine_brake_positions" type="number" value="${num(spec?.engine_brake_positions)}"></label>
            <label class="f"><span>brake_downshift</span><input data-ex="engine_brake_downshift" type="number" value="${num(spec?.engine_brake_downshift)}"></label>
            <label class="f check"><input type="checkbox" data-ex="auto_info" ${spec?.auto_info !== false ? 'checked' : ''}> 自动重算 info</label>
          </div>
          <div class="form-grid two">
            <label class="f"><span>info[]</span><textarea data-ex="info" rows="2">${esc(infoText)}</textarea></label>
            <label class="f"><span>其它属性</span><textarea data-ex="extra" rows="2">${esc(extraE)}</textarea></label>
          </div>
        </div>
      </section>

      <section class="pane">
        <div class="pane-head"><span>变速箱</span>
          <span class="row" style="gap:6px">
            <span class="dim">diff ${fmt(diff, 2)} · ${gears.length} 档</span>
            <button class="tbtn xs" id="btnDeleteTrans">删除</button>
          </span>
        </div>
        <div class="pane-body">
          <div class="form-grid">
            <label class="f"><span>主减速比</span><input data-tf="differential_ratio" type="number" step="0.01" value="${diff}"></label>
            <label class="f"><span>crawls</span><input data-tf="crawls" type="number" step="1" min="0" max="2" value="${trans?.crawls || 0}"></label>
            <label class="f"><span>price</span><input data-tx="price" type="number" value="${num(trans?.price)}"></label>
            <label class="f"><span>unlock</span><input data-tx="unlock" type="number" value="${num(trans?.unlock)}"></label>
            <label class="f"><span>stall_ratio</span><input data-tx="stall_torque_ratio" type="number" step="0.1" value="${num(trans?.stall_torque_ratio)}"></label>
            <label class="f"><span>retarder</span><input data-tx="retarder" type="number" value="${num(trans?.retarder)}"></label>
          </div>
          <div class="subline"><span>前进档</span><span><button class="tbtn xs" id="btnAddGear">+档</button><button class="tbtn xs" id="btnSortGear">排序</button></span></div>
          <div class="table-wrap compact-table">
            <table class="tbl dense">
              <thead><tr><th>#</th><th>档名</th><th class="num">速比</th><th class="num">总减速</th><th></th></tr></thead>
              <tbody>
                ${gears.map((r, i) => `<tr>
                  <td class="dim mono">${i + 1}</td>
                  <td><input data-gname="${i}" value="${esc(names[i] || '')}"></td>
                  <td class="num"><input data-gratio="${i}" type="number" step="0.001" value="${r}"></td>
                  <td class="num mono dim">${fmt(r * diff, 2)}</td>
                  <td><button class="tbtn xs" data-delgear="${i}">×</button></td>
                </tr>`).join('')}
              </tbody>
            </table>
          </div>
          <div class="row-inline">
            <label class="f"><span>目标极速</span><input id="ladTop" type="number" value="320" step="5"></label>
            <label class="f"><span>档数</span><input id="ladGears" type="number" value="3" min="1" max="10"></label>
            <label class="f"><span>级比</span><input id="ladStep" type="number" value="1.45" step="0.01"></label>
            <label class="f"><span>爬行</span><input id="ladCrawl" type="number" value="1.9" step="0.05"></label>
            <button class="tbtn" id="btnLadder">生成</button>
          </div>
          <div class="subline"><span>倒挡 <span class="badge ${revTop > 20 ? 'red' : ''}">${revTop ? fmt(revTop, 1) : '—'} km/h</span></span></div>
          <div class="row-inline">
            <label class="f"><span>目标 km/h</span><input id="revTarget" type="number" step="1" min="3" max="40" value="${revTop ? Math.round(revTop * 10) / 10 : 12}"></label>
            <label class="f"><span>数量</span><input id="revGears" type="number" step="1" min="1" max="3" value="${rev.length || 1}"></label>
            <label class="f"><span>级比</span><input id="revStep" type="number" step="0.05" value="1.5"></label>
            <button class="tbtn" id="btnRev">生成倒挡</button>
          </div>
          <div class="table-wrap reverse-table">
            <table class="tbl dense">
              <thead><tr><th>#</th><th class="num">速比</th><th class="num">断油 km/h</th><th></th></tr></thead>
              <tbody>
                ${revRows.length ? revRows.map((r, i) => `<tr>
                  <td class="mono dim">R${i + 1}</td>
                  <td class="num"><input data-rratio="${i}" type="number" step="0.01" value="${r.ratio}"></td>
                  <td class="num ${r.speed > 20 ? 'red' : ''}">${fmt(r.speed, 1)}</td>
                  <td><button class="tbtn xs" data-delrev="${i}">×</button></td>
                </tr>`).join('') : `<tr><td colspan="4" class="dim">无倒挡</td></tr>`}
              </tbody>
            </table>
          </div>
          <div class="form-grid three">
            <label class="f"><span>name</span><input data-tx="name" value="${esc(trans?.name || '')}"></label>
            <label class="f"><span>icon</span><input data-tx="icon" value="${esc(trans?.icon || '')}"></label>
            <label class="f"><span>part_type</span><input data-tx="part_type" value="${esc(trans?.part_type || '')}"></label>
            <label class="f"><span>其它属性</span><textarea data-tx="extra" rows="2">${esc(extraT)}</textarea></label>
          </div>
        </div>
      </section>

      <section class="pane">
        <div class="pane-head"><span>联动模拟</span><span class="dim">极速 ${perf ? fmt(perf.top_speed_kmh) : '—'} · 0-100 ${perf?.zero_to_100_s ? fmt(perf.zero_to_100_s, 2) + 's' : '—'} · 牵引 ${perf ? fmt(state.sim.coupled.traction_limit_n / 1000, 0) + 'kN' : '—'}</span></div>
        <div class="pane-body">
          <div class="sim-stack">
            <div>${state.sim?.ok ? gearSpeedChart(state.sim, null, { w: 460, h: 142, xTickCount: 4, yTickCount: 3 }) : '<div class="empty">等待模拟…</div>'}</div>
            <div>${state.sim?.ok ? forceChart(state.sim, { w: 460, h: 142, xTickCount: 4, yTickCount: 3 }) : '<div class="empty">等待模拟…</div>'}</div>
            <div>${state.sim?.ok ? accelChart(state.sim, { w: 460, h: 122, xTickCount: 4, yTickCount: 3 }) : '<div class="empty">等待模拟…</div>'}</div>
          </div>
          <div class="rpm-line">
            <span class="mono">${fmt(rpm)} rpm</span>
            <input id="rpmRange" type="range" min="0" max="${engLimit}" step="25" value="${rpm}">
            <button class="tbtn" id="btnPlay">${state.audioOn ? '停止' : '试听'}</button>
          </div>
          <div class="rpm-chips">
            ${gearRows.map((g) => `<span class="chip"><b>${esc(g.name)}</b> ${fmt(g.speed, 1)}</span>`).join('')}
          </div>
          <div class="form-grid">
            <label class="f"><span>轮周长</span><input data-vf="wheel_circumference" type="number" step="0.01" value="${veh.wheel_circumference}"></label>
            <label class="f"><span>质量 kg</span><input data-vf="mass" type="number" step="500" value="${veh.mass}"></label>
            <label class="f"><span>空气阻力</span><input data-vf="air_resistance" type="number" step="0.1" value="${veh.air_resistance}"></label>
            <label class="f"><span>滚阻</span><input data-vf="rrc" type="number" step="0.5" value="${veh.rrc}"></label>
            <label class="f"><span>驱动轴</span><input data-vf="driven_axles" type="number" min="0" max="4" value="${veh.driven_axles}"></label>
            <label class="f"><span>总轴数</span><input data-vf="total_axles" type="number" min="1" max="4" value="${veh.total_axles}"></label>
            <label class="f"><span>附着 μ</span><input data-vf="mu" type="number" step="0.05" value="${veh.mu}"></label>
            <label class="f"><span>效率</span><input data-vf="efficiency" type="number" step="0.01" value="${veh.efficiency}"></label>
          </div>
        </div>
      </section>
    </div>
  </div>`;
}

export function bind(root, state) {
  const ekey = state.engineKey;
  const tkey = effectiveTransKey();

  root.querySelector('#tuneEngine')?.addEventListener('change', (e) => selectEngine(e.target.value));
  root.querySelector('#tuneTrans')?.addEventListener('change', (e) => selectTrans(e.target.value));

  root.querySelector('#btnDeleteEngine')?.addEventListener('click', () => {
    const key = state.engineKey;
    const item = state.model.engines.find((e) => e.key === key);
    const remaining = state.model.engines.filter(
      (e) => !(state.project.deleted?.engines || []).includes(e.key));
    if (remaining.length <= 1) { toast('至少保留一个引擎', 'bad'); return; }
    if (!confirm(`从导出中删除引擎 ${key}？\n该变体在 ${item?.instance_count || 0} 台卡车上不再出现。`)) return;
    mutateProject((p) => {
      delete p.engines[key];
      p.deleted.engines = p.deleted.engines || [];
      if (!p.deleted.engines.includes(key)) p.deleted.engines.push(key);
    });
    const del = new Set(state.project.deleted.engines);
    const next = state.model.engines.find((e) => !del.has(e.key));
    if (next) selectEngine(next.key); else emit();
    toast('已删除引擎 ' + key);
  });

  root.querySelector('#btnDeleteTrans')?.addEventListener('click', () => {
    const key = effectiveTransKey();
    const remaining = state.model.transmissions.filter(
      (t) => !(state.project.deleted?.transmissions || []).includes(t.key));
    if (remaining.length <= 1) { toast('至少保留一个变速箱', 'bad'); return; }
    const deps = state.model.engines.filter(
      (e) => e.paired_transmission === key
        && !(state.project.deleted?.engines || []).includes(e.key));
    if (state.model.engines.length - deps.length <= 0) {
      toast('删除后没有引擎可用，已取消', 'bad');
      return;
    }
    let msg = `从导出中删除变速箱 ${key}？`;
    if (deps.length) {
      msg += `\n\n有 ${deps.length} 个引擎默认使用它：${deps.map((e) => e.key).join(', ')}。`
        + '\n这些引擎也会一起从导出中删除。';
    }
    if (!confirm(msg)) return;
    mutateProject((p) => {
      delete p.transmissions[key];
      p.deleted.transmissions = p.deleted.transmissions || [];
      if (!p.deleted.transmissions.includes(key)) p.deleted.transmissions.push(key);
      for (const e of deps) {
        delete p.engines[e.key];
        p.deleted.engines = p.deleted.engines || [];
        if (!p.deleted.engines.includes(e.key)) p.deleted.engines.push(e.key);
      }
    });
    const delE = new Set(state.project.deleted.engines);
    const delT = new Set(state.project.deleted.transmissions);
    const nextE = state.model.engines.find((e) => !delE.has(e.key));
    if (nextE) selectEngine(nextE.key);
    const nextT = state.model.transmissions.find((t) => !delT.has(t.key));
    if (nextT && (!state.transKey || delT.has(state.transKey))) selectTrans(nextT.key);
    if (!nextE) emit();
    toast('已删除变速箱 ' + key);
  });

  root.querySelector('#btnTrash')?.addEventListener('click', () => {
    const de = state.project.deleted?.engines || [];
    const dt = state.project.deleted?.transmissions || [];
    const rows = [
      ...de.map((k) => `<div class="project-row"><div class="grow"><div class="name">引擎 · ${esc(k)}</div><div class="meta">从导出中移除</div></div><button class="btn sm" data-restore="engines:${esc(k)}">恢复</button></div>`),
      ...dt.map((k) => `<div class="project-row"><div class="grow"><div class="name">变速箱 · ${esc(k)}</div><div class="meta">从导出中移除</div></div><button class="btn sm" data-restore="transmissions:${esc(k)}">恢复</button></div>`),
    ];
    openModal(`
      <div class="modal-head"><div class="modal-title">已删除的配件</div>
        <button class="modal-close" data-modal-close>×</button></div>
      <div class="note">恢复后原厂定义重新出现；之前的调校不会保留。</div>
      <div class="mt8">${rows.join('') || '<div class="empty">没有删除项</div>'}</div>
    `, (modal) => {
      modal.querySelectorAll('[data-restore]').forEach((btn) => btn.addEventListener('click', () => {
        const [kind, key] = btn.dataset.restore.split(':');
        mutateProject((p) => {
          p.deleted[kind] = (p.deleted[kind] || []).filter((x) => x !== key);
        });
        closeModal();
        toast('已恢复 ' + key);
      }));
    });
  });

  root.querySelector('#btnGenEv')?.addEventListener('click', () => {
    const hp = num(root.querySelector('#genHp').value, 4000);
    const base = num(root.querySelector('#genBase').value, 4000);
    const limit = Math.max(base + 500, num(root.querySelector('#genLimit').value, 9000));
    updateEngine(ekey, {
      torque: Math.round(torqueForHp(hp, base)),
      torque_curve: evCurve(base, limit),
      rpm_idle: 0, rpm_limit: limit, rpm_limit_neutral: Math.round(limit * 0.95),
      rpm_range_low_gear: [base, Math.round(limit * 0.955)],
      rpm_range_high_gear: [base, Math.round(limit * 0.955)],
      rpm_range_power: [base, Math.round(limit * 0.955)],
    });
    toast(`已生成 ${fmt(hp)} hp / ${fmt(limit)} rpm 曲线`);
  });

  root.querySelectorAll('[data-ef]').forEach((input) => input.addEventListener('change', () => {
    const f = input.dataset.ef;
    if (f.startsWith('rpm_range')) { const p = parsePair(input.value); if (p) updateEngine(ekey, { [f]: p }); return; }
    if (f === 'name') { updateEngine(ekey, { name: input.value }); return; }
    updateEngine(ekey, { [f]: num(input.value) });
  }));

  root.querySelectorAll('[data-ex]').forEach((input) => input.addEventListener('change', () => {
    const f = input.dataset.ex;
    if (f === 'auto_info') { updateEngine(ekey, { auto_info: input.checked }); return; }
    if (f === 'info') { updateEngine(ekey, { info: input.value.split('\n').map((s) => s.trim()).filter(Boolean) }); return; }
    if (f === 'extra') { updateEngine(ekey, { extra: parseExtra(input.value) }); return; }
    if (['type', 'engine_aspiration', 'icon', 'part_type'].includes(f)) { updateEngine(ekey, { [f]: input.value }); return; }
    updateEngine(ekey, { [f]: num(input.value) });
  }));

  root.querySelectorAll('[data-tf]').forEach((input) => input.addEventListener('change', () => {
    const f = input.dataset.tf;
    if (f === 'crawls') updateTrans(tkey, { crawls: Math.max(0, Math.round(num(input.value))) });
    else updateTrans(tkey, { [f]: num(input.value) });
  }));

  root.querySelectorAll('[data-gname]').forEach((input) => input.addEventListener('change', () => {
    const spec = transSpec(tkey);
    const names = (spec.names || []).slice();
    names[Number(input.dataset.gname)] = input.value;
    updateTrans(tkey, { names });
  }));
  root.querySelectorAll('[data-gratio]').forEach((input) => input.addEventListener('change', () => {
    const spec = transSpec(tkey);
    const ratios = (spec.ratios_forward || []).slice();
    ratios[Number(input.dataset.gratio)] = num(input.value);
    updateTrans(tkey, { ratios_forward: ratios });
  }));
  root.querySelectorAll('[data-delgear]').forEach((btn) => btn.addEventListener('click', () => {
    const spec = transSpec(tkey);
    const i = Number(btn.dataset.delgear);
    updateTrans(tkey, {
      ratios_forward: (spec.ratios_forward || []).filter((_, idx) => idx !== i),
      names: (spec.names || []).filter((_, idx) => idx !== i),
    });
  }));
  root.querySelector('#btnAddGear')?.addEventListener('click', () => {
    const spec = transSpec(tkey);
    const ratios = (spec.ratios_forward || []).slice();
    const names = (spec.names || []).slice();
    ratios.push(Math.round((ratios[ratios.length - 1] || 1) * 0.78 * 1000) / 1000);
    names.push(`G${ratios.length}`);
    updateTrans(tkey, { ratios_forward: ratios, names });
  });
  root.querySelector('#btnSortGear')?.addEventListener('click', () => {
    const spec = transSpec(tkey);
    const pairs = (spec.ratios_forward || []).map((r, i) => [r, (spec.names || [])[i] || `G${i + 1}`]);
    pairs.sort((a, b) => b[0] - a[0]);
    updateTrans(tkey, { ratios_forward: pairs.map((p) => p[0]), names: pairs.map((p) => p[1]) });
  });
  root.querySelector('#btnLadder')?.addEventListener('click', () => {
    const spec = transSpec(tkey);
    const eng = engineSpec();
    const veh = vehicle();
    const out = ladder({
      topKmh: num(root.querySelector('#ladTop').value, 320),
      gears: Math.max(1, Math.round(num(root.querySelector('#ladGears').value, 3))),
      step: Math.max(1.01, num(root.querySelector('#ladStep').value, 1.45)),
      crawl: Math.max(0, num(root.querySelector('#ladCrawl').value, 1.9)),
      diff: num(spec.differential_ratio, 1),
      circ: veh.wheel_circumference,
      limit: num(eng?.rpm_limit, 9000),
    });
    updateTrans(tkey, { ratios_forward: out.ratios, names: out.names, crawls: out.names[0] === 'C' ? 1 : 0 });
    toast('档位阶梯已生成');
  });

  root.querySelector('#btnRev')?.addEventListener('click', () => {
    const spec = transSpec(tkey);
    const eng = engineSpec();
    const veh = vehicle();
    const target = Math.max(1, num(root.querySelector('#revTarget').value, 12));
    const count = Math.max(1, Math.min(3, Math.round(num(root.querySelector('#revGears').value, 1))));
    const step = Math.max(1.01, num(root.querySelector('#revStep').value, 1.5));
    const diff = num(spec.differential_ratio, 1);
    const base = num(eng?.rpm_limit, 9000) * veh.wheel_circumference * 60 / (1000 * target * diff);
    const ratios = Array.from({ length: count }, (_, i) => -Math.round(base * Math.pow(step, count - 1 - i) * 1000) / 1000);
    updateTrans(tkey, { ratios_reverse: ratios });
    toast(`已生成 ${count} 个倒挡，目标 ${fmt(target, 1)} km/h`);
  });
  root.querySelectorAll('[data-rratio]').forEach((input) => input.addEventListener('change', () => {
    const spec = transSpec(tkey);
    const ratios = (spec.ratios_reverse || []).slice();
    ratios[Number(input.dataset.rratio)] = -Math.abs(num(input.value, 1));
    updateTrans(tkey, { ratios_reverse: ratios });
  }));
  root.querySelectorAll('[data-delrev]').forEach((btn) => btn.addEventListener('click', () => {
    const spec = transSpec(tkey);
    updateTrans(tkey, { ratios_reverse: (spec.ratios_reverse || []).filter((_, i) => i !== Number(btn.dataset.delrev)) });
  }));
  root.querySelectorAll('[data-tx]').forEach((input) => input.addEventListener('change', () => {
    const f = input.dataset.tx;
    if (f === 'extra') { updateTrans(tkey, { extra: parseExtra(input.value) }); return; }
    if (f === 'icon' || f === 'part_type' || f === 'name') { updateTrans(tkey, { [f]: input.value }); return; }
    updateTrans(tkey, { [f]: num(input.value) });
  }));

  root.querySelectorAll('[data-vf]').forEach((input) => input.addEventListener('change', () => {
    updateVehicle({ [input.dataset.vf]: num(input.value) });
  }));

  const rpmRange = root.querySelector('#rpmRange');
  rpmRange?.addEventListener('input', () => {
    state.audioRpm = num(rpmRange.value);
    const label = rpmRange.parentElement.querySelector('span');
    if (label) label.textContent = fmt(state.audioRpm) + ' rpm';
    if (state.audioOn) setAudioParam({ rpm: state.audioRpm, load: state.audioLoad });
  });
  root.querySelector('#btnPlay')?.addEventListener('click', async () => {
    if (state.audioOn) { stopPreview(); return; }
    await previewChannel('engine', { rpm: state.audioRpm, load: state.audioLoad });
    if (state.audioOn) toast('正在按 ' + fmt(state.audioRpm) + ' rpm 试听');
  });

  // curve drag
  const wrap = root.querySelector('#engineChart');
  const svg = wrap?.querySelector('svg');
  if (!svg) return;
  const W = 620, H = 194, PAD = { l: 46, r: 46, t: 16, b: 30 };
  const plotH = H - PAD.t - PAD.b;
  const spec = engineSpec();
  const limit = Math.max(1, num(spec.rpm_limit, 1));
  const curve = (spec.torque_curve || []).slice().sort((a, b) => a[0] - b[0]);
  const maxT = Math.max(1, ...curve.map(([, f]) => num(spec.torque) * f));
  const liveSvg = () => document.querySelector('#engineChart svg') || svg;
  const toFactor = (clientY) => {
    const rect = liveSvg().getBoundingClientRect();
    const y = ((clientY - rect.top) / rect.height) * H;
    return Math.max(0, Math.min(1.2, ((H - PAD.b - y) / plotH) * (maxT * 1.12) / Math.max(1, num(spec.torque))));
  };
  const toRpm = (clientX) => {
    const rect = liveSvg().getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * W;
    return Math.max(0, Math.min(limit, ((x - PAD.l) / (W - PAD.l - PAD.r)) * limit));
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
    updateEngine(ekey, { torque_curve: next }, { history: drag.first });
    drag.first = false;
  }
  function onUp() { drag = null; window.removeEventListener('pointermove', onMove); }
  wrap.addEventListener('dblclick', (e) => {
    if (e.target.closest('.curve-pt')) return;
    const rpm = Math.round(toRpm(e.clientX));
    if (rpm <= 0 || rpm >= limit) return;
    updateEngine(ekey, { torque_curve: curve.concat([[rpm, Number(interp(curve, rpm).toFixed(4))]]).sort((a, b) => a[0] - b[0]) });
  });
  wrap.addEventListener('contextmenu', (e) => {
    const pt = e.target.closest('.curve-pt');
    if (!pt) return;
    e.preventDefault();
    if (curve.length <= 2) { toast('至少保留两个点', 'bad'); return; }
    updateEngine(ekey, { torque_curve: curve.filter((_, i) => i !== Number(pt.dataset.i)) });
  });
}
