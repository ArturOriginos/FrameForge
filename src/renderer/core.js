'use strict';
/* ====== утилиты ====== */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const uid = () => Math.random().toString(36).slice(2, 9);
const pad2 = (n) => String(n).padStart(2, '0');
const round = (v, d = 2) => +Number(v).toFixed(d);

function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  let value;
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(e.style, v);
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'value') value = v;
    else if (k === 'checked') e.checked = !!v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(kid));
  if (value !== undefined) e.value = value;
  return e;
}

function fileURL(p) {
  let u = p.replace(/\\/g, '/');
  if (!u.startsWith('/')) u = '/' + u;
  return 'file://' + encodeURI(u).replace(/#/g, '%23').replace(/\?/g, '%3F');
}

function tc(t, fps) {
  fps = fps || S.proj.fps || 30;
  t = Math.max(0, t) + 1e-6;
  const f = Math.floor((t % 1) * fps);
  return [Math.floor(t / 3600), Math.floor(t / 60) % 60, Math.floor(t) % 60, f].map(pad2).join(':');
}
const fmtDur = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60), s = t % 60; return m + ':' + (s < 10 ? '0' : '') + s.toFixed(1); };
const fmtRuler = (s) => { const m = Math.floor(s / 60), r = s % 60; return m ? `${m}:${pad2(Math.floor(r))}` : (Number.isInteger(s) ? s + ' с' : s.toFixed(1) + ' с'); };

/* ====== иконки (в стиле Feather, MIT) ====== */
const ICONS = {
  file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>',
  folder: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/>',
  import: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  undo: '<polyline points="1 4 1 10 7 10"/><path d="M3.51 15a9 9 0 1 0 2.13-9.36L1 10"/>',
  redo: '<polyline points="23 4 23 10 17 10"/><path d="M20.49 15a9 9 0 1 1-2.13-9.36L23 10"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><line x1="12" y1="17" x2="12.01" y2="17"/>',
  film: '<rect x="2" y="2" width="20" height="20" rx="2.18"/><line x1="7" y1="2" x2="7" y2="22"/><line x1="17" y1="2" x2="17" y2="22"/><line x1="2" y1="12" x2="22" y2="12"/><line x1="2" y1="7" x2="7" y2="7"/><line x1="2" y1="17" x2="7" y2="17"/><line x1="17" y1="17" x2="22" y2="17"/><line x1="17" y1="7" x2="22" y2="7"/>',
  plus: '<line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3" fill="currentColor"/>',
  pause: '<rect x="6" y="4" width="4" height="16" fill="currentColor"/><rect x="14" y="4" width="4" height="16" fill="currentColor"/>',
  skipBack: '<polygon points="19 20 9 12 19 4 19 20" fill="currentColor"/><line x1="5" y1="19" x2="5" y2="5"/>',
  skipFwd: '<polygon points="5 4 15 12 5 20 5 4" fill="currentColor"/><line x1="19" y1="5" x2="19" y2="19"/>',
  stepBack: '<polyline points="15 18 9 12 15 6"/>',
  stepFwd: '<polyline points="9 18 15 12 9 6"/>',
  volume: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>',
  volumeOff: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>',
  scissors: '<circle cx="6" cy="6" r="3"/><circle cx="6" cy="18" r="3"/><line x1="20" y1="4" x2="8.12" y2="15.88"/><line x1="14.47" y1="14.48" x2="20" y2="20"/><line x1="8.12" y1="8.12" x2="12" y2="12"/>',
  trash: '<polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
  ripple: '<path d="M3 12h10"/><polyline points="9 8 13 12 9 16"/><line x1="18" y1="5" x2="18" y2="19"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  type: '<polyline points="4 7 4 4 20 4 20 7"/><line x1="9" y1="20" x2="15" y2="20"/><line x1="12" y1="4" x2="12" y2="20"/>',
  magnet: '<path d="M6 15V3h4v12a2 2 0 0 0 4 0V3h4v12a6 6 0 0 1-12 0z"/><line x1="6" y1="8" x2="10" y2="8"/><line x1="14" y1="8" x2="18" y2="8"/>',
  zoomIn: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="11" y1="8" x2="11" y2="14"/><line x1="8" y1="11" x2="14" y2="11"/>',
  zoomOut: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/><line x1="8" y1="11" x2="14" y2="11"/>',
  eye: '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/>',
  x: '<line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>',
  diamond: '<path d="M12 3l9 9-9 9-9-9z"/>',
  diamondFill: '<path d="M12 3l9 9-9 9-9-9z" fill="currentColor"/>',
  stopwatch: '<circle cx="12" cy="13" r="8"/><polyline points="12 9 12 13 14.5 15"/><line x1="9" y1="2" x2="15" y2="2"/>',
  blend: '<circle cx="9" cy="12" r="6"/><circle cx="15" cy="12" r="6"/>',
  pipette: '<circle cx="12" cy="12" r="10"/><line x1="22" y1="12" x2="18" y2="12"/><line x1="6" y1="12" x2="2" y2="12"/><line x1="12" y1="6" x2="12" y2="2"/><line x1="12" y1="22" x2="12" y2="18"/>',
};
const iconSvg = (n) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[n] || ''}</svg>`;
const hydrateIcons = (root = document) => $$('i[data-i]', root).forEach((i) => { i.innerHTML = iconSvg(i.dataset.i); });
const icon = (n) => el('i', { 'data-i': n, html: iconSvg(n) });

/* ====== проект и состояние ====== */
const defaultFx = () => ({ brightness: 0, contrast: 100, saturation: 100, hue: 0, blur: 0, sepia: 0, invert: false });
const DEFAULT_TEXT = { text: 'Ваш текст', font: 'Segoe UI', size: 9, bold: true, italic: false, color: '#ffffff', outline: 0, outlineColor: '#000000', bg: false, bgColor: '#000000', bgOpacity: 60, shadow: 'soft', align: 'center' };

function newProject() {
  return {
    name: 'Новый проект', width: 1920, height: 1080, fps: 30, bg: '#000000', media: [], clips: [],
    tracks: [
      { id: 'V3', kind: 'video', off: false }, { id: 'V2', kind: 'video', off: false }, { id: 'V1', kind: 'video', off: false },
      { id: 'A1', kind: 'audio', off: false }, { id: 'A2', kind: 'audio', off: false },
    ],
  };
}

const S = { proj: newProject(), file: null, dirty: false, sel: null, t: 0, playing: false, zoom: 90, snap: true, caps: {}, assets: { categories: [] }, libCat: 'text', open: {} };

const clipEnd = (c) => c.start + c.dur;
const getMedia = (id) => S.proj.media.find((m) => m.id === id);
const getClip = (id) => S.proj.clips.find((c) => c.id === id);
const trackOf = (id) => S.proj.tracks.find((t) => t.id === id);
const projEnd = () => S.proj.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
const isVisual = (c) => c && c.type !== 'audio';
const hasMediaSrc = (c) => c.type === 'video' || c.type === 'audio';

function baseClip(over) {
  return Object.assign({
    id: uid(), type: 'video', mediaId: null, name: '', track: 'V1', start: 0, dur: 5, in: 0, speed: 1, volume: 100, mute: false,
    fadeIn: 0, fadeOut: 0, opacity: 100, scale: 100, x: 0, y: 0, rot: 0, flipH: false, flipV: false, anim: 'none', fx: defaultFx(),
    kf: {}, kfEase: 'smooth', trans: null, chroma: defaultChroma(), stab: defaultStab(),
  }, over);
}
const defaultChroma = () => ({ on: false, color: '#00b140', sim: 40, soft: 10, spill: 0 });
const defaultStab = () => ({ on: false, strength: 50, crop: true });
/** Дополняет клипы из старых проектов новыми полями. */
function fixClip(c) {
  c.fx = { ...defaultFx(), ...(c.fx || {}) };
  c.kf = c.kf || {}; c.kfEase = c.kfEase || 'smooth';
  if (c.trans === undefined) c.trans = null;
  c.chroma = { ...defaultChroma(), ...(c.chroma || {}) };
  c.stab = { ...defaultStab(), ...(c.stab || {}) };
  return c;
}

/* ====== история (отмена / повтор) ====== */
const H = { stack: [], i: -1 };
function snap() {
  const p = S.proj;
  return JSON.stringify({ name: p.name, width: p.width, height: p.height, fps: p.fps, bg: p.bg, tracks: p.tracks, clips: p.clips });
}
function histReset() { H.stack = [snap()]; H.i = 0; }
function setDirty(v) {
  S.dirty = v;
  window.ff.setDirty(v);
  renderTopbar();
}
function commit(refresh = true) {
  const s = snap();
  if (s !== H.stack[H.i]) {
    H.stack = H.stack.slice(0, H.i + 1);
    H.stack.push(s);
    if (H.stack.length > 200) H.stack.shift();
    H.i = H.stack.length - 1;
    setDirty(true);
    scheduleAutosave();
  }
  if (refresh) refreshAll();
}
function applySnap(s) {
  Object.assign(S.proj, JSON.parse(s));
  S.proj.clips.forEach(fixClip);
  if (S.sel && !getClip(S.sel)) S.sel = null;
  Pre.resize();
  refreshAll();
}
function undo() { if (H.i > 0) { H.i--; applySnap(H.stack[H.i]); setDirty(true); scheduleAutosave(); } }
function redo() { if (H.i < H.stack.length - 1) { H.i++; applySnap(H.stack[H.i]); setDirty(true); scheduleAutosave(); } }

let asTimer = 0;
function scheduleAutosave() {
  clearTimeout(asTimer);
  asTimer = setTimeout(() => { try { localStorage.setItem('ff.autosave', JSON.stringify({ proj: S.proj, file: S.file })); } catch (e) { /* квота */ } }, 1200);
}

function refreshAll() {
  Pre.sync();
  renderTimeline();
  renderInspector();
  renderTopbar();
  Pre.draw();
  updateTimeUI();
}

function renderTopbar() {
  $('#projTitle').innerHTML = '';
  $('#projTitle').append(el('b', {}, S.proj.name), S.dirty ? ' •' : '', `  ·  ${S.proj.width}×${S.proj.height}, ${S.proj.fps} к/с`);
  document.title = `${S.proj.name}${S.dirty ? ' •' : ''} — FrameForge`;
  const b = (c) => $(`[data-cmd="${c}"]`);
  if (b('undo')) { b('undo').disabled = H.i <= 0; b('redo').disabled = H.i >= H.stack.length - 1; }
}

/* ====== уведомления и окна ====== */
function toast(msg, type = 'info', ms = 4500) {
  const t = el('div', { class: 'toast ' + type, role: 'status' }, msg);
  $('#toasts').append(t);
  setTimeout(() => t.remove(), ms);
}

function modal({ title, body, buttons = [], wide = false }) {
  const back = el('div', { class: 'backdrop' });
  const api = { close() { back.remove(); } };
  const foot = buttons.length ? el('footer', {}, buttons.map((b) => el('button', {
    class: 'btn ' + (b.cls || ''),
    onclick: async () => { const r = b.onClick ? await b.onClick(api) : undefined; if (r !== false) api.close(); },
  }, b.text))) : null;
  const box = el('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' }, el('header', {}, title), el('div', { class: 'body' }, body), foot);
  back.append(box);
  $('#modalRoot').append(back);
  api.el = box; api.body = $('.body', box);
  const first = $('button.accent, button.btn', box);
  if (first) first.focus();
  return api;
}
const confirmBox = (title, text, okText = 'Да', cls = 'accent') => new Promise((res) => {
  modal({ title, body: el('p', { style: { margin: 0 } }, text), buttons: [
    { text: 'Отмена', onClick: () => res(false) }, { text: okText, cls, onClick: () => res(true) }] });
});
