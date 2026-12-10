'use strict';
const HEAD = 168;
const zoomToSlider = (z) => (Math.log(z / 6) / Math.log(500 / 6)) * 100;
const sliderToZoom = (v) => 6 * Math.pow(500 / 6, v / 100);

/* ====== размещение клипов ====== */
const overlaps = (o, start, dur) => start < clipEnd(o) - 1e-4 && start + dur > o.start + 1e-4;
const isFree = (trackId, start, dur, ignoreId) => !S.proj.clips.some((o) => o.track === trackId && o.id !== ignoreId && overlaps(o, start, dur));
const trackEnd = (id) => S.proj.clips.filter((c) => c.track === id).reduce((m, c) => Math.max(m, clipEnd(c)), 0);

function pickTrack(kind, start, dur, high) {
  // видео — снизу вверх (V1, V2…); «высокие» клипы (текст, 3D) сначала пробуют дорожки выше самой нижней
  const vids = videoIdsBottomUp();
  const order = kind === 'audio' ? tracksOf('audio').map((t) => t.id) : high && vids.length > 1 ? [...vids.slice(1), vids[0]] : vids;
  for (const id of order) if (isFree(id, start, dur)) return { track: id, start };
  return { track: order[0], start: trackEnd(order[0]) };
}

function addMediaClip(media, { track, start, high, props } = {}) {
  const kind = media.kind === 'audio' ? 'audio' : 'video';
  const e3 = media.kind === 'model' && M3D.cache.get(media.path);
  const an = e3 && e3.model && e3.model.anims[0];
  const dur = (props && props.dur) || (media.kind === 'image' ? 5 : media.kind === 'model' ? (an && an.dur > 0.5 ? clamp(Math.ceil(an.dur), 2, 20) : media.dur) : media.dur);
  start = start ?? S.t;
  const tr = track && trackOf(track) && trackOf(track).kind === kind && isFree(track, start, dur) ? { track, start } : pickTrack(kind, start, dur, high);
  const c = baseClip({ type: media.kind === 'model' ? 'model3d' : media.kind, mediaId: media.id, name: (props && props.name) || media.name, dur, track: tr.track, start: tr.start });
  if (props && props.scale) c.scale = props.scale;
  if (c.type === 'model3d') fixClip(c);
  S.proj.clips.push(c);
  S.sel = c.id;
  commit();
  return c;
}

function addTextClip(item, start, track) {
  const p = { ...DEFAULT_TEXT, ...((item && item.props) || {}) };
  const dur = (item && item.dur) || 4;
  start = start ?? S.t;
  const tr = track && trackOf(track) && trackOf(track).kind === 'video' && isFree(track, start, dur) ? { track, start } : pickTrack('video', start, dur, true);
  const c = baseClip({ type: 'text', name: (item && item.name) || 'Текст', dur, track: tr.track, start: tr.start, text: p, x: (item && item.transform && item.transform.x) || 0, y: (item && item.transform && item.transform.y) || 0 });
  S.proj.clips.push(c);
  S.sel = c.id;
  commit();
  return c;
}

function clipMaxDur(c) {
  if (!hasMediaSrc(c)) return Infinity;
  const m = getMedia(c.mediaId);
  return m ? (m.dur - c.in) / c.speed : Infinity;
}

/* ====== отрисовка ====== */
function renderTimeline() {
  const content = $('#tlContent'), rows = $('#tlRows'), ruler = $('#tlRuler');
  const total = Math.max(30, projEnd() + 20), W = total * S.zoom;
  content.style.width = HEAD + W + 'px';
  ruler.innerHTML = '';
  const rb = el('div', { class: 'rbody', style: { width: W + 'px', height: '25px' } });
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800];
  const step = steps.find((s) => s * S.zoom >= 84) || 1800;
  for (let s = 0; s <= total; s += step / 5) {
    const major = Math.abs(s / step - Math.round(s / step)) < 1e-6;
    rb.append(el('div', { class: 'tick' + (major ? '' : ' minor'), style: { left: s * S.zoom + 'px' } }, major ? el('span', {}, fmtRuler(Math.round(s * 100) / 100)) : null));
  }
  ruler.append(el('div', { class: 'corner' }), rb);

  rows.innerHTML = '';
  $('#timeline').classList.toggle('mode-anim', S.mode === 'anim');
  if (S.mode === 'anim') { renderAnimRows(rows, W); updatePlayhead(); return; }
  const lastVideo = tracksOf('video').slice(-1)[0];
  for (const tr of S.proj.tracks) {
    const lane = el('div', { class: 'lane', style: { width: W + 'px' }, 'data-track': tr.id });
    bindLane(lane, tr);
    for (const c of S.proj.clips) if (c.track === tr.id) lane.append(clipEl(c));
    if (tr.kind === 'video') for (const m of transitionMarks(tr.id)) lane.append(m);
    const btn = el('button', {
      class: 'tbtn', title: tr.kind === 'video' ? (tr.off ? 'Показать дорожку' : 'Скрыть дорожку (картинка и звук)') : (tr.off ? 'Включить звук дорожки' : 'Выключить звук дорожки'),
      onclick: () => { tr.off = !tr.off; commit(); },
    }, icon(tr.kind === 'video' ? (tr.off ? 'eyeOff' : 'eye') : (tr.off ? 'volumeOff' : 'volume')));
    const del = el('button', {
      class: 'tbtn tdel', title: tracksOf(tr.kind).length <= 1 ? 'Последнюю дорожку удалить нельзя' : `Удалить дорожку ${tr.id}`,
      onclick: () => removeTrack(tr.id),
    }, icon('x'));
    rows.append(el('div', { class: `trow ${tr.kind}${tr.off ? ' off' : ''}${tr === lastVideo ? ' vlast' : ''}` },
      el('div', { class: 'thead' }, el('b', {}, tr.id), el('span', { class: 'tname' }, tr.kind === 'video' ? 'Видео' : 'Звук'), btn, del), lane));
  }
  updatePlayhead();
}


/** Маркеры на стыках клипов: готовый переход или «+» для быстрого добавления. */
function transitionMarks(trackId) {
  const clips = S.proj.clips, info = Shared.layout(clips.filter((c) => !isOff(c))), out = [];
  for (const B of clips) {
    if (B.track !== trackId || !canTrans(B)) continue;
    const A = Shared.adjacentPrev(clips, B);
    if (!A) continue;
    const tin = info.get(B.id) && info.get(B.id).tin;
    if (tin) {
      const tt = Shared.TRANS_BY_ID[tin.id];
      out.push(el('div', {
        class: 'tmark', title: `${tt.name} · ${round(tin.d, 1)} с — клик, чтобы изменить`,
        style: { left: tin.t0 * S.zoom + 'px', width: Math.max(18, tin.d * S.zoom) + 'px' },
      }, el('div', { class: 'hit', onmousedown: (e) => { e.stopPropagation(); S.sel = B.id; S.open.trans = true; renderTimeline(); renderInspector(); } }, icon('blend'))));
    } else if (!B.trans) {
      out.push(el('div', {
        class: 'cutmark', title: 'Добавить переход между клипами',
        style: { left: B.start * S.zoom - 10 + 'px' },
        onmousedown: (e) => { e.stopPropagation(); S.sel = B.id; applyTransition('fade', 1); },
      }, icon('plus')));
    }
  }
  return out;
}

/** Ставит переход на стык: выбранного клипа с соседом, либо ближайший к точке atTime / указателю. */
function applyTransition(type, dur = 1, atTime) {
  const clips = S.proj.clips;
  const cuts = clips.filter((b) => canTrans(b) && Shared.adjacentPrev(clips, b));
  let B = null;
  const nearestTo = (t) => {
    let best = Infinity, r = null;
    for (const b of cuts) { const d = Math.abs(b.start - t); if (d < best) { best = d; r = b; } }
    return best < 2 ? r : null;
  };
  if (atTime != null) B = nearestTo(atTime);
  else {
    const c = getClip(S.sel);
    if (c && canTrans(c)) B = Shared.adjacentPrev(clips, c) ? c : Shared.adjacentNext(clips, c);
    if (!B && !c) B = nearestTo(S.t);
  }
  if (!B) { toast('Для перехода нужны два клипа вплотную друг к другу на одной дорожке. Выберите один из них и повторите.', 'info', 6500); return; }
  const A = Shared.adjacentPrev(clips, B);
  B.trans = { type, dur: Math.min(dur, round(Shared.maxTransDur(A, B), 1)) };
  S.sel = B.id; S.open.trans = true;
  commit();
}

function clipLabel(c) {
  const base = c.type === 'text' && !c.userName ? (c.text.text || '').split('\n')[0] || 'Текст' : c.name;
  return base + (c.speed !== 1 ? `  ${round(c.speed, 2)}×` : '') + (c.chroma && c.chroma.on ? '  · хромакей' : '') + (c.stab && c.stab.on ? '  · стаб.' : '');
}

function clipEl(c) {
  const m = c.mediaId ? getMedia(c.mediaId) : null;
  const fcol = c.folder && getFolder(c.folder) ? getFolder(c.folder).color : null;
  const e = el('div', { class: `clip t-${c.type}${c.id === S.sel ? ' sel' : ''}${clipHidden(c) ? ' hid' : ''}${inSelFolder(c) ? ' infolder' : ''}${fcol ? ' infold' : ''}`, 'data-id': c.id, title: clipLabel(c) + (fcol ? '\nПапка: ' + getFolder(c.folder).name : '') });
  if (fcol) e.style.setProperty('--fc', fcol);
  e.style.left = c.start * S.zoom + 'px';
  e.style.width = Math.max(4, c.dur * S.zoom) + 'px';
  if (m && m.thumb && c.type !== 'audio') e.append(el('div', { class: 'thumbs', style: { backgroundImage: `url(${m.thumb})` } }));
  if (c.type === 'audio' && m && m.peaks && m.peaks.length) {
    const cv = el('canvas', { class: 'wave' });
    drawWave(cv, c, m);
    e.append(cv);
  }
  if (c.fadeIn > 0) e.append(el('div', { class: 'fade fi', style: { width: Math.min(c.fadeIn * S.zoom, c.dur * S.zoom) + 'px' } }));
  if (c.fadeOut > 0) e.append(el('div', { class: 'fade fo', style: { width: Math.min(c.fadeOut * S.zoom, c.dur * S.zoom) + 'px' } }));
  clipKeyMarks(c, e);
  e.append(el('div', { class: 'lbl' }, clipLabel(c)), el('div', { class: 'handle l' }), el('div', { class: 'handle r' }));
  e.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    startDrag(ev, c.id, ev.target.classList.contains('handle') ? (ev.target.classList.contains('l') ? 'trimL' : 'trimR') : 'move');
  });
  // готовую анимацию из библиотеки можно бросить прямо на клип
  e.addEventListener('dragover', (ev) => { if (!ev.dataTransfer.types.includes('Files')) { ev.preventDefault(); e.classList.add('dropanim'); } });
  e.addEventListener('dragleave', () => e.classList.remove('dropanim'));
  e.addEventListener('drop', (ev) => {
    e.classList.remove('dropanim');
    let d; try { d = JSON.parse(ev.dataTransfer.getData('text/plain')); } catch (er) { return; }
    if (!d || d.t !== 'anim') return;
    ev.preventDefault(); ev.stopPropagation();
    S.sel = c.id; S.selFolder = null; renderInspector();
    if (d.id !== 'none' && d.kind === 'mine') return;
    applyPreset(d.kind, d.id);
  });
  return e;
}

function drawWave(cv, c, m) {
  const w = Math.min(8000, Math.max(8, Math.ceil(c.dur * S.zoom))), h = 26;
  cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = 'rgba(255,255,255,.75)';
  const span = c.dur * c.speed;
  for (let x = 0; x < w; x += 2) {
    const s0 = c.in + (x / w) * span, s1 = c.in + ((x + 2) / w) * span;
    let mx = 0;
    for (let b = Math.floor(s0 * 10); b <= Math.floor(s1 * 10) && b < m.peaks.length; b++) mx = Math.max(mx, m.peaks[b]);
    const bh = Math.max(1, (mx / 100) * h);
    g.fillRect(x, (h - bh) / 2, 1.4, bh);
  }
}

function updatePlayhead() { $('#playhead').style.left = HEAD + S.t * S.zoom + 'px'; }
let inspTimer = 0;
const selHasKf = () => { const c = getClip(S.sel); return !!c && Object.keys(c.kf || {}).length > 0; };
function refreshInspectorSoon() {
  if (inspTimer) return;
  inspTimer = requestAnimationFrame(() => { inspTimer = 0; renderInspector(); });
}
function updateTimeUI() {
  if (!S.playing && selHasKf()) refreshInspectorSoon();
  updateAnimToolbar(); updateAnimValues();
  $('#tcNow').textContent = tc(S.t);
  $('#tcEnd').textContent = '/ ' + tc(projEnd());
  updatePlayhead();
  if (S.playing) {
    const sc = $('#tlScroll'), x = HEAD + S.t * S.zoom;
    if (x > sc.scrollLeft + sc.clientWidth - 30 || x < sc.scrollLeft + HEAD) sc.scrollLeft = Math.max(0, x - HEAD - 80);
  }
}
function updateTransportUI() { $('#btnPlay').innerHTML = ''; $('#btnPlay').append(icon(S.playing ? 'pause' : 'play')); }

/* ====== перетаскивание / обрезка ====== */
function snapPoints(excludeId) {
  const pts = [0, S.t];
  for (const o of S.proj.clips) if (o.id !== excludeId) pts.push(o.start, clipEnd(o));
  return pts;
}
function nearest(v, pts) {
  const thr = 9 / S.zoom;
  let best = null, bd = thr;
  for (const p of pts) { const d = Math.abs(p - v); if (d < bd) { bd = d; best = p; } }
  return best;
}
function laneAtY(y) {
  return $$('.trow').find((r) => { const b = r.getBoundingClientRect(); return y >= b.top && y < b.bottom; });
}

function startDrag(ev, id, mode) {
  ev.preventDefault();
  const c = getClip(id);
  if (!c) return;
  S.sel = id; S.selFolder = null; S.kfSel = null; renderLayers(); updateAnimToolbar();
  $$('.clip.sel').forEach((n) => n.classList.remove('sel'));
  const node = ev.currentTarget;
  node.classList.add('sel');
  renderInspector();
  const orig = { start: c.start, dur: c.dur, in: c.in, track: c.track, kf: JSON.stringify(c.kf || {}) };
  const x0 = ev.clientX, y0 = ev.clientY;
  const mediaBased = hasMediaSrc(c);
  const others = S.proj.clips.filter((o) => o.track === c.track && o.id !== c.id);
  const prevEnd = others.filter((o) => clipEnd(o) <= orig.start + 1e-4).reduce((m, o) => Math.max(m, clipEnd(o)), 0);
  const nextStart = others.filter((o) => o.start >= clipEnd({ start: orig.start, dur: orig.dur }) - 1e-4).reduce((m, o) => Math.min(m, o.start), Infinity);
  const pts = snapPoints(id);
  let moved = false;

  const paint = () => { node.style.left = c.start * S.zoom + 'px'; node.style.width = Math.max(4, c.dur * S.zoom) + 'px'; };
  const mv = (e) => {
    if (!moved && Math.abs(e.clientX - x0) < 3 && Math.abs(e.clientY - y0) < 3) return;
    moved = true;
    const dx = (e.clientX - x0) / S.zoom, free = S.snap && !e.altKey;
    if (mode === 'move') {
      let ns = Math.max(0, orig.start + dx);
      if (free) {
        const a = nearest(ns, pts), b = nearest(ns + c.dur, pts);
        const da = a == null ? Infinity : Math.abs(a - ns), db = b == null ? Infinity : Math.abs(b - (ns + c.dur));
        if (a != null && da <= db) ns = a; else if (b != null) ns = b - c.dur;
      }
      c.start = Math.max(0, ns);
      const row = laneAtY(e.clientY);
      if (row) {
        const tid = $('.lane', row).dataset.track;
        if (trackOf(tid).kind === trackOf(orig.track).kind && tid !== c.track) { c.track = tid; $('.lane', row).append(node); }
      }
    } else if (mode === 'trimL') {
      let ns = orig.start + dx;
      if (free) { const a = nearest(ns, pts); if (a != null) ns = a; }
      let d = ns - orig.start;
      d = Math.max(d, prevEnd - orig.start, -orig.start);
      if (mediaBased) d = Math.max(d, -orig.in / c.speed);
      d = Math.min(d, orig.dur - 0.1);
      c.start = orig.start + d; c.dur = orig.dur - d;
      if (mediaBased) c.in = Math.max(0, orig.in + d * c.speed);
      c.kf = JSON.parse(orig.kf); Shared.kfShift(c, -d);
    } else {
      let ne = orig.start + orig.dur + dx;
      if (free) { const a = nearest(ne, pts); if (a != null) ne = a; }
      let nd = ne - orig.start;
      nd = Math.min(nd, nextStart - orig.start, clipMaxDurFrom(c, orig));
      c.dur = Math.max(0.1, nd);
    }
    paint();
  };
  const up = () => {
    document.removeEventListener('mousemove', mv);
    document.removeEventListener('mouseup', up);
    if (!moved) return;
    if (mode === 'move' && !placeNoOverlap(c)) { c.start = orig.start; c.track = orig.track; toast('Здесь нет свободного места — клип возвращён.', 'warn'); }
    commit();
  };
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', up);
}
function clipMaxDurFrom(c, orig) {
  if (!hasMediaSrc(c)) return Infinity;
  const m = getMedia(c.mediaId);
  return m ? (m.dur - c.in) / c.speed : Infinity;
}

/** Сдвигает клип так, чтобы он не перекрывал соседей на своей дорожке. */
function placeNoOverlap(c) {
  const others = S.proj.clips.filter((o) => o.track === c.track && o.id !== c.id);
  for (let guard = 0; guard < 30; guard++) {
    const o = others.find((x) => overlaps(x, c.start, c.dur));
    if (!o) return true;
    const before = o.start - c.dur;
    if (c.start + c.dur / 2 < o.start + o.dur / 2 && before >= 0 && !others.some((x) => x !== o && overlaps(x, before, c.dur))) c.start = before;
    else c.start = clipEnd(o);
  }
  return false;
}

/* ====== дорожки: клики, сброс файлов, перетаскивание из библиотек ====== */
function timeAtX(clientX) {
  const r = $('#tlContent').getBoundingClientRect();
  return Math.max(0, (clientX - r.left - HEAD) / S.zoom);
}
function bindLane(lane, tr) {
  lane.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0) return;
    S.sel = null; S.selFolder = null; renderTimeline(); renderInspector(); renderLayers(); updateAnimToolbar();
    scrub(ev);
  });
  lane.addEventListener('dragover', (ev) => { ev.preventDefault(); lane.classList.add('drop'); });
  lane.addEventListener('dragleave', () => lane.classList.remove('drop'));
  lane.addEventListener('drop', async (ev) => {
    ev.preventDefault(); ev.stopPropagation();
    lane.classList.remove('drop');
    const start = timeAtX(ev.clientX);
    if (ev.dataTransfer.files && ev.dataTransfer.files.length) {
      const added = await importPaths([...ev.dataTransfer.files].map((f) => window.ff.pathForFile(f)));
      let at = start;
      for (const m of added) { const c = addMediaClip(m, { track: tr.id, start: at }); at = clipEnd(c); }
      return;
    }
    let d; try { d = JSON.parse(ev.dataTransfer.getData('text/plain')); } catch (e) { return; }
    if (d.t === 'media') { const m = getMedia(d.id); if (m) addMediaClip(m, { track: tr.id, start }); }
    else if (d.t === 'asset') addAsset(d.cat, d.i, { track: tr.id, start });
  });
}

function scrub(ev) {
  if (S.playing) Pre.pause();
  Pre.seek(timeAtX(ev.clientX));
  const mv = (e) => Pre.seek(timeAtX(e.clientX));
  const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
  document.addEventListener('mousemove', mv);
  document.addEventListener('mouseup', up);
}

function setZoom(z, anchorX) {
  const sc = $('#tlScroll'), r = $('#tlContent').getBoundingClientRect();
  z = clamp(z, 6, 500);
  const ax = anchorX ?? r.left + HEAD + S.t * S.zoom;
  const tA = (ax - r.left - HEAD) / S.zoom, off = ax - sc.getBoundingClientRect().left;
  S.zoom = z;
  renderTimeline();
  sc.scrollLeft = Math.max(0, HEAD + tA * z - off);
  $('#zoomRange').value = zoomToSlider(z);
}

/* ====== операции редактирования ====== */
function splitAt(t) {
  const sel = getClip(S.sel);
  const inside = (c) => t > c.start + 0.04 && t < clipEnd(c) - 0.04;
  const targets = sel && inside(sel) ? [sel] : S.proj.clips.filter((c) => inside(c) && !isOff(c));
  if (!targets.length) { toast('Поставьте красный указатель внутрь клипа и нажмите «Разрезать» (S).', 'info'); return; }
  for (const c of targets) {
    const d = t - c.start, b = JSON.parse(JSON.stringify(c));
    b.id = uid(); b.start = t; b.dur = c.dur - d; b.fadeIn = 0; b.trans = null; b.animIn = null; c.animOut = null;
    b.kf = Shared.kfSplit(c, d);
    if (hasMediaSrc(c)) b.in = c.in + d * c.speed;
    c.dur = d; c.fadeOut = 0;
    S.proj.clips.push(b);
    if (c.id === S.sel) S.sel = b.id;
  }
  commit();
}

function deleteSel(ripple) {
  const c = getClip(S.sel);
  if (!c) { toast('Сначала выберите клип на таймлайне.', 'info'); return; }
  S.proj.clips = S.proj.clips.filter((x) => x.id !== c.id);
  S.kfSel = null;
  if (ripple) for (const o of S.proj.clips) if (o.track === c.track && o.start >= clipEnd(c) - 1e-4) o.start = Math.max(0, o.start - c.dur);
  S.sel = null;
  commit();
}

function duplicateSel() {
  const c = getClip(S.sel);
  if (!c) { toast('Сначала выберите клип на таймлайне.', 'info'); return; }
  const d = JSON.parse(JSON.stringify(c));
  d.id = uid();
  d.start = clipEnd(c);
  if (!isFree(c.track, d.start, d.dur)) {
    const kind = trackOf(c.track).kind;
    const t = pickTrack(kind, d.start, d.dur, c.track !== videoIdsBottomUp()[0]);
    d.track = t.track; d.start = t.start;
  }
  S.proj.clips.push(d);
  S.sel = d.id;
  commit();
}

/** Меняет скорость клипа: длительность на таймлайне пересчитывается. */
function setSpeed(c, v) {
  const span = c.dur * c.speed;
  let nd = span / v;
  nd = Math.min(nd, hasMediaSrc(c) ? (getMedia(c.mediaId).dur - c.in) / v : Infinity);
  const next = S.proj.clips.filter((o) => o.track === c.track && o.id !== c.id && o.start >= clipEnd(c) - 1e-4).reduce((m, o) => Math.min(m, o.start), Infinity);
  if (nd > next - c.start) { nd = next - c.start; if (nd < 0.1) { toast('Не хватает места справа — освободите место или перенесите клип.', 'warn'); return false; } }
  Shared.kfScale(c, nd / c.dur);
  c.speed = v; c.dur = nd;
  return true;
}
