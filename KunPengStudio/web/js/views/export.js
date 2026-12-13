import { esc, fmt, toast, copyText, shortPath } from '../ui.js';
import { api } from '../api.js';
import { state, updateExport, emit } from '../store.js';

export function render(state) {
  const ex = state.project?.export || {};
  const mode = ex.mode || 'override';
  const preview = state.exportPreviewData;
  const result = state.exportResult;
  const summary = result?.summary;
  return `
  <div class="page-head">
    <div>
      <div class="page-title">导出中心</div>
      <div class="page-sub">只读源 mod，生成追加 .scs；覆盖模式需要更高加载优先级，新增模式不需要。</div>
    </div>
    <div class="page-actions">
      <button class="btn ghost" id="btnPreview">预览变更</button>
      <button class="btn primary" id="btnExport">导出 .scs</button>
    </div>
  </div>

  <div class="grid side">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>导出设置</div></div>
      <div class="segmented" id="modeSeg">
        <button class="${mode === 'override' ? 'active' : ''}" data-mode="override">覆盖参数</button>
        <button class="${mode === 'additive' ? 'active' : ''}" data-mode="additive">新增配件</button>
      </div>
      <div class="note mt8">${mode === 'override'
        ? '沿用原配件名与商店条目，只替换数值；需要在 Mod 管理器里把本 mod 的优先级移到源 mod 上方。'
        : '新增独立路径的 Tuned 引擎/变速箱，不覆盖任何文件；进商店另选新配件即可。'}</div>
      <div class="form-row mt14">
        <label class="field"><span>mod 文件名</span><input id="exName" type="text" value="${esc(ex.mod_name || '')}"></label>
        <label class="field"><span>版本号</span><input id="exVer" type="text" value="${esc(ex.mod_version || '1.0.0')}"></label>
        <label class="field"><span>作者</span><input id="exAuthor" type="text" value="${esc(ex.author || '')}"></label>
      </div>
      <label class="row mt8" style="cursor:pointer"><input type="checkbox" id="exInstall" ${ex.install ? 'checked' : ''}> 导出后复制到 ATS mod 目录</label>
      <div class="note mt8">导出目录：<span class="mono">KunPengStudio/output/</span></div>

      <div class="card-head mt20"><div class="card-title"><span class="bar"></span>本次包含</div></div>
      <div class="kv"><span class="k">引擎改动</span><span class="v">${Object.keys(state.project?.engines || {}).length} 个变体</span></div>
      <div class="kv"><span class="k">变速箱改动</span><span class="v">${Object.keys(state.project?.transmissions || {}).length} 个变体</span></div>
      <div class="kv"><span class="k">声音映射</span><span class="v">${Object.keys(state.project?.sound?.engines || {}).length} 个引擎</span></div>
      <div class="kv"><span class="k">自定义 bank</span><span class="v">${(state.project?.sound?.banks || []).length} 个</span></div>
      <div class="kv"><span class="k">6x6 底盘</span><span class="v">${Object.values(state.project?.chassis?.trucks || {}).filter((x) => x?.enabled).length} 台</span></div>
      <div class="kv"><span class="k">已删除</span><span class="v">${(state.project?.deleted?.engines || []).length} 引擎 / ${(state.project?.deleted?.transmissions || []).length} 变速箱</span></div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>结果</div>
        ${summary ? `<span class="badge ${summary.failed ? 'red' : 'green'}">${summary.passed}/${summary.total} 项通过</span>` : ''}</div>
      ${result ? `
        <div class="stat-grid">
          <div class="stat"><div class="stat-label">文件</div><div class="stat-value">${result.entries.length}</div></div>
          <div class="stat"><div class="stat-label">大小</div><div class="stat-value">${fmt(result.size / 1024, 1)}<small>KB</small></div></div>
          <div class="stat"><div class="stat-label">自检</div><div class="stat-value ${result.ok ? 'green' : 'red'}">${result.ok ? 'PASS' : 'FAIL'}</div></div>
        </div>
        <div class="kv mt8"><span class="k">输出</span><span class="v small" style="max-width:66%;text-align:right;word-break:break-all">${esc(result.path)}</span></div>
        ${result.installed ? `<div class="kv"><span class="k">已安装</span><span class="v small" style="max-width:66%;text-align:right;word-break:break-all">${esc(result.installed)}</span></div>` : ''}
        <div class="row mt8"><button class="btn ghost sm" id="btnCopyPath">复制路径</button></div>
        <div class="mt8" style="max-height:320px;overflow:auto">
          ${(result.checks || []).map((c) => `<div class="kv"><span class="k ${c.ok ? '' : 'mono'}" style="max-width:70%;overflow:hidden;text-overflow:ellipsis">${c.ok ? '✓' : '✕'} ${esc(c.what)}</span><span class="v ${c.ok ? 'dim' : 'mono'}" style="max-width:30%;text-align:right;overflow:hidden;text-overflow:ellipsis">${c.ok ? '' : esc(JSON.stringify(c.got ?? ''))}</span></div>`).join('')}
        </div>
      ` : `<div class="empty">还没有导出。点击右上角“导出 .scs”。</div>`}
    </div>
  </div>

  ${preview ? `
  <div class="card mt14">
    <div class="card-head"><div class="card-title"><span class="bar"></span>变更预览</div>
      <span class="card-sub">${preview.diff_count} 个文件有差异，显示前 ${preview.diffs.length} 个</span></div>
    <div class="grid cols-2">
      <div>
        <div class="kv"><span class="k">引擎</span><span class="v">${preview.report.engines.length}</span></div>
        <div class="kv"><span class="k">变速箱</span><span class="v">${preview.report.transmissions.length}</span></div>
        <div class="kv"><span class="k">底盘</span><span class="v">${preview.report.chassis.length}</span></div>
        <div class="kv"><span class="k">声音</span><span class="v">${preview.report.sound.length}</span></div>
        ${(preview.report.warnings || []).length ? `<div class="warn mt8">${preview.report.warnings.map(esc).join('<br>')}</div>` : ''}
      </div>
      <div class="note">逐行 diff 只显示被修改的属性行；未变化的属性会被自动剔除，导出包保持最小差异。</div>
    </div>
    <div class="mt8">
      ${preview.diffs.map((d) => `
        <details class="mt8" ${d.added + d.removed > 20 ? '' : 'open'}>
          <summary class="muted small"><span class="mono">${esc(d.relpath)}</span> · +${d.added} / -${d.removed}</summary>
          <pre class="mono small" style="max-height:220px;overflow:auto;background:#070c12;border:1px solid var(--line);border-radius:8px;padding:10px;white-space:pre-wrap">${esc(d.diff)}</pre>
        </details>`).join('')}
    </div>
  </div>` : ''}`;
}

export function bind(root, state) {
  root.querySelectorAll('#modeSeg [data-mode]').forEach((b) => {
    b.addEventListener('click', () => {
      updateExport({ mode: b.dataset.mode });
      emit();
    });
  });
  root.querySelector('#exName')?.addEventListener('change', (e) => updateExport({ mod_name: e.target.value }));
  root.querySelector('#exVer')?.addEventListener('change', (e) => updateExport({ mod_version: e.target.value }));
  root.querySelector('#exAuthor')?.addEventListener('change', (e) => updateExport({ author: e.target.value }));
  root.querySelector('#exInstall')?.addEventListener('change', (e) => updateExport({ install: e.target.checked }));

  root.querySelector('#btnPreview')?.addEventListener('click', async () => {
    try {
      state.exportPreviewData = await api.exportPreview(state.project);
      emit();
      toast('变更预览已生成');
    } catch (e) { toast('预览失败：' + e.message, 'bad', 7000); }
  });

  root.querySelector('#btnExport')?.addEventListener('click', async () => {
    const btn = root.querySelector('#btnExport');
    btn.disabled = true;
    btn.innerHTML = '<span class="spin"></span> 导出中…';
    try {
      const res = await api.exportMod(state.project);
      state.exportResult = res.result;
      state.exportPreviewData = null;
      emit();
      toast(res.result.ok ? '导出完成，自检全部通过' : '导出完成，但自检有失败项', res.result.ok ? 'ok' : 'bad', 6000);
    } catch (e) {
      toast('导出失败：' + e.message, 'bad', 8000);
      btn.disabled = false;
      btn.textContent = '导出 .scs';
    }
  });

  root.querySelector('#btnCopyPath')?.addEventListener('click', () => {
    if (state.exportResult?.path) copyText(state.exportResult.path);
  });
}
