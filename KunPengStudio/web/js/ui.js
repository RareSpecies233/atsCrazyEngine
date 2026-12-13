export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

export function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

export function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }

export function fmt(v, d = 0) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  const n = Number(v);
  return n.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function fmt1(v) { return fmt(v, 1); }
export function fmt2(v) { return fmt(v, 2); }
export function round(v, d = 2) { const p = 10 ** d; return Math.round(num(v) * p) / p; }

export function pct(v) { return `${fmt(num(v) * 100, 0)}%`; }

export function debounce(fn, ms = 250) {
  let t = null;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function toast(message, type = 'ok', ms = 3200) {
  const root = document.getElementById('toasts');
  if (!root) return;
  const el = document.createElement('div');
  el.className = `toast ${type === 'bad' ? 'bad' : 'ok'}`;
  el.textContent = message;
  root.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .25s'; }, ms - 250);
  setTimeout(() => el.remove(), ms);
}

export function openModal(html, onMount) {
  const root = document.getElementById('modalRoot');
  root.innerHTML = `<div class="modal-backdrop" data-close="1"><div class="modal" role="dialog">${html}</div></div>`;
  const backdrop = root.firstElementChild;
  backdrop.addEventListener('click', (e) => {
    if (e.target.dataset.close) closeModal();
  });
  root.querySelectorAll('[data-modal-close]').forEach((b) => b.addEventListener('click', closeModal));
  if (onMount) onMount(backdrop.querySelector('.modal'));
  return backdrop.querySelector('.modal');
}

export function closeModal() {
  const root = document.getElementById('modalRoot');
  if (root) root.innerHTML = '';
}

export function copyText(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).then(() => toast('已复制到剪贴板'));
  }
  const ta = document.createElement('textarea');
  ta.value = text;
  document.body.appendChild(ta);
  ta.select();
  document.execCommand('copy');
  ta.remove();
  toast('已复制到剪贴板');
}

export function shortPath(p, n = 54) {
  const s = String(p || '');
  return s.length > n ? '…' + s.slice(-n) : s;
}

export function icon(name) {
  const paths = {
    engine: '<path d="M3 12h3l2-5 3 10 3-7 2 4h5"/>',
    gear: '<path d="M5 4v16M12 4v16M19 4v16M5 8h14M5 16h14"/>',
    chart: '<path d="M4 18 9 7l4 7 3-4 4 8H4Z"/>',
    sound: '<path d="M4 9v6h3l4 4V5L7 9H4Zm11 0a4 4 0 0 1 0 6"/>',
    chassis: '<path d="M4 15h16M6 15v3M18 15v3M8 9h8l2 6H6l2-6Z"/>',
    export: '<path d="M12 3v12m0 0 4-4m-4 4-4-4M4 17v3h16v-3"/>',
    play: '<path d="m8 5 11 7-11 7V5Z"/>',
    stop: '<path d="M6 6h12v12H6z"/>',
    save: '<path d="M5 4h11l3 3v13H5zM8 4v6h7V4M8 20v-6h8v6"/>',
    folder: '<path d="M3 7h6l2 2h10v10H3V7Z"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
    check: '<path d="m4 12 5 5L20 6"/>',
    close: '<path d="M6 6l12 12M18 6 6 18"/>',
    bolt: '<path d="M13 2 4.6 13.2H11l-1 8.8 8.4-11.2H12l1-8.8Z"/>',
    car: '<path d="M4 16h16M6 16v3M18 16v3M5 12h14l-1-5H6l-1 5Z"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z"/>',
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${paths[name] || ''}</svg>`;
}
