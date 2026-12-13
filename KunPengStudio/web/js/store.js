import { api } from './api.js';
import { toast, debounce } from './ui.js';

export const state = {
  booted: false,
  health: null,
  sources: [],
  sourceId: null,
  model: null,
  catalog: null,
  project: null,
  defaults: {},
  view: 'tune',
  engineKey: null,
  transKey: null,
  sim: null,
  simLoading: false,
  engineChannels: null,
  soundRefs: null,
  soundBanks: [],
  audioHandle: null,
  audioOn: false,
  audioRpm: 1200,
  audioLoad: 0.35,
  audioVolume: 0.65,
  dirty: false,
  saving: false,
  savedAt: '',
  autoSavedAt: '',
  busy: '',
  projectList: [],
  recent: [],
  exportPreviewData: null,
  exportResult: null,
  chassisPreview: '',
  toasts: [],
};

const subs = [];
let history = [];
let future = [];
let simToken = 0;

export function subscribe(fn) { subs.push(fn); }
export function emit() { for (const fn of subs) fn(state); }
export function set(patch) { Object.assign(state, patch); emit(); }

export function engineModel(key = state.engineKey) {
  return (state.model?.engines || []).find((e) => e.key === key) || null;
}
export function transModel(key = state.transKey) {
  return (state.model?.transmissions || []).find((t) => t.key === key) || null;
}

export function engineSpec(key = state.engineKey) {
  const base = engineModel(key);
  if (!base) return null;
  const over = (state.project?.engines || {})[key] || {};
  const spec = { ...base, ...over };
  if (!spec.torque_curve || !spec.torque_curve.length) spec.torque_curve = base.torque_curve || [];
  return spec;
}

export function transSpec(key = state.transKey) {
  const base = transModel(key);
  if (!base) return null;
  const over = (state.project?.transmissions || {})[key] || {};
  return { ...base, ...over };
}

export function vehicle() {
  return { ...state.defaults, ...(state.project?.vehicle || {}) };
}

export function effectiveTransKey() {
  if (state.transKey && transModel(state.transKey)) return state.transKey;
  const e = engineModel();
  return e?.paired_transmission || (state.model?.transmissions?.[0]?.key ?? null);
}

export function defaultEngineKey() {
  const engines = state.model?.engines || [];
  const ev = engines.filter((e) => (e.type || '').toLowerCase() === 'electric');
  const pool = ev.length ? ev : engines;
  return pool.slice().sort((a, b) => (b.peak_hp || 0) - (a.peak_hp || 0))[0]?.key || null;
}

// ---------------------------------------------------------------- project
export function newProject(model) {
  const src = model?.source || {};
  const date = new Date();
  const stamp = `${date.getMonth() + 1}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}`;
  const label = (src.label || 'KunPeng').replace(/\[[^\]]*\]/g, '').slice(0, 28);
  const proj = {
    schema: 1,
    app: '2.0.0',
    name: `${label} · ${stamp}`,
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
    source: {
      id: src.id || state.sourceId,
      label: src.label || '',
      path: src.path || '',
      kind: src.kind || '',
      origin: src.origin || '',
      fingerprint: model?.fingerprint || '',
    },
    engines: {},
    transmissions: {},
    deleted: { engines: [], transmissions: [] },
    selected: { engines: [], transmissions: [], trucks: null },
    vehicle: { ...state.defaults },
    sound: { engines: {}, banks: [] },
    chassis: { trucks: {} },
    export: {
      mode: 'override',
      mod_name: 'zzz_KunPengStudio',
      mod_version: '1.0.0',
      author: 'KunPengStudio',
      description: '',
      install: false,
    },
    ui: { view: 'tune', engine: null, transmission: null },
  };
  return proj;
}

export function adoptProject(proj, { keepHistory = false } = {}) {
  proj.deleted = proj.deleted || { engines: [], transmissions: [] };
  proj.deleted.engines = proj.deleted.engines || [];
  proj.deleted.transmissions = proj.deleted.transmissions || [];
  state.project = proj;
  state.dirty = false;
  state.savedAt = '';
  state.exportPreviewData = null;
  state.exportResult = null;
  if (!keepHistory) { history = []; future = []; }
  const engines = state.model?.engines || [];
  const preferred = proj.ui?.engine && engines.some((e) => e.key === proj.ui.engine)
    ? proj.ui.engine : defaultEngineKey();
  state.engineKey = preferred;
  state.transKey = (proj.ui?.transmission && transModel(proj.ui.transmission)?.key)
    || engineModel(preferred)?.paired_transmission
    || (state.model?.transmissions || [])[0]?.key || null;
  state.view = proj.ui?.view || 'tune';
  if (['overview', 'engine', 'transmission', 'simulator'].includes(state.view)) state.view = 'tune';
  emit();
  recomputeSim();
}

function cloneProject() {
  return JSON.parse(JSON.stringify(state.project));
}

function pushHistory() {
  if (!state.project) return;
  history.push(cloneProject());
  if (history.length > 50) history.shift();
  future = [];
}

export function undo() {
  if (!history.length) return;
  future.push(cloneProject());
  state.project = history.pop();
  state.dirty = true;
  emit();
  recomputeSim();
  scheduleAutosave();
  toast('已撤销');
}

export function redo() {
  if (!future.length) return;
  history.push(cloneProject());
  state.project = future.pop();
  state.dirty = true;
  emit();
  recomputeSim();
  scheduleAutosave();
  toast('已重做');
}

export function mutateProject(fn, { history: withHistory = true } = {}) {
  if (!state.project) return;
  if (withHistory) pushHistory();
  fn(state.project);
  state.dirty = true;
  emit();
  scheduleAutosave();
}

export const scheduleAutosave = debounce(async () => {
  if (!state.project || !state.dirty) return;
  try {
    const res = await api.autosave(state.project);
    state.autoSavedAt = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    emit();
  } catch (e) { /* silent */ }
}, 3500);

// ------------------------------------------------------------------ edits
export function updateEngine(key, patch, opts = {}) {
  const base = engineSpec(key);
  if (!base) return;
  mutateProject((p) => {
    p.engines[key] = { ...(p.engines[key] || {}), ...patch };
  }, opts);
  recomputeSim();
}

export function replaceEngineSpec(key, spec) {
  mutateProject((p) => { p.engines[key] = spec; });
  recomputeSim();
}

export function updateTrans(key, patch, opts = {}) {
  mutateProject((p) => {
    p.transmissions[key] = { ...(p.transmissions[key] || {}), ...patch };
  }, opts);
  recomputeSim();
}

export function updateVehicle(patch) {
  mutateProject((p) => { p.vehicle = { ...(p.vehicle || {}), ...patch }; });
  recomputeSim();
}

export function updateExport(patch) {
  mutateProject((p) => { p.export = { ...(p.export || {}), ...patch }; }, { history: false });
}

export function setView(view) {
  state.view = view;
  if (state.project) state.project.ui.view = view;
  emit();
}

export function selectEngine(key) {
  state.engineKey = key;
  if (state.project) state.project.ui.engine = key;
  const paired = engineModel(key)?.paired_transmission;
  if (paired && transModel(paired)) state.transKey = paired;
  state.engineChannels = null;
  emit();
  recomputeSim();
  loadSound(key);
}

export function selectTrans(key) {
  state.transKey = key;
  if (state.project) state.project.ui.transmission = key;
  emit();
  recomputeSim();
}

export function applyPreset(tune) {
  mutateProject((p) => {
    p.engines = tune.engines || {};
    p.transmissions = tune.transmissions || {};
    const keys = Object.keys(p.engines);
    p.selected.engines = keys;
    p.selected.transmissions = Object.keys(p.transmissions);
  });
  const keys = Object.keys(tune.engines || {});
  if (keys.length) selectEngine(keys.find((k) => (engineModel(k)?.type || '') === 'electric') || keys[0]);
  else emit();
  toast('已应用推荐调校');
}

// ------------------------------------------------------------------ source
export async function refreshSources(force = false) {
  const data = await api.sources(force);
  state.sources = data.sources || [];
  emit();
  return state.sources;
}

export async function openSource(id) {
  set({ busy: 'open' });
  try {
    const data = await api.open(id);
    state.model = data.model;
    state.catalog = data.catalog;
    state.defaults = data.defaults || {};
    state.sourceId = id;
    state.health = { ...(state.health || {}), audio: data.audio };
    const proj = newProject(data.model);
    adoptProject(proj);
    await Promise.all([loadSound(state.engineKey), refreshProjects()]);
    toast(`已打开 ${data.model.source.label}`);
  } catch (e) {
    toast('打开失败：' + e.message, 'bad', 6000);
    throw e;
  } finally {
    state.busy = '';
    emit();
  }
}

// --------------------------------------------------------------- simulator
const simDebounced = debounce(runSim, 220);

export function recomputeSim() {
  simDebounced();
}

async function runSim() {
  const engine = engineSpec();
  const transmission = transSpec(effectiveTransKey());
  if (!engine || !transmission) return;
  const token = ++simToken;
  state.simLoading = true;
  emit();
  try {
    const res = await api.simulate({ engine, transmission, vehicle: vehicle() });
    if (token !== simToken) return;
    state.sim = res.sim;
  } catch (e) {
    if (token === simToken) toast('模拟失败：' + e.message, 'bad');
  } finally {
    if (token === simToken) { state.simLoading = false; emit(); }
  }
}

// ---------------------------------------------------------------- projects
export async function refreshProjects() {
  try {
    const data = await api.projects();
    state.projectList = data.projects || [];
    state.recent = data.recent || [];
    emit();
  } catch (e) { /* ignore */ }
}

export async function saveProject(name) {
  if (!state.project) return;
  state.saving = true;
  emit();
  try {
    if (name) state.project.name = name;
    const res = await api.saveProject(state.project, state.project.name);
    state.savedAt = new Date().toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
    state.dirty = false;
    toast('项目已保存：' + res.saved.name);
    await refreshProjects();
  } catch (e) {
    toast('保存失败：' + e.message, 'bad', 6000);
  } finally {
    state.saving = false;
    emit();
  }
}

export async function loadProject(name) {
  set({ busy: 'load' });
  try {
    const data = await api.loadProject(name);
    if (data.model) {
      state.model = data.model;
      state.catalog = data.catalog;
      state.defaults = data.model.defaults || state.defaults;
      state.sourceId = data.project.source.id;
    }
    adoptProject(data.project);
    window.dispatchEvent(new CustomEvent('projects:refresh'));
    if (data.warning) toast(data.warning, 'bad', 6000);
    else toast('已载入项目：' + data.project.name);
    await loadSound(state.engineKey);
  } catch (e) {
    toast('载入失败：' + e.message, 'bad', 6000);
  } finally {
    state.busy = '';
    emit();
  }
}

export async function deleteProject(name) {
  await api.deleteProject(name);
  await refreshProjects();
  toast('项目已删除');
}

// ------------------------------------------------------------------- sound
export async function loadSound(engineKey) {
  if (!state.sourceId || !engineKey) return;
  try {
    const ch = await api.soundChannels(state.sourceId, engineKey);
    state.engineChannels = ch;
    if (!state.soundRefs) {
      const refs = await api.soundRefs(state.sourceId);
      state.soundRefs = refs.refs || [];
      state.soundBanks = refs.banks || [];
    }
    emit();
  } catch (e) {
    state.engineChannels = { ok: false, error: e.message, channels: [] };
    emit();
  }
}

export async function playPreview(soundref, params) {
  const engine = engineSpec();
  const limit = engine?.rpm_limit || 9000;
  const payload = {
    id: state.sourceId,
    soundref,
    params: params || { rpm: state.audioRpm, load: state.audioLoad },
    volume: state.audioVolume,
  };
  try {
    stopPreview(true);
    const res = await api.audioPlay(payload);
    state.audioHandle = res.handle;
    state.audioOn = true;
    emit();
  } catch (e) {
    toast('试听失败：' + e.message, 'bad', 6000);
  }
}

export function stopPreview(silent = false) {
  const h = state.audioHandle;
  state.audioHandle = null;
  state.audioOn = false;
  if (h != null) api.audioStop(h).catch(() => {});
  if (!silent) emit();
}

export const setAudioParam = debounce(async (params) => {
  if (state.audioHandle == null) return;
  try { await api.audioParam(state.audioHandle, params); } catch (e) { /* ignore */ }
}, 90);

// ----------------------------------------------------------------- chassis
export function setChassis(truck, mode, enabled) {
  mutateProject((p) => {
    p.chassis.trucks[truck] = { ...(p.chassis.trucks[truck] || {}), enabled, mode };
  });
}
