import { esc, fmt, num, toast } from '../ui.js';
import { gearSpeedChart, legend } from '../charts.js';
import { state, transSpec, engineSpec, selectTrans, updateTrans, mutateProject, vehicle } from '../store.js';
import { applyRecommended } from '../flows.js';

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
  const list = state.model?.transmissions || [];
  if (!list.length) return `<div class="empty">源 mod 中没有变速箱定义。</div>`;
  const spec = transSpec();
  const sim = state.sim?.ok ? state.sim : null;
  const gears = spec.ratios_forward || [];
  const names = spec.names || [];
  const veh = vehicle();
  const eng = engineSpec();
  const speeds = sim?.transmission?.gears || [];
  const steps = [];
  for (let i = 1; i < gears.length; i++) steps.push(gears[i - 1] / gears[i]);
  return `
  <div class="page-head">
    <div>
      <div class="page-title">变速箱</div>
      <div class="page-sub">编辑档位速比与主减速比；右侧车速表与联动模拟同步刷新。</div>
    </div>
    <div class="page-actions">
      <button class="btn ghost" data-action="preset">推荐调校</button>
      <button class="btn ghost" data-goto="simulator">查看联动</button>
    </div>
  </div>

  <div class="grid side">
    <div class="card">
      <div class="card-head">
        <div class="card-title"><span class="bar"></span>${esc(spec.name || spec.key)}</div>
        <div class="row" style="gap:6px"><span class="badge">${esc(spec.key)}</span><span class="badge ${spec.crawls ? 'amber' : ''}">${spec.crawls ? '含爬行档' : '无爬行档'}</span></div>
      </div>
      <div class="stat-grid">
        <div class="stat"><div class="stat-label">档位数</div><div class="stat-value">${gears.length}</div><div class="stat-hint">crawls=${spec.crawls || 0}</div></div>
        <div class="stat"><div class="stat-label">主减速比</div><div class="stat-value amber">${fmt(spec.differential_ratio, 3)}</div><div class="stat-hint">配对引擎 ${esc(eng?.key || '—')}</div></div>
        <div class="stat"><div class="stat-label">最高档总减速</div><div class="stat-value">${gears.length ? fmt(gears[gears.length - 1] * spec.differential_ratio, 3) : '—'}</div><div class="stat-hint">最高档 ${fmt(gears[gears.length - 1], 3)}</div></div>
        <div class="stat"><div class="stat-label">级比范围</div><div class="stat-value">${steps.length ? fmt(Math.min(...steps), 2) + '–' + fmt(Math.max(...steps), 2) : '—'}</div><div class="stat-hint">相邻档位比</div></div>
      </div>

      <div class="form-row mt14">
        <label class="field"><span>differential_ratio 主减速比</span><input data-tfield="differential_ratio" type="number" step="0.01" value="${spec.differential_ratio}"></label>
        <label class="field"><span>倒档速比（逗号分隔）</span><input data-tfield="ratios_reverse" type="text" value="${(spec.ratios_reverse || []).join(', ')}"></label>
        <label class="field"><span>crawls（爬行档数量）</span><input data-tfield="crawls" type="number" step="1" min="0" max="2" value="${spec.crawls || 0}"></label>
      </div>

      <div class="card-head mt20"><div class="card-title"><span class="bar"></span>档位表</div>
        <div class="row"><button class="btn ghost sm" id="btnAddGear">添加档位</button><button class="btn ghost sm" id="btnSortGear">按大小排序</button></div>
      </div>
      <div class="table-wrap">
        <table class="tbl">
          <thead><tr><th>#</th><th>档名</th><th class="num">减速比</th><th class="num">总减速比</th><th></th></tr></thead>
          <tbody>
            ${gears.map((r, i) => `
              <tr>
                <td class="dim mono">${i + 1}</td>
                <td><input data-gname="${i}" value="${esc(names[i] || '')}" style="width:70px"></td>
                <td class="num"><input data-gratio="${i}" type="number" step="0.001" value="${r}" style="width:90px;text-align:right"></td>
                <td class="num mono dim">${fmt(r * spec.differential_ratio, 3)}</td>
                <td><button class="btn ghost sm" data-delgear="${i}">×</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      ${!gears.length ? `<div class="empty mt8">还没有档位，点击“添加档位”或用右侧生成器。</div>` : ''}
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>按目标极速生成</div></div>
      <div class="form-row">
        <label class="field"><span>目标极速 km/h</span><input id="ladTop" type="number" value="320" step="5"></label>
        <label class="field"><span>前进档数（不含爬行）</span><input id="ladGears" type="number" value="3" min="1" max="10" step="1"></label>
        <label class="field"><span>级比</span><input id="ladStep" type="number" value="1.45" step="0.01"></label>
        <label class="field"><span>爬行档倍率</span><input id="ladCrawl" type="number" value="1.9" step="0.05"></label>
      </div>
      <button class="btn primary mt8" id="btnLadder" style="width:100%">生成档位阶梯</button>
      <div class="note mt8">最高档速比 = 断油转速 × 轮周长 × 60 ÷ (1000 × 目标车速 × 主减速比)；其余档位按级比等比铺满。</div>

      <div class="card-head mt20"><div class="card-title"><span class="bar"></span>每档车速</div>
        <span class="badge ${sim ? 'green' : ''}">${sim ? '实时' : '等待模拟'}</span></div>
      <div class="table-wrap">
        <table class="tbl">
          <thead><tr><th>档</th><th class="num">速比</th><th class="num">1000 rpm</th><th class="num">断油</th></tr></thead>
          <tbody>
            ${speeds.length ? speeds.map((g) => `
              <tr><td>${esc(g.name)}</td><td class="num">${fmt(g.ratio, 3)}</td>
              <td class="num">${fmt(g.speeds['1000'], 1)}</td><td class="num amber">${fmt(g.speeds.limit, 1)}</td></tr>`).join('')
              : `<tr><td colspan="4" class="dim">—</td></tr>`}
          </tbody>
        </table>
      </div>
      <div class="mt8">${sim ? gearSpeedChart(sim) : ''}</div>
      ${sim ? legend(sim.transmission.gears.map((g, i) => [g.name, ['#f5b642', '#43d9ff', '#57e39a', '#a78bfa', '#ff8f6b', '#f472b6'][i % 6]])) : ''}
      <div class="note mt8">车辆参数：轮周长 ${fmt(veh.wheel_circumference, 2)} m · 质量 ${fmt(veh.mass)} kg · 风阻 ${fmt(veh.air_resistance, 1)}。可在联动模拟页修改。</div>
    </div>
  </div>

  <div class="card mt14">
    <div class="card-head"><div class="card-title"><span class="bar"></span>变速箱变体</div>
      <span class="card-sub">同名变体在全部卡车上一起修改</span></div>
    <div class="list">
      ${list.map((t) => `
        <div class="list-item ${t.key === state.transKey ? 'active' : ''}" data-trans="${esc(t.key)}">
          <div class="li-main">
            <div class="li-title">${esc(t.name || t.key)}</div>
            <div class="li-sub">${esc(t.key)} · ${t.ratios_forward.length} 档 · diff ${fmt(t.differential_ratio, 3)} · ${t.instance_count} 台车</div>
          </div>
          <div class="li-val">${(t.ratios_forward || []).slice(0, 4).map((r) => fmt(r, 2)).join(' / ')}</div>
        </div>`).join('')}
    </div>
  </div>`;
}

export function bind(root, state) {
  const key = state.transKey;
  root.querySelectorAll('[data-trans]').forEach((el) => {
    el.addEventListener('click', () => selectTrans(el.dataset.trans));
  });
  root.querySelector('[data-action="preset"]')?.addEventListener('click', () => applyRecommended());

  root.querySelectorAll('[data-tfield]').forEach((input) => {
    input.addEventListener('change', () => {
      const f = input.dataset.tfield;
      if (f === 'ratios_reverse') {
        const arr = input.value.split(',').map((s) => Number(s.trim())).filter((n) => Number.isFinite(n));
        updateTrans(key, { ratios_reverse: arr });
      } else if (f === 'crawls') {
        updateTrans(key, { crawls: Math.max(0, Math.round(num(input.value))) });
      } else {
        updateTrans(key, { [f]: num(input.value) });
      }
    });
  });

  root.querySelectorAll('[data-gname]').forEach((input) => {
    input.addEventListener('change', () => {
      const spec = transSpec(key);
      const names = (spec.names || []).slice();
      names[Number(input.dataset.gname)] = input.value;
      updateTrans(key, { names });
    });
  });
  root.querySelectorAll('[data-gratio]').forEach((input) => {
    input.addEventListener('change', () => {
      const spec = transSpec(key);
      const ratios = (spec.ratios_forward || []).slice();
      ratios[Number(input.dataset.gratio)] = num(input.value);
      updateTrans(key, { ratios_forward: ratios });
    });
  });
  root.querySelectorAll('[data-delgear]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const spec = transSpec(key);
      const i = Number(btn.dataset.delgear);
      const ratios = (spec.ratios_forward || []).filter((_, idx) => idx !== i);
      const names = (spec.names || []).filter((_, idx) => idx !== i);
      updateTrans(key, { ratios_forward: ratios, names });
    });
  });
  root.querySelector('#btnAddGear')?.addEventListener('click', () => {
    const spec = transSpec(key);
    const ratios = (spec.ratios_forward || []).slice();
    const names = (spec.names || []).slice();
    const last = ratios[ratios.length - 1] || 1;
    ratios.push(Math.round(last * 0.78 * 1000) / 1000);
    names.push(`G${ratios.length}`);
    updateTrans(key, { ratios_forward: ratios, names });
  });
  root.querySelector('#btnSortGear')?.addEventListener('click', () => {
    const spec = transSpec(key);
    const pairs = (spec.ratios_forward || []).map((r, i) => [r, (spec.names || [])[i] || `G${i + 1}`]);
    pairs.sort((a, b) => b[0] - a[0]);
    updateTrans(key, { ratios_forward: pairs.map((p) => p[0]), names: pairs.map((p) => p[1]) });
  });

  root.querySelector('#btnLadder')?.addEventListener('click', () => {
    const spec = transSpec(key);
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
    updateTrans(key, { ratios_forward: out.ratios, names: out.names, crawls: out.names[0] === 'C' ? 1 : 0 });
    toast('档位阶梯已生成');
  });
}
