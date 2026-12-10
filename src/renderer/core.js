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
  folderPlus: '<path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/><line x1="12" y1="11" x2="12" y2="17"/><line x1="9" y1="14" x2="15" y2="14"/>',
  chevR: '<polyline points="9 18 15 12 9 6"/>',
  chevD: '<polyline points="6 9 12 15 18 9"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  cube: '<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/>',
  refresh: '<polyline points="23 4 23 10 17 10"/><polyline points="1 20 1 14 7 14"/><path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  shuffle: '<polyline points="16 3 21 3 21 8"/><line x1="4" y1="20" x2="21" y2="3"/><polyline points="21 16 21 21 16 21"/><line x1="15" y1="15" x2="21" y2="21"/><line x1="4" y1="4" x2="9" y2="9"/>',
  repeat: '<polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/>',
  list: '<line x1="8" y1="6" x2="21" y2="6"/><line x1="8" y1="12" x2="21" y2="12"/><line x1="8" y1="18" x2="21" y2="18"/><line x1="3" y1="6" x2="3.01" y2="6"/><line x1="3" y1="12" x2="3.01" y2="12"/><line x1="3" y1="18" x2="3.01" y2="18"/>',
  record: '<circle cx="12" cy="12" r="6" fill="currentColor"/>',
  copyKf: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  sparkles: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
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
    name: 'Новый проект', width: 1920, height: 1080, fps: 30, bg: '#000000', media: [], clips: [], folders: [],
    tracks: [
      { id: 'V3', kind: 'video', off: false }, { id: 'V2', kind: 'video', off: false }, { id: 'V1', kind: 'video', off: false },
      { id: 'A1', kind: 'audio', off: false }, { id: 'A2', kind: 'audio', off: false },
    ],
  };
}

const S = { proj: newProject(), file: null, dirty: false, sel: null, t: 0, playing: false, zoom: 90, snap: true, caps: {}, assets: { categories: [] }, libCat: 'text', open: {}, mode: 'edit', autoKey: false, kfSel: null, selFolder: null, animTab: 'in' };

const clipEnd = (c) => c.start + c.dur;
const getMedia = (id) => S.proj.media.find((m) => m.id === id);
const getClip = (id) => S.proj.clips.find((c) => c.id === id);
const trackOf = (id) => S.proj.tracks.find((t) => t.id === id);

/* ====== дорожки: добавление, удаление, проверка ====== */
const MAX_TRACKS = 16; // дорожек каждого вида
const tracksOf = (kind) => S.proj.tracks.filter((t) => t.kind === kind);
/** Видеодорожки снизу вверх (самая нижняя первой): в таком порядке клипы ложатся друг на друга. */
const videoIdsBottomUp = () => tracksOf('video').map((t) => t.id).reverse();
/** Свободное имя: V4, V5… / A3, A4… (номер больше любого, что был в проекте). */
function nextTrackId(kind) {
  const p = kind === 'video' ? 'V' : 'A', re = new RegExp('^' + p + '(\\d+)$');
  let n = 0;
  for (const id of [...S.proj.tracks.map((t) => t.id), ...S.proj.clips.map((c) => c.track)]) { const m = re.exec(id || ''); if (m) n = Math.max(n, +m[1]); }
  return p + (n + 1);
}
/** Новая видеодорожка ложится выше всех остальных, звуковая — ниже всех. */
function addTrack(kind) {
  if (tracksOf(kind).length >= MAX_TRACKS) { toast(`Больше ${MAX_TRACKS} ${kind === 'video' ? 'видеодорожек' : 'звуковых дорожек'} добавить нельзя.`, 'info'); return null; }
  const t = { id: nextTrackId(kind), kind, off: false };
  if (kind === 'video') S.proj.tracks.unshift(t); else S.proj.tracks.push(t);
  commit();
  const sc = $('#tlScroll');
  if (sc) sc.scrollTop = kind === 'video' ? 0 : sc.scrollHeight;
  return t;
}
async function removeTrack(id) {
  const t = trackOf(id);
  if (!t) return;
  if (tracksOf(t.kind).length <= 1) { toast(`Нужна хотя бы одна ${t.kind === 'video' ? 'видеодорожка' : 'звуковая дорожка'} — последнюю удалить нельзя.`, 'info', 3500); return; }
  const n = S.proj.clips.filter((c) => c.track === id).length;
  if (n && !(await confirmBox('Удалить дорожку?', `На дорожке ${id} клипов: ${n}. Они удалятся вместе с ней. Это можно отменить кнопкой «Отменить».`, 'Удалить', 'danger'))) return;
  S.proj.clips = S.proj.clips.filter((c) => c.track !== id);
  S.proj.tracks = S.proj.tracks.filter((x) => x.id !== id);
  if (S.sel && !getClip(S.sel)) S.sel = null;
  S.kfSel = null;
  commit();
}
/** Проект из файла или из истории: у каждого клипа есть своя дорожка, и есть хотя бы по одной дорожке каждого вида. */
function ensureTracks(p) {
  p.tracks = (Array.isArray(p.tracks) ? p.tracks : []).filter((t) => t && t.id && (t.kind === 'video' || t.kind === 'audio')).map((t) => ({ ...t, off: !!t.off }));
  const put = (t) => { if (t.kind === 'video') p.tracks.unshift(t); else p.tracks.push(t); };
  for (const c of p.clips || []) {
    if (c.track && !p.tracks.some((t) => t.id === c.track)) put({ id: c.track, kind: c.type === 'audio' ? 'audio' : 'video', off: false });
  }
  if (!p.tracks.some((t) => t.kind === 'video')) put({ id: 'V1', kind: 'video', off: false });
  if (!p.tracks.some((t) => t.kind === 'audio')) put({ id: 'A1', kind: 'audio', off: false });
}
const projEnd = () => S.proj.clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
const isVisual = (c) => c && c.type !== 'audio';
const canTrans = (c) => isVisual(c) && c.type !== 'model3d';

/* папки со слоями */
const getFolder = (id) => S.proj.folders.find((f) => f.id === id);
/** Папка (или любая из её родительских) скрыта глазком. */
function folderHidden(id) {
  for (let g = 0, f = getFolder(id); f && g < 50; f = getFolder(f.parent), g++) if (f.off) return true;
  return false;
}
const clipHidden = (c) => !!c.hidden || (!!c.folder && folderHidden(c.folder));
const hasMediaSrc = (c) => c.type === 'video' || c.type === 'audio';

function baseClip(over) {
  return Object.assign({
    id: uid(), type: 'video', mediaId: null, name: '', track: 'V1', start: 0, dur: 5, in: 0, speed: 1, volume: 100, mute: false,
    fadeIn: 0, fadeOut: 0, opacity: 100, scale: 100, x: 0, y: 0, rot: 0, z: 0, rotX: 0, rotY: 0, flipH: false, flipV: false, anim: 'none', animIn: null, animOut: null, animLoop: null, fx: defaultFx(),
    folder: null, hidden: false,
    kf: {}, kfEase: 'smooth', trans: null, chroma: defaultChroma(), stab: defaultStab(),
  }, over);
}
const defaultModel = () => ({ anim: undefined, animSpeed: 1, loop: true, spin: 0, fov: 30, light: 100 });
const defaultChroma = () => ({ on: false, color: '#00b140', sim: 40, soft: 10, spill: 0 });
const defaultStab = () => ({ on: false, strength: 50, crop: true });
/** Дополняет клипы из старых проектов новыми полями. */
function fixClip(c) {
  Shared.migrateClip(c);
  for (const k of ['z', 'rotX', 'rotY']) if (c[k] === undefined) c[k] = 0;
  if (c.folder === undefined) c.folder = null;
  c.hidden = !!c.hidden;
  for (const k of ['animIn', 'animOut', 'animLoop']) if (c[k] === undefined) c[k] = null;
  if (c.type === 'model3d') c.model = { ...defaultModel(), ...(c.model || {}) };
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
  return JSON.stringify({ name: p.name, width: p.width, height: p.height, fps: p.fps, bg: p.bg, tracks: p.tracks, clips: p.clips, folders: p.folders });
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
  ensureTracks(S.proj);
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
  renderLayers();
  updateAnimToolbar();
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

/** Контекстное меню. Пункты: {label, onClick, checked, disabled, danger} | {sep:true} | {head:'Заголовок'} | {row:[{label,onClick,checked,title}]} */
function ctxMenu(x, y, items) {
  $$('.ctx').forEach((n) => n.remove());
  const m = el('div', { class: 'ctx', role: 'menu' });
  const close = () => { m.remove(); document.removeEventListener('mousedown', away, true); document.removeEventListener('keydown', key, true); window.removeEventListener('blur', close); };
  const away = (e) => { if (!m.contains(e.target)) close(); };
  const key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  for (const it of items.filter(Boolean)) {
    if (it.sep) m.append(el('div', { class: 'ctx-sep' }));
    else if (it.head) m.append(el('div', { class: 'ctx-head' }, it.head));
    else if (it.row) m.append(el('div', { class: 'ctx-row' }, it.lead ? el('span', { class: 'ctx-lead' }, it.lead) : null, it.row.map((b) => el('button', { class: b.checked ? 'on' : '', title: b.title || '', onclick: () => { close(); b.onClick(); } }, b.label))));
    else m.append(el('button', { class: 'ctx-item' + (it.danger ? ' danger' : '') + (it.checked ? ' on' : ''), disabled: it.disabled, onclick: () => { close(); it.onClick && it.onClick(); } }, el('span', { class: 'ck' }, it.checked ? '✓' : ''), it.label));
  }
  document.body.append(m);
  const r = m.getBoundingClientRect();
  m.style.left = Math.max(4, Math.min(x, window.innerWidth - r.width - 4)) + 'px';
  m.style.top = Math.max(4, Math.min(y, window.innerHeight - r.height - 4)) + 'px';
  setTimeout(() => { document.addEventListener('mousedown', away, true); document.addEventListener('keydown', key, true); window.addEventListener('blur', close); }, 0);
  return { close };
}

/** Окно с одной строкой ввода. Возвращает введённый текст или null. */
function promptBox(title, label, value = '', okText = 'Готово') {
  return new Promise((res) => {
    const inp = el('input', { type: 'text', value, maxlength: 80, style: { width: '100%' } });
    const done = (v) => { api.close(); res(v); };
    const api = modal({
      title, body: [el('label', { class: 'dim' }, label), inp],
      buttons: [{ text: 'Отмена', onClick: () => { res(null); } }, { text: okText, cls: 'accent', onClick: () => { const v = inp.value.trim(); if (!v) { inp.focus(); return false; } res(v); } }],
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const v = inp.value.trim(); if (v) done(v); } });
    setTimeout(() => { inp.focus(); inp.select(); }, 30);
  });
}
