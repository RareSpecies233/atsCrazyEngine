const BASE = '';

async function request(method, path, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(BASE + path, opts);
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = { error: text }; }
  if (!res.ok) {
    const msg = (data && data.error) || res.statusText;
    throw new Error(msg);
  }
  return data;
}

export const api = {
  get: (p) => request('GET', p),
  post: (p, b) => request('POST', p, b),
  health: () => request('GET', '/api/health'),
  sources: (force) => request('GET', '/api/sources' + (force ? '?force=1' : '')),
  open: (id) => request('POST', '/api/open', { id }),
  preset: (id, opts) => request('POST', '/api/preset', { id, ...(opts || {}) }),
  simulate: (payload) => request('POST', '/api/simulate', payload),
  projects: () => request('GET', '/api/projects'),
  saveProject: (project, name) => request('POST', '/api/project/save', { project, name }),
  autosave: (project) => request('POST', '/api/project/autosave', { project }),
  loadProject: (name) => request('POST', '/api/project/load', { name }),
  deleteProject: (name) => request('POST', '/api/project/delete', { name }),
  soundChannels: (id, engine) => request('POST', '/api/sound/channels', { id, engine }),
  soundRefs: (id) => request('POST', '/api/sound/refs', { id }),
  importBank: (project, filename, bankB64, guidsB64) =>
    request('POST', '/api/sound/import', { project, filename, bank_b64: bankB64, guids_b64: guidsB64 }),
  audioPlay: (body) => request('POST', '/api/audio/play', body),
  audioParam: (handle, params) => request('POST', '/api/audio/param', { handle, params }),
  audioVolume: (handle, volume) => request('POST', '/api/audio/volume', { handle, volume }),
  audioStop: (handle) => request('POST', '/api/audio/stop', { handle }),
  audioStatus: () => request('GET', '/api/audio/status'),
  exportPreview: (project) => request('POST', '/api/export/preview', { project }),
  exportMod: (project) => request('POST', '/api/export', { project }),
  chassisPreview: (truck, mode, name) => request('POST', '/api/chassis/preview', { truck, mode, name }),
  catalog: () => request('GET', '/api/chassis'),
};
