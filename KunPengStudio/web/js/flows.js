import { api } from './api.js';
import { state, applyPreset, loadSound, playPreview, setView } from './store.js';
import { toast } from './ui.js';

export async function applyRecommended(opts = {}) {
  if (!state.sourceId) return;
  try {
    const res = await api.preset(state.sourceId, {
      target_hp: opts.hp ?? 4000,
      target_top: opts.top ?? 320,
      base_rpm: opts.base ?? 4000,
      rpm_limit: opts.limit ?? 9000,
      driving_gears: opts.gears ?? 3,
      ratio_step: opts.step ?? 1.45,
      crawl_factor: opts.crawl ?? 1.9,
      vehicle: state.project?.vehicle,
    });
    applyPreset(res.tune);
    toast('推荐调校已应用（4000 hp / 320 km/h）');
  } catch (e) {
    toast('推荐调校失败：' + e.message, 'bad', 6000);
  }
}

export async function ensureChannels() {
  if (!state.engineChannels && state.engineKey) await loadSound(state.engineKey);
  return state.engineChannels;
}

export async function previewChannel(name = 'engine', params) {
  const ch = await ensureChannels();
  const channel = (ch?.channels || []).find((c) => c.name === name) || (ch?.channels || [])[0];
  if (!channel) {
    toast('该引擎没有可试听的通道', 'bad');
    return;
  }
  const mapped = state.project?.sound?.engines?.[state.engineKey]?.channels?.[channel.name];
  const ref = mapped || channel.soundref;
  if (!ref) { toast('通道没有绑定声音', 'bad'); return; }
  if (ref.startsWith('bank:')) {
    const [key, event] = ref.slice(5).split('#');
    const bank = (state.project?.sound?.banks || []).find((b) => b.name === key);
    if (!bank) { toast('自定义 bank 不存在', 'bad'); return; }
    try {
      const res = await api.audioPlay({
        id: state.sourceId, bank: bank.rel, event,
        params: params || { rpm: state.audioRpm, load: state.audioLoad },
        volume: state.audioVolume,
      });
      state.audioHandle = res.handle;
      state.audioOn = true;
      return;
    } catch (e) {
      toast('试听失败：' + e.message, 'bad', 6000);
      return;
    }
  }
  await playPreview(ref, params);
}

export function gotoExport() { setView('export'); }
