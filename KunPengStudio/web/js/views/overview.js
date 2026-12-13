import { fmt, fmt1, esc } from '../ui.js';
import { engineSpec, transSpec, effectiveTransKey, vehicle } from '../store.js';
import { peakOf } from '../physics.js';

export function render(state) {
  const m = state.model;
  if (!m) {
    return `<div class="empty">尚未打开源 mod。请在上方选择 KunPengEngineSeries 并点击“打开”。</div>`;
  }
  const e = engineSpec();
  const p = e ? peakOf(e) : null;
  const t = transSpec(effectiveTransKey());
  const sim = state.sim;
  const perf = sim?.ok ? sim.coupled.performance : null;
  const audio = state.health?.audio || {};
  const chassisCount = Object.values(state.project?.chassis?.trucks || {}).filter((x) => x?.enabled).length;
  const soundMapped = Object.keys(state.project?.sound?.engines || {}).length;
  return `
  <div class="page-head">
    <div>
      <div class="page-title">总览</div>
      <div class="page-sub">${esc(m.source.label)} · ${m.trucks.length} 台卡车 · ${m.engines.length} 个引擎 · ${m.transmissions.length} 个变速箱</div>
    </div>
    <div class="page-actions">
      <button class="btn ghost" data-action="preset">一键推荐调校</button>
      <button class="btn primary" data-goto="export">前往导出</button>
    </div>
  </div>

  <div class="grid cols-4">
    <div class="stat">
      <div class="stat-label">峰值马力</div>
      <div class="stat-value amber">${fmt(p?.hp)}<small>hp</small></div>
      <div class="stat-hint">${e ? esc(e.name || e.key) : '—'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">峰值扭矩</div>
      <div class="stat-value cyan">${fmt(p?.torque)}<small>Nm</small></div>
      <div class="stat-hint">断油 ${fmt(e?.rpm_limit)} rpm</div>
    </div>
    <div class="stat">
      <div class="stat-label">极速（估算）</div>
      <div class="stat-value green">${perf ? fmt(perf.top_speed_kmh) : '—'}<small>km/h</small></div>
      <div class="stat-hint">齿比 ${perf ? fmt(perf.top_speed_gearing_kmh) : '—'} · 风阻 ${perf ? fmt(perf.top_speed_drag_kmh) : '—'}</div>
    </div>
    <div class="stat">
      <div class="stat-label">0–100 km/h</div>
      <div class="stat-value">${perf?.zero_to_100_s ? fmt(perf.zero_to_100_s, 2) : '—'}<small>s</small></div>
      <div class="stat-hint">推重比 ${perf ? fmt(perf.power_to_weight_hp_t, 1) : '—'} hp/t</div>
    </div>
  </div>

  <div class="grid side mt14">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>当前动力总成</div>
        <span class="badge ${e?.type === 'electric' ? 'cyan' : ''}">${esc(e?.type || '—')}</span></div>
      <div class="kv"><span class="k">引擎</span><span class="v">${esc(e?.name || '—')}</span></div>
      <div class="kv"><span class="k">配对变速箱</span><span class="v">${esc(t?.name || effectiveTransKey() || '—')}</span></div>
      <div class="kv"><span class="k">档位速比</span><span class="v">${(t?.ratios_forward || []).map((r) => fmt(r, 3)).join(' / ') || '—'}</span></div>
      <div class="kv"><span class="k">主减速比</span><span class="v">${t ? fmt(t.differential_ratio, 3) : '—'}</span></div>
      <div class="kv"><span class="k">车轮周长</span><span class="v">${fmt(vehicle().wheel_circumference, 2)} m</span></div>
      <div class="kv"><span class="k">整车质量</span><span class="v">${fmt(vehicle().mass)} kg</span></div>
      <div class="row mt14">
        <button class="btn ghost sm" data-goto="engine">编辑曲线</button>
        <button class="btn ghost sm" data-goto="transmission">编辑档位</button>
        <button class="btn ghost sm" data-goto="simulator">联动模拟</button>
      </div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>工作区状态</div></div>
      <div class="kv"><span class="k">音频引擎</span><span class="v ${audio.available ? 'okline' : ''}">${audio.available ? '可用' : '未检测到'}</span></div>
      <div class="kv"><span class="k">试听通道</span><span class="v">${state.engineChannels?.channels?.length ?? '—'}</span></div>
      <div class="kv"><span class="k">声音映射</span><span class="v">${soundMapped} 个引擎</span></div>
      <div class="kv"><span class="k">6x6 底盘</span><span class="v">${chassisCount} 台</span></div>
      <div class="kv"><span class="k">项目</span><span class="v">${esc(state.project?.name || '—')}</span></div>
      <div class="kv"><span class="k">状态</span><span class="v">${state.dirty ? '<span class="badge amber">未保存</span>' : '<span class="badge green">已保存</span>'}</span></div>
      <div class="row mt14">
        <button class="btn ghost sm" data-goto="sound">声音工作室</button>
        <button class="btn ghost sm" data-goto="chassis">底盘 / 6x6</button>
      </div>
    </div>
  </div>

  <div class="grid cols-2 mt14">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>源 MOD</div>
        <span class="badge">${esc(m.source.origin)}</span></div>
      <div class="kv"><span class="k">名称</span><span class="v" style="max-width:60%;text-align:right">${esc(m.source.label)}</span></div>
      <div class="kv"><span class="k">类型</span><span class="v">${m.source.kind === 'folder' ? '解包文件夹' : '压缩包'}</span></div>
      <div class="kv"><span class="k">指纹</span><span class="v">${esc(m.fingerprint || '—')}</span></div>
      <div class="kv"><span class="k">路径</span><span class="v dim small" style="max-width:58%;word-break:break-all;text-align:right">${esc(m.source.path)}</span></div>
    </div>
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>快捷操作</div></div>
      <div class="note">推荐调校会同时重写引擎曲线与档位阶梯，目标 4000 hp、320 km/h；之后可在各工作台细调。</div>
      <div class="row mt14 wrap">
        <button class="btn primary" data-action="preset">应用推荐调校</button>
        <button class="btn ghost" data-goto="engine">细调引擎</button>
        <button class="btn ghost" data-goto="sound">试听声音</button>
        <button class="btn ghost" data-goto="chassis">添加 6x6</button>
      </div>
    </div>
  </div>`;
}

export function bind() { /* navigation handled globally */ }
