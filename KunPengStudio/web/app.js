import { api } from './js/api.js';
import {
  state, subscribe, set, setView, openSource, refreshSources, refreshProjects,
  saveProject, loadProject, deleteProject, newProject, adoptProject, undo, redo,
  refreshSources as scanSources,
} from './js/store.js';
import { toast, openModal, closeModal, esc, fmt, icon } from './js/ui.js';
import { applyRecommended } from './js/flows.js';
import * as tune from './js/views/tune.js';
import * as sound from './js/views/sound.js';
import * as chassis from './js/views/chassis.js';
import * as exporter from './js/views/export.js';

const views = { tune, sound, chassis, export: exporter };
const viewTitles = {
  tune: '调校台', sound: '声音工作室', chassis: '底盘 / 6x6', export: '导出中心',
};
let rendering = false;

// -------------------------------------------------------------------- theme
const THEME_KEY = 'kp-theme';

function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

function updateThemeButton() {
  const btn = document.getElementById('btnTheme');
  if (!btn) return;
  const dark = currentTheme() === 'dark';
  btn.innerHTML = icon(dark ? 'sun' : 'moon');
  btn.title = dark ? '切换到浅色模式' : '切换到深色模式';
}

function applyTheme(theme, persist = true) {
  document.documentElement.dataset.theme = theme;
  if (persist) {
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) { /* ignore */ }
  }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0b0d11' : '#f5f6f8');
  updateThemeButton();
  render();
}

// ----------------------------------------------------------------- sidebar
const SIDEBAR_KEY = 'kp-sidebar';

function applySidebar(collapsed, persist = true) {
  document.querySelector('.app')?.classList.toggle('collapsed', !!collapsed);
  if (persist) {
    try { localStorage.setItem(SIDEBAR_KEY, collapsed ? '1' : '0'); } catch (e) { /* ignore */ }
  }
}

window.__kpErrors = [];
window.addEventListener('error', (e) => {
  window.__kpErrors.push(String(e.message || e.error || 'error'));
});
window.addEventListener('unhandledrejection', (e) => {
  window.__kpErrors.push('promise: ' + String(e.reason?.message || e.reason || 'rejection'));
});

// --------------------------------------------------------------------- boot
async function boot() {
  try {
    const health = await api.health();
    state.health = health;
    state.defaults = state.defaults || {};
  } catch (e) {
    toast('无法连接本地服务：' + e.message, 'bad', 8000);
  }
  try {
    const data = await api.sources();
    state.sources = data.sources || [];
  } catch (e) { /* ignore */ }
  fillSources();
  const target = pickSource();
  if (target) {
    try { await openSource(target.id); } catch (e) { /* toast already */ }
  }
  await refreshProjects();
  state.booted = true;
  render();
}

function fillSources() {
  const sel = document.getElementById('sourceSelect');
  if (!sel) return;
  const usable = (state.sources || []).filter((s) => s.readable !== false && s.has_truck_defs);
  const current = state.sourceId;
  sel.innerHTML = usable.length
    ? usable.map((s) => `<option value="${esc(s.id)}" ${s.id === current ? 'selected' : ''}>${esc(s.label || s.path)}</option>`).join('')
    : `<option value="">未检测到可用 mod</option>`;
  if (current) sel.value = current;
}

function pickSource() {
  const usable = (state.sources || []).filter((s) => s.readable !== false && s.has_truck_defs);
  return usable.find((s) => /鲲鹏|KunPeng/i.test(s.label || '')) || usable[0] || null;
}

// ------------------------------------------------------------------- render
subscribe(() => render());

function render() {
  if (rendering) return;
  rendering = true;
  try {
    const view = document.getElementById('view');
    if (!view) return;
    const active = document.activeElement;
    const focusId = active?.id;
    const scroll = view.scrollTop;

    document.querySelectorAll('.nav-item').forEach((el) => {
      el.classList.toggle('active', el.dataset.view === state.view);
    });

    const sel = document.getElementById('sourceSelect');
    if (sel && state.sourceId) sel.value = state.sourceId;

    const projName = document.getElementById('projectName');
    if (projName) projName.textContent = state.project?.name || '未命名项目';
    const dot = document.getElementById('dirtyDot');
    if (dot) dot.classList.toggle('dirty', !!state.dirty);
    const saved = document.getElementById('saveState');
    if (saved) saved.textContent = state.saving ? '保存中…' : (state.dirty ? '未保存' : (state.savedAt ? '已保存 ' + state.savedAt : ''));

    const chip = document.getElementById('audioChipValue');
    if (chip) {
      const a = state.health?.audio;
      chip.textContent = !a ? '检测中…' : (a.available ? (state.audioOn ? '播放中' : 'FMOD 就绪') : '不可用');
      chip.className = 'mini-value ' + (a?.available ? (state.audioOn ? 'ok' : '') : 'bad');
    }
    const ver = document.getElementById('versionText');
    if (ver) ver.textContent = 'v' + (state.health?.version || '2.0.0');

    const statusLeft = document.getElementById('statusLeft');
    if (statusLeft) statusLeft.textContent = state.model ? `${state.model.source.label} · ${viewTitles[state.view] || ''}` : '未打开源 mod';
    const statusRight = document.getElementById('statusRight');
    if (statusRight) {
      statusRight.textContent = state.model
        ? `${state.model.trucks.length} 台车 · ${state.model.engines.length} 引擎 · 自动保存 ${state.autoSavedAt || '—'}`
        : '';
    }

    if (!state.model) {
      view.innerHTML = `<div class="empty" style="margin-top:80px">
        <div style="font-size:15px;margin-bottom:10px">还没有打开源 mod</div>
        <div class="note">请在顶部选择 KunPengEngineSeries，或点击“重新扫描”。</div>
        <div class="mt14"><button class="btn primary" id="btnBootScan">重新扫描</button></div>
      </div>`;
      document.getElementById('btnBootScan')?.addEventListener('click', doScan);
      return;
    }

    const mod = views[state.view] || overview;
    view.innerHTML = mod.render(state);
    if (mod.bind) {
      try { mod.bind(view, state); } catch (e) { console.error(e); }
    }
    if (focusId) {
      const el = document.getElementById(focusId);
      if (el) { try { el.focus({ preventScroll: true }); } catch (e) { /* ignore */ } }
    }
    view.scrollTop = scroll;
  } finally {
    rendering = false;
  }
}

// ------------------------------------------------------------------- events
document.getElementById('nav').addEventListener('click', (e) => {
  const btn = e.target.closest('[data-view]');
  if (btn) setView(btn.dataset.view);
});

document.addEventListener('click', (e) => {
  const goto = e.target.closest('[data-goto]');
  if (goto) { setView(goto.dataset.goto); return; }
  const action = e.target.closest('[data-action]')?.dataset.action;
  if (action === 'preset') applyRecommended();
  if (action === 'undo') undo();
  if (action === 'redo') redo();
});

document.getElementById('sourceSelect').addEventListener('change', async (e) => {
  const id = e.target.value;
  if (!id) return;
  try { await openSource(id); } catch (err) { /* toast already */ }
});

document.getElementById('btnSave').addEventListener('click', () => saveProject());
document.getElementById('btnProjects').addEventListener('click', openProjects);
document.getElementById('projectPill').addEventListener('click', openProjects);
document.getElementById('btnScan').addEventListener('click', doScan);
document.getElementById('btnTheme').addEventListener('click', () => {
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
});
document.getElementById('btnSidebar').addEventListener('click', () => {
  const app = document.querySelector('.app');
  applySidebar(!app.classList.contains('collapsed'));
});
try {
  if (localStorage.getItem(SIDEBAR_KEY) === '1') applySidebar(true, false);
} catch (e) { /* ignore */ }
updateThemeButton();

async function doScan() {
  try {
    await scanSources(true);
    fillSources();
    const target = pickSource();
    if (!state.model && target) await openSource(target.id);
    toast(`扫描完成：${(state.sources || []).filter((s) => s.has_truck_defs).length} 个可用 mod`);
  } catch (e) {
    toast('扫描失败：' + e.message, 'bad', 6000);
  }
}

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveProject(); }
  if (mod && e.key.toLowerCase() === 'z') {
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  }
  if (e.key === 'Escape') closeModal();
});

// ------------------------------------------------------------------ project
async function openProjects() {
  let data = { projects: [], recent: [] };
  try { data = await api.projects(); } catch (e) { /* ignore */ }
  const list = data.projects || [];
  const rows = list.length ? list.map((p) => `
    <div class="project-row">
      <div class="grow">
        <div class="name">${esc(p.project_name || p.name)}</div>
        <div class="meta">${esc(p.source || '—')} · ${p.engine_count || 0} 引擎 / ${p.trans_count || 0} 变速箱 · ${p.modified}</div>
      </div>
      <button class="btn ghost sm" data-load="${esc(p.name)}">载入</button>
      <button class="btn ghost sm danger" data-del="${esc(p.name)}">删除</button>
    </div>`).join('') : `<div class="empty">还没有保存过项目。</div>`;

  const modal = openModal(`
    <div class="modal-head">
      <div class="modal-title">项目库</div>
      <button class="modal-close" data-modal-close>×</button>
    </div>
    <div class="row between mb8">
      <div class="note">项目保存源 mod 指纹、引擎/变速箱改动、声音映射、6x6 方案与导出设置。</div>
      <button class="btn primary sm" id="btnNewProject">新建项目</button>
    </div>
    <div style="max-height:42vh;overflow:auto">${rows}</div>
    <div class="card mt14 tight">
      <div class="card-head"><div class="card-title"><span class="bar"></span>另存为</div></div>
      <div class="row">
        <input class="input" id="saveAsName" style="flex:1" value="${esc(state.project?.name || '')}" placeholder="项目名称">
        <button class="btn primary sm" id="btnSaveAs">保存副本</button>
      </div>
      <div class="note mt8">当前：${esc(state.project?.name || '—')} · 源：${esc(state.model?.source.label || '—')}</div>
    </div>
  `, (root) => {
    root.querySelectorAll('[data-load]').forEach((b) => b.addEventListener('click', async () => {
      closeModal();
      await loadProject(b.dataset.load);
    }));
    root.querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('删除项目 ' + b.dataset.del + ' ?')) return;
      await deleteProject(b.dataset.del);
      closeModal();
      openProjects();
    }));
    root.querySelector('#btnNewProject')?.addEventListener('click', () => {
      if (!state.model) { toast('先打开源 mod', 'bad'); return; }
      adoptProject(newProject(state.model));
      closeModal();
      toast('已新建项目');
    });
    root.querySelector('#btnSaveAs')?.addEventListener('click', async () => {
      const name = root.querySelector('#saveAsName')?.value?.trim();
      if (!name) { toast('请输入项目名', 'bad'); return; }
      closeModal();
      await saveProject(name);
    });
  });
  return modal;
}

// --------------------------------------------------------------------- start
boot();
