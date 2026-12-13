import { esc, fmt, num, toast } from '../ui.js';
import { api } from '../api.js';
import {
  state, engineSpec, selectEngine, mutateProject, playPreview, stopPreview, setAudioParam,
  loadSound, emit,
} from '../store.js';
import { previewChannel } from '../flows.js';

function b64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(file);
  });
}

function refLabel(ref) {
  const bank = (ref.bank || '').replace(/^sound\//, '');
  return `${bank}${ref.event ? ' → ' + ref.event : ''}`;
}

function optionList(state, selected) {
  const refs = state.soundRefs || [];
  const banks = state.project?.sound?.banks || [];
  let html = `<option value="">— 保持原值 —</option>`;
  html += `<optgroup label="源 mod 事件库">`;
  for (const r of refs) {
    html += `<option value="${esc(r.relpath)}" ${r.relpath === selected ? 'selected' : ''}>${esc(refLabel(r))}</option>`;
  }
  html += `</optgroup>`;
  if (banks.length) {
    html += `<optgroup label="自定义 bank">`;
    for (const b of banks) {
      for (const ev of b.events || []) {
        const val = `bank:${b.name}#${ev.path}`;
        html += `<option value="${esc(val)}" ${val === selected ? 'selected' : ''}>${esc(b.name)} → ${esc(ev.path)}</option>`;
      }
    }
    html += `</optgroup>`;
  }
  return html;
}

export function render(state) {
  const eng = engineSpec();
  const audio = state.health?.audio || {};
  const ch = state.engineChannels;
  const channels = ch?.channels || [];
  const mapped = state.project?.sound?.engines?.[state.engineKey]?.channels || {};
  const banks = state.project?.sound?.banks || [];
  const limit = eng?.rpm_limit || 9000;
  return `
  <div class="page-head">
    <div>
      <div class="page-title">声音工作室</div>
      <div class="page-sub">引擎 .sui → .soundref → bank#event。试听通过游戏同版本 FMOD 在本机实时播放。</div>
    </div>
    <div class="page-actions">
      <span class="badge ${audio.available ? 'green' : 'red'}">${audio.available ? 'FMOD 可用' : 'FMOD 不可用'}</span>
      <button class="btn ghost sm" data-action="refresh-sound">刷新通道</button>
    </div>
  </div>

  <div class="grid side">
    <div class="card">
      <div class="card-head">
        <div class="card-title"><span class="bar"></span>通道映射</div>
        <select data-sel="engine" style="min-width:0;width:280px">
          ${(state.model?.engines || []).map((e) => `<option value="${esc(e.key)}" ${e.key === state.engineKey ? 'selected' : ''}>${esc(e.name || e.key)}</option>`).join('')}
        </select>
      </div>
      ${!ch ? `<div class="empty">加载中…</div>` : (!ch.ok ? `<div class="empty">${esc(ch.error)}</div>` : `
      <div class="note">来源：<span class="mono">${(ch.suis || []).map(esc).join(' · ') || '—'}</span></div>
      <div class="table-wrap mt8">
        <table class="tbl">
          <thead><tr><th>通道</th><th>当前事件</th><th>映射到</th><th></th></tr></thead>
          <tbody>
            ${channels.map((c) => {
              const cur = mapped[c.name] || '';
              const shown = cur.startsWith('bank:') ? cur : (cur || c.soundref);
              const bank = cur.startsWith('bank:') ? cur.slice(5).split('#')[0] : (c.bank || '');
              const event = cur.startsWith('bank:') ? cur.slice(5).split('#')[1] : (c.event || '');
              return `<tr>
                <td><strong>${esc(c.name)}</strong></td>
                <td class="mono small dim" style="max-width:180px;overflow:hidden;text-overflow:ellipsis">${esc(bank)}<br><span class="dim">${esc(event)}</span></td>
                <td><select data-ch="${esc(c.name)}" style="width:100%;min-width:0">${optionList(state, shown)}</select></td>
                <td><button class="btn ghost sm" data-play-ch="${esc(c.name)}">试听</button></td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
      ${!channels.length ? `<div class="empty mt8">这个引擎没有可解析的 .sui 通道。</div>` : ''}
      `)}
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>实时试听</div>
        <span class="badge ${state.audioOn ? 'amber' : ''}">${state.audioOn ? '播放中' : '待机'}</span></div>
      <div class="field"><span>转速 rpm · ${fmt(state.audioRpm)}</span>
        <input id="soundRpm" type="range" min="0" max="${limit}" step="25" value="${state.audioRpm}">
      </div>
      <div class="field mt8"><span>负载 load · ${fmt(state.audioLoad, 2)}</span>
        <input id="soundLoad" type="range" min="0" max="1" step="0.01" value="${state.audioLoad}">
      </div>
      <div class="field mt8"><span>音量 · ${fmt(state.audioVolume, 2)}</span>
        <input id="soundVol" type="range" min="0" max="1" step="0.01" value="${state.audioVolume}">
      </div>
      <div class="row mt14">
        <button class="btn primary" id="btnPlaySound" style="flex:1">${state.audioOn ? '停止' : '播放引擎事件'}</button>
        <button class="btn ghost" id="btnStopSound">停止</button>
      </div>
      <div class="note mt8">试听使用 <span class="mono">fmodstudio.dll</span> + 随包 <span class="mono">master.bank</span>；声音从本机扬声器输出，Web 只负责控制参数。</div>
      <div class="warn mt8">def 层没有音量/音高字段，试听听到的是 bank 原始混音；要改响度/音色需要重做 FMOD bank。变速箱没有独立音效定义，换挡声在 engine / interior bank 内。</div>
    </div>
  </div>

  <div class="grid cols-2 mt14">
    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>导入自定义 bank</div></div>
      <div class="note">需要与 ATS 同版本的 FMOD Studio bank（.bank）和 .guids。导入后会复制进项目 assets，并在导出时写入追加包。</div>
      <div class="form-row mt8">
        <label class="field"><span>bank 名称（不含扩展名）</span><input id="bankName" type="text" placeholder="my_engine"></label>
        <label class="field"><span>.bank 文件</span><input id="bankFile" type="file" accept=".bank"></label>
        <label class="field"><span>.guids 文件</span><input id="guidsFile" type="file" accept=".guids"></label>
      </div>
      <button class="btn primary mt8" id="btnImportBank">导入并解析事件</button>
      <div class="note mt8">导入后，可在上方通道下拉里选择 <span class="mono">bank:名称#事件</span>，导出时自动生成 .soundref 与 .sui 映射。</div>
    </div>

    <div class="card">
      <div class="card-head"><div class="card-title"><span class="bar"></span>已导入的 bank</div>
        <span class="badge">${banks.length}</span></div>
      ${banks.length ? banks.map((b) => `
        <div class="kv"><span class="k">${esc(b.name)}</span><span class="v dim small">${(b.events || []).length} 个事件 · ${esc(b.rel)}</span></div>
      `).join('') : `<div class="empty">还没有导入自定义 bank。</div>`}
      <div class="note mt8">已导入的 bank 会在导出时复制到 <span class="mono">sound/truck/&lt;name&gt;.bank</span> 与 <span class="mono">.guids</span>。</div>
    </div>
  </div>`;
}

export function bind(root, state) {
  root.querySelector('[data-sel="engine"]')?.addEventListener('change', (e) => selectEngine(e.target.value));
  root.querySelector('[data-action="refresh-sound"]')?.addEventListener('click', async () => {
    state.engineChannels = null;
    await loadSound(state.engineKey);
    toast('声音通道已刷新');
  });

  root.querySelectorAll('[data-ch]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const channel = sel.dataset.ch;
      const val = sel.value;
      mutateProject((p) => {
        p.sound.engines[state.engineKey] = p.sound.engines[state.engineKey] || { channels: {} };
        p.sound.engines[state.engineKey].channels = p.sound.engines[state.engineKey].channels || {};
        p.sound.engines[state.engineKey].channels[channel] = val;
      });
      emit();
    });
  });

  root.querySelectorAll('[data-play-ch]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const name = btn.dataset.playCh;
      const mapped = state.project?.sound?.engines?.[state.engineKey]?.channels?.[name];
      if (mapped && mapped.startsWith('bank:')) {
        const [key, event] = mapped.slice(5).split('#');
        const bank = (state.project?.sound?.banks || []).find((b) => b.name === key);
        if (!bank) { toast('自定义 bank 不存在', 'bad'); return; }
        try {
          stopPreview(true);
          const res = await api.audioPlay({
            id: state.sourceId, bank: bank.rel, event,
            params: { rpm: state.audioRpm, load: state.audioLoad }, volume: state.audioVolume,
          });
          state.audioHandle = res.handle;
          state.audioOn = true;
          emit();
        } catch (e) { toast('试听失败：' + e.message, 'bad', 6000); }
      } else {
        await previewChannel(name, { rpm: state.audioRpm, load: state.audioLoad });
      }
    });
  });

  const rpm = root.querySelector('#soundRpm');
  const load = root.querySelector('#soundLoad');
  const vol = root.querySelector('#soundVol');
  rpm?.addEventListener('input', () => {
    state.audioRpm = num(rpm.value);
    rpm.previousElementSibling.textContent = `转速 rpm · ${fmt(state.audioRpm)}`;
    if (state.audioOn) setAudioParam({ rpm: state.audioRpm });
  });
  load?.addEventListener('input', () => {
    state.audioLoad = num(load.value);
    load.previousElementSibling.textContent = `负载 load · ${fmt(state.audioLoad, 2)}`;
    if (state.audioOn) setAudioParam({ load: state.audioLoad });
  });
  vol?.addEventListener('input', () => {
    state.audioVolume = num(vol.value);
    vol.previousElementSibling.textContent = `音量 · ${fmt(state.audioVolume, 2)}`;
    if (state.audioHandle != null) api.audioVolume(state.audioHandle, state.audioVolume).catch(() => {});
  });

  root.querySelector('#btnPlaySound')?.addEventListener('click', async () => {
    if (state.audioOn) { stopPreview(); return; }
    await previewChannel('engine', { rpm: state.audioRpm, load: state.audioLoad });
    if (state.audioOn) toast('正在试听：' + fmt(state.audioRpm) + ' rpm');
  });
  root.querySelector('#btnStopSound')?.addEventListener('click', () => stopPreview());

  root.querySelector('#btnImportBank')?.addEventListener('click', async () => {
    const name = (root.querySelector('#bankName')?.value || '').trim() || 'custom';
    const bankFile = root.querySelector('#bankFile')?.files?.[0];
    const guidsFile = root.querySelector('#guidsFile')?.files?.[0];
    if (!bankFile) { toast('请选择 .bank 文件', 'bad'); return; }
    if (!name.toLowerCase().endsWith('.bank')) { /* keep base name */ }
    try {
      const bankB64 = await b64(bankFile);
      const guidsB64 = guidsFile ? await b64(guidsFile) : '';
      const res = await api.importBank(state.project, name, bankB64, guidsB64);
      const entry = res.bank;
      mutateProject((p) => {
        p.sound.banks = (p.sound.banks || []).filter((b) => b.name !== entry.name);
        p.sound.banks.push(entry);
      });
      toast(`已导入 ${entry.name}（${(entry.events || []).length} 个事件）`);
    } catch (e) {
      toast('导入失败：' + e.message, 'bad', 7000);
    }
  });
}
