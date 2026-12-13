import { esc, fmt, toast } from '../ui.js';
import { api } from '../api.js';
import { state, setChassis, mutateProject, emit } from '../store.js';
import { axleDiagram } from '../charts.js';

function catalogOf(truck) {
  return state.catalog?.trucks?.[truck] || null;
}

export function render(state) {
  const trucks = state.model?.trucks || [];
  if (!trucks.length) return `<div class="empty">源 mod 中没有卡车定义。</div>`;
  const items = trucks.map((t) => {
    const cat = catalogOf(t);
    const cfg = state.project?.chassis?.trucks?.[t] || {};
    return { truck: t, cat, cfg, enabled: !!cfg.enabled, mode: cfg.mode || '6x6' };
  });
  const enabled = items.filter((i) => i.enabled);
  const selectable = items.filter((i) => i.cat?.modes?.['6x4']);
  const current = state.chassisTruck || selectable[0]?.truck || items[0]?.truck;
  const cur = items.find((i) => i.truck === current) || items[0];
  const preview = state.chassisPreviewData;
  return `
  <div class="page-head">
    <div>
      <div class="page-title">底盘 / 6x6</div>
      <div class="page-sub">克隆各车原厂三轴底盘，生成“6x6 全驱”新配件；保留原模型与外观，只改驱动轴。</div>
    </div>
    <div class="page-actions">
      <button class="btn ghost sm" data-action="chassis-all">全部 6x6</button>
      <button class="btn ghost sm" data-action="chassis-none">全部清除</button>
      <button class="btn ghost" data-goto="export">导出</button>
    </div>
  </div>

  <div class="grid cols-4">
    <div class="stat"><div class="stat-label">可选卡车</div><div class="stat-value">${selectable.length}<small>/ ${trucks.length}</small></div><div class="stat-hint">有 6x4 三轴模板</div></div>
    <div class="stat"><div class="stat-label">已启用 6x6</div><div class="stat-value amber">${enabled.length}</div><div class="stat-hint">导出时写入追加包</div></div>
    <div class="stat"><div class="stat-label">内置底盘目录</div><div class="stat-value cyan">${Object.keys(state.catalog?.trucks || {}).length}</div><div class="stat-hint">来自游戏 DLC 定义</div></div>
    <div class="stat"><div class="stat-label">原生 8x6</div><div class="stat-value">${Object.values(state.catalog?.trucks || {}).filter((c) => c.modes?.['8x6']).length}</div><div class="stat-hint">可切换三后驱</div></div>
  </div>

  <div class="grid side mt14">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>卡车列表</div>
        <span class="card-sub">点击行查看预览</span></div>
      <div class="table-wrap" style="max-height:520px">
        <table class="tbl">
          <thead><tr><th>卡车</th><th>模板</th><th>模式</th><th>启用</th></tr></thead>
          <tbody>
            ${items.map((i) => `
              <tr class="chassis-row" data-truck="${esc(i.truck)}" style="cursor:pointer">
                <td><strong>${esc(i.truck)}</strong><div class="dim small">${(state.model.vehicles?.[i.truck]?.engines || []).length} 引擎</div></td>
                <td class="mono small ${i.cat?.modes?.['6x4'] ? '' : 'dim'}">${i.cat ? ['6x4', '8x6'].filter((k) => i.cat.modes?.[k]).join(' · ') || '仅 4x2' : '无目录'}</td>
                <td>
                  <select data-mode="${esc(i.truck)}" ${i.cat?.modes?.['6x4'] ? '' : 'disabled'} style="min-width:0;width:96px">
                    ${['6x6', '6x4', '8x6'].map((m) => `<option value="${m}" ${i.mode === m ? 'selected' : ''} ${m === '8x6' && !i.cat?.modes?.['8x6'] ? 'disabled' : ''}>${m}</option>`).join('')}
                  </select>
                </td>
                <td><div class="toggle ${i.enabled ? 'on' : ''}" data-toggle="${esc(i.truck)}"></div></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
      <div class="note mt8">6x6 使用原厂 3 轴模型，外观与 6x4 相同，但前轴也参与驱动；6x4 保留双后驱；8x6 仅在有原生模板的车上出现。</div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>${esc(current || '—')} 预览</div>
        <button class="btn ghost sm" data-action="chassis-preview">刷新</button></div>
      ${preview ? `
        ${axleDiagram(preview.powered, preview.powered.map((p, i) => p ? (i === 0 ? '转向+驱动' : '驱动') : '从动'))}
        <div class="stat-grid mt8">
          <div class="stat"><div class="stat-label">轴数</div><div class="stat-value">${preview.axles}</div></div>
          <div class="stat"><div class="stat-label">驱动轴</div><div class="stat-value amber">${preview.powered.filter(Boolean).length}</div></div>
          <div class="stat"><div class="stat-label">模式</div><div class="stat-value">${esc(preview.mode)}</div></div>
        </div>
        <div class="kv mt8"><span class="k">输出路径</span><span class="v small" style="max-width:62%;text-align:right;word-break:break-all">${esc(preview.relpath)}</span></div>
        <div class="kv"><span class="k">unit</span><span class="v small">${esc(preview.unit)}</span></div>
        <div class="kv"><span class="k">模型</span><span class="v small" style="max-width:58%;text-align:right;word-break:break-all">${esc(preview.model || '—')}</span></div>
        <details class="mt8"><summary class="muted small">查看生成的 def</summary>
          <pre class="mono small" style="max-height:240px;overflow:auto;background:#070c12;border:1px solid var(--line);border-radius:8px;padding:10px;white-space:pre-wrap">${esc(preview.text)}</pre>
        </details>
      ` : `<div class="empty">点击左侧卡车行生成预览。</div>`}
      <div class="warn mt8">前轴驱动在官方 def 中没有先例，需要在游戏里实测一次；如果不兼容，可把模式切回 6x4（双后驱）。</div>
      <div class="note mt8">生成时会移除原厂模板的驾驶室 <span class="mono">conflict_with[]</span>，所以 standard / exclusive 驾驶室下也能在商店看到 6x6。</div>
    </div>
  </div>`;
}

export function bind(root, state) {
  const selectable = (state.model?.trucks || []).filter((t) => catalogOf(t)?.modes?.['6x4']);

  root.querySelectorAll('.chassis-row').forEach((row) => {
    row.addEventListener('click', async (e) => {
      if (e.target.closest('select') || e.target.closest('.toggle')) return;
      state.chassisTruck = row.dataset.truck;
      await loadPreview(state.chassisTruck);
    });
  });

  root.querySelectorAll('[data-mode]').forEach((sel) => {
    sel.addEventListener('change', async () => {
      const truck = sel.dataset.mode;
      const cfg = state.project?.chassis?.trucks?.[truck] || {};
      setChassis(truck, sel.value, cfg.enabled ?? true);
      state.chassisTruck = truck;
      await loadPreview(truck);
    });
  });

  root.querySelectorAll('[data-toggle]').forEach((el) => {
    el.addEventListener('click', async () => {
      const truck = el.dataset.toggle;
      const cfg = state.project?.chassis?.trucks?.[truck] || {};
      const enabled = !cfg.enabled;
      setChassis(truck, cfg.mode || '6x6', enabled);
      state.chassisTruck = truck;
      await loadPreview(truck);
    });
  });

  root.querySelector('[data-action="chassis-all"]')?.addEventListener('click', () => {
    mutateProject((p) => {
      for (const t of selectable) p.chassis.trucks[t] = { enabled: true, mode: '6x6' };
    });
    toast(`已为 ${selectable.length} 台车启用 6x6`);
  });
  root.querySelector('[data-action="chassis-none"]')?.addEventListener('click', () => {
    mutateProject((p) => { p.chassis.trucks = {}; });
    toast('已清除全部底盘配置');
  });
  root.querySelector('[data-action="chassis-preview"]')?.addEventListener('click', () => {
    loadPreview(state.chassisTruck || selectable[0]);
  });

  if (!state.chassisPreviewData && (state.chassisTruck || selectable[0])) {
    loadPreview(state.chassisTruck || selectable[0]);
  }
}

async function loadPreview(truck) {
  if (!truck) return;
  const cfg = state.project?.chassis?.trucks?.[truck] || {};
  try {
    const mode = cfg.mode || '6x6';
    const res = await api.chassisPreview(truck, mode, undefined);
    state.chassisPreviewData = res.preview;
    emit();
  } catch (e) {
    toast('预览失败：' + e.message, 'bad');
  }
}
