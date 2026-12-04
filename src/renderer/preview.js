'use strict';
/* ====== общие функции отрисовки (предпросмотр и экспорт текста) ====== */
const ANIM_DUR = Shared.ANIM_DUR; // длительность «въезда» клипа, сек

function roundRect(g, x, y, w, h, r) {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r);
  g.closePath();
}
function hexA(hex, a) {
  const h = String(hex).replace('#', '');
  return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
}

/** Рисует текстовый клип на прозрачном холсте W×H (центрируется по кадру). */
function renderTextCanvas(tx, W, H) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  let px = (tx.size / 100) * H;
  const lines = String(tx.text || '').split('\n');
  const fontOf = (p) => `${tx.italic ? 'italic ' : ''}${tx.bold ? '700' : '400'} ${p}px "${tx.font}", sans-serif`;
  g.font = fontOf(px);
  let widths = lines.map((l) => g.measureText(l || ' ').width);
  let maxW = Math.max(...widths, 1);
  let padX = tx.bg ? px * 0.45 : 0, padY = tx.bg ? px * 0.25 : 0;
  if (maxW + padX * 2 > W * 0.94) { // не даём тексту вылезти за кадр
    const k = (W * 0.94) / (maxW + padX * 2);
    px *= k; padX *= k; padY *= k; maxW *= k; widths = widths.map((w) => w * k);
    g.font = fontOf(px);
  }
  const lh = px * 1.22, blockH = lh * lines.length;
  const x0 = W / 2 - maxW / 2, y0 = H / 2 - blockH / 2;
  if (tx.bg) { g.fillStyle = hexA(tx.bgColor, tx.bgOpacity / 100); roundRect(g, x0 - padX, y0 - padY, maxW + padX * 2, blockH + padY * 2, px * 0.18); g.fill(); }
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  lines.forEach((l, i) => {
    const w = widths[i];
    const x = tx.align === 'left' ? x0 : tx.align === 'right' ? x0 + maxW - w : W / 2 - w / 2;
    const y = y0 + lh * (i + 0.5);
    g.save();
    if (tx.shadow === 'soft') { g.shadowColor = 'rgba(0,0,0,.65)'; g.shadowBlur = px * 0.12; g.shadowOffsetY = px * 0.05; }
    if (tx.shadow === 'glow') { g.shadowColor = tx.color; g.shadowBlur = px * 0.35; }
    if (tx.outline > 0) { g.lineWidth = px * (tx.outline / 100) * 2; g.strokeStyle = tx.outlineColor; g.strokeText(l, x, y); }
    g.fillStyle = tx.color;
    g.fillText(l, x, y);
    if (tx.shadow === 'glow') g.fillText(l, x, y);
    g.restore();
  });
  return cv;
}

const layoutNow = () => Shared.layout(S.proj.clips.filter((c) => !isOff(c)));
const fadeFactor = (c, t, inf) => {
  const fiD = inf ? inf.fadeIn : c.fadeIn, foD = inf ? inf.fadeOut : c.fadeOut;
  const fi = fiD > 0 ? clamp((t - c.start) / fiD, 0, 1) : 1;
  const fo = foD > 0 ? clamp((clipEnd(c) - t) / foD, 0, 1) : 1;
  return fi * fo;
};

/** Состояние слоя в момент t: ключевые кадры + «въезд» + переходы (та же математика, что в ffmpeg.js). */
function clipState(c, t, inf) {
  const tl = t - c.start, v = (p) => Shared.kfValue(c, p, tl);
  const s = { scale: v('scale') / 100, x: v('x'), y: v('y'), rot: v('rot'), alpha: clamp(v('opacity') / 100, 0, 1) * fadeFactor(c, t, inf), dx: 0, dy: 0 };
  if (c.anim && c.anim !== 'none') {
    const p = clamp((t - c.start) / ANIM_DUR, 0, 1), q = (1 - p) * (1 - p);
    if (c.anim === 'slideL') s.dx -= q; else if (c.anim === 'slideR') s.dx += q;
    else if (c.anim === 'slideU') s.dy -= q; else if (c.anim === 'slideD') s.dy += q;
  }
  const tin = inf && inf.tin, tout = inf && inf.tout;
  if (tin) {
    const p = clamp((t - tin.t0) / tin.d, 0, 1), q = Shared.easeOut(p);
    if (tin.kind === 'fade') s.alpha *= p;
    else if (tin.kind === 'slide' || tin.kind === 'push') { s.dx += tin.dx * q; s.dy += tin.dy * q; }
  }
  if (tout && tout.kind === 'push') {
    const q = Shared.easeOut(clamp((t - tout.t0) / tout.d, 0, 1));
    s.dx += -tout.dx * (1 - q); s.dy += -tout.dy * (1 - q);
  }
  return s;
}

/* Хромакей в предпросмотре: SVG-фильтр, который считает прозрачность по «цветности» пикселя
   (читать пиксели видео из file:// нельзя, а SVG-фильтр можно). Это приближение — итог смотрите в экспорте. */
const Chroma = {
  cache: new Map(),
  id(c) {
    const k = c.chroma;
    if (!k || !k.on || c.type === 'text') return null;
    const key = [k.color, k.sim, k.soft].join('|'), id = 'ck-' + c.id;
    if (this.cache.get(id) !== key) { this.write(id, k); this.cache.set(id, key); }
    return id;
  },
  write(id, k) {
    const h = String(k.color).replace('#', '');
    const r = parseInt(h.slice(0, 2), 16) / 255, g = parseInt(h.slice(2, 4), 16) / 255, b = parseInt(h.slice(4, 6), 16) / 255;
    const m = (r + g + b) / 3;
    let kr = r - m, kg = g - m, kb = b - m, len = Math.hypot(kr, kg, kb);
    if (len < 0.08) { kr = -1 / 3; kg = 2 / 3; kb = -1 / 3; len = Math.hypot(kr, kg, kb); }
    const ur = kr / len, ug = kg / len, ub = kb / len;
    const tol = 0.05 + (k.sim / 100) * 0.75, soft = 0.02 + (k.soft / 100) * 0.4, hi = 1 - tol;
    const f = (v) => v.toFixed(5), kk = 1 / (soft * len);
    const old = document.getElementById(id);
    if (old) old.remove();
    $('#svgDefs').insertAdjacentHTML('beforeend', `<filter id="${id}" color-interpolation-filters="sRGB" x="0" y="0" width="100%" height="100%"><feColorMatrix type="matrix" values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  ${f(-ur * kk)} ${f(-ug * kk)} ${f(-ub * kk)} 0 ${f(hi / soft)}"/></filter>`);
  },
};

function filterString(c, k) {
  const fx = c.fx || {}, f = [];
  const ck = Chroma.id(c);
  if (ck) f.push(`url(#${ck})`);
  if (fx.brightness) f.push(`brightness(${1 + fx.brightness / 100})`);
  if (fx.contrast !== undefined && fx.contrast !== 100) f.push(`contrast(${fx.contrast / 100})`);
  if (fx.saturation !== undefined && fx.saturation !== 100) f.push(`saturate(${fx.saturation / 100})`);
  if (fx.hue) f.push(`hue-rotate(${fx.hue}deg)`);
  if (fx.sepia) f.push(`sepia(${fx.sepia / 100})`);
  if (fx.invert) f.push('invert(1)');
  if (fx.blur) f.push(`blur(${fx.blur * k}px)`);
  return f.length ? f.join(' ') : 'none';
}

function drawLayer(g, src, sw, sh, c, st, W, H) {
  const fit = Math.min(W / sw, H / sh);
  const dw = sw * fit * st.scale, dh = sh * fit * st.scale;
  const cx = W / 2 + (st.x / 100 + st.dx) * W, cy = H / 2 + (st.y / 100 + st.dy) * H;
  g.save();
  g.globalAlpha = st.alpha;
  g.filter = filterString(c, W / S.proj.width);
  g.translate(cx, cy);
  if (st.rot) g.rotate((st.rot * Math.PI) / 180);
  g.scale(c.flipH ? -1 : 1, c.flipV ? -1 : 1);
  g.drawImage(src, -dw / 2, -dh / 2, dw, dh);
  g.restore();
  return { cx, cy, dw, dh };
}

const isOff = (c) => { const t = trackOf(c.track); return !t || t.off; };
/** Клипы, видимые в момент t (с учётом «продления» на стыках с переходами). */
const activeAt = (t, info = layoutNow()) => S.proj.clips.filter((c) => {
  if (isOff(c)) return false;
  const i = info.get(c.id), a = c.start - (i ? i.extL : 0), b = clipEnd(c) + (i ? i.extR : 0);
  return t >= a - 1e-6 && t < b - 1e-6;
});
const srcRaw = (c, t) => c.in + (t - c.start) * c.speed;

/* ====== движок предпросмотра ====== */
const Pre = {
  cv: null, g: null, W: 1280, H: 720, vids: new Map(), auds: new Map(), imgs: new Map(), texts: new Map(),
  raf: 0, last: 0, vol: 1, warned: new Set(),

  init() {
    this.cv = $('#screen');
    this.g = this.cv.getContext('2d');
    new ResizeObserver(() => this.fit()).observe($('#stage'));
    this.resize();
    this.bindDrag();
  },
  resize() {
    const p = S.proj, k = Math.min(1, 1280 / Math.max(p.width, p.height));
    this.W = Math.max(2, Math.round(p.width * k));
    this.H = Math.max(2, Math.round(p.height * k));
    this.cv.width = this.W; this.cv.height = this.H;
    this.texts.clear();
    this.fit();
    this.draw();
  },
  fit() {
    const st = $('#stage'), aw = st.clientWidth - 32, ah = st.clientHeight - 32;
    if (aw <= 0 || ah <= 0) return;
    const r = this.W / this.H;
    let w = aw, h = w / r;
    if (h > ah) { h = ah; w = h * r; }
    this.cv.style.width = Math.floor(w) + 'px';
    this.cv.style.height = Math.floor(h) + 'px';
  },

  mkMedia(e, m) {
    e.preload = 'auto';
    e.src = fileURL(m.path);
    e.addEventListener('seeked', () => { if (!S.playing) this.draw(); });
    e.addEventListener('loadeddata', () => { if (!S.playing) this.draw(); });
    e.addEventListener('error', () => {
      if (this.warned.has(m.path)) return;
      this.warned.add(m.path);
      toast(`«${m.name}»: предпросмотр недоступен (файл не найден или формат не поддерживается плеером). Экспорт всё равно сработает.`, 'warn', 7000);
    });
    return e;
  },
  sync() {
    const ids = new Set(S.proj.clips.map((c) => c.id));
    for (const map of [this.vids, this.auds]) {
      for (const [id, e] of map) if (!ids.has(id)) { e.pause(); e.removeAttribute('src'); e.load(); map.delete(id); }
    }
    for (const id of [...this.texts.keys()]) if (!ids.has(id)) this.texts.delete(id);
    for (const c of S.proj.clips) {
      const m = c.mediaId && getMedia(c.mediaId);
      if (c.type === 'video' && m && !this.vids.has(c.id)) this.vids.set(c.id, this.mkMedia(document.createElement('video'), m));
      if (c.type === 'audio' && m && !this.auds.has(c.id)) this.auds.set(c.id, this.mkMedia(new Audio(), m));
      if (c.type === 'image' && m && !this.imgs.has(m.path)) {
        const im = new Image();
        im.onload = () => this.draw();
        im.src = fileURL(m.path);
        this.imgs.set(m.path, im);
      }
    }
  },
  textCanvas(c) {
    const key = JSON.stringify(c.text) + this.W + 'x' + this.H;
    let e = this.texts.get(c.id);
    if (!e || e.key !== key) { e = { key, cv: renderTextCanvas(c.text, this.W, this.H) }; this.texts.set(c.id, e); }
    return e.cv;
  },

  draw() {
    const g = this.g, W = this.W, H = this.H, t = S.t, info = layoutNow();
    g.globalAlpha = 1; g.filter = 'none';
    g.fillStyle = S.proj.bg; g.fillRect(0, 0, W, H);
    const vt = S.proj.tracks.filter((x) => x.kind === 'video').map((x) => x.id).reverse();
    const act = activeAt(t, info).filter(isVisual).sort((a, b) => vt.indexOf(a.track) - vt.indexOf(b.track) || a.start - b.start);
    let sel = null;
    for (const c of act) {
      let src, sw, sh;
      if (c.type === 'video') {
        const v = this.vids.get(c.id);
        if (!v || v.readyState < 2 || !v.videoWidth) continue;
        src = v; sw = v.videoWidth; sh = v.videoHeight;
      } else if (c.type === 'image') {
        const m = getMedia(c.mediaId), im = m && this.imgs.get(m.path);
        if (!im || !im.complete || !im.naturalWidth) continue;
        src = im; sw = im.naturalWidth; sh = im.naturalHeight;
      } else { src = this.textCanvas(c); sw = W; sh = H; }
      const st = clipState(c, t, info.get(c.id));
      const geom = drawLayer(g, src, sw, sh, c, st, W, H);
      if (c.id === S.sel && c.type !== 'text') sel = { geom, st };
    }
    for (const fl of Shared.flashes(info)) { // белая вспышка поверх кадра
      if (t < fl.t0 || t > fl.t0 + fl.d) continue;
      const p = (t - fl.t0) / fl.d;
      g.globalAlpha = 1 - Math.abs(2 * p - 1); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.globalAlpha = 1;
    }
    if (sel && !S.playing) {
      g.save();
      g.translate(sel.geom.cx, sel.geom.cy);
      if (sel.st.rot) g.rotate((sel.st.rot * Math.PI) / 180);
      g.strokeStyle = '#7b95ff'; g.lineWidth = Math.max(2, W / 640); g.setLineDash([8, 6]);
      g.strokeRect(-sel.geom.dw / 2, -sel.geom.dh / 2, sel.geom.dw, sel.geom.dh);
      g.restore();
    }
    $('#stageEmpty').hidden = S.proj.clips.length > 0;
  },

  bindDrag() { // перетаскивание выбранного клипа прямо в предпросмотре
    this.cv.addEventListener('mousedown', (ev) => {
      const c = getClip(S.sel);
      if (!c || !isVisual(c) || S.playing || !activeAt(S.t).includes(c)) return;
      const tl = clamp(S.t - c.start, 0, c.dur);
      const ox = Shared.kfValue(c, 'x', tl), oy = Shared.kfValue(c, 'y', tl), sx = ev.clientX, sy = ev.clientY, r = this.cv.getBoundingClientRect();
      const put = (p, v) => { v = round(clamp(v, -150, 150), 1); if (Shared.kfList(c, p)) Shared.kfSet(c, p, tl, v); else c[p] = v; };
      let moved = false;
      const mv = (e) => { put('x', ox + ((e.clientX - sx) / r.width) * 100); put('y', oy + ((e.clientY - sy) / r.height) * 100); moved = true; this.draw(); };
      const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); if (moved) commit(); };
      document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
    });
  },

  /* --- воспроизведение --- */
  clipVolume(c, t, inf) {
    if (c.mute || isOff(c) || t < c.start || t >= clipEnd(c)) return 0;
    const fi = inf && inf.afadeIn > 0 ? clamp((t - c.start) / inf.afadeIn, 0, 1) : 1;
    const fo = inf && inf.afadeOut > 0 ? clamp((clipEnd(c) - t) / inf.afadeOut, 0, 1) : 1;
    return Math.min(1, Shared.kfValue(c, 'volume', t - c.start) / 100) * fi * fo * this.vol;
  },
  syncPlayback(playing) {
    const t = S.t, info = layoutNow();
    const act = new Set(activeAt(t, info).filter(hasMediaSrc).map((c) => c.id));
    for (const map of [this.vids, this.auds]) {
      for (const [id, e] of map) {
        const c = getClip(id);
        if (!c) continue;
        if (!act.has(id)) { if (!e.paused) e.pause(); continue; }
        const m = getMedia(c.mediaId), dur = m ? m.dur : 1e9, raw = srcRaw(c, t);
        const want = clamp(raw, 0, Math.max(0, dur - 0.05)), frozen = raw < 0 || raw > dur - 0.05;
        e.playbackRate = clamp(c.speed, 0.0625, 16);
        e.volume = clamp(this.clipVolume(c, t, info.get(c.id)), 0, 1);
        if (frozen) { if (!e.paused) e.pause(); if (Math.abs(e.currentTime - want) > 0.03) e.currentTime = want; }
        else if (playing) {
          if (e.paused) { e.currentTime = want; e.play().catch(() => {}); }
          else if (Math.abs(e.currentTime - want) > 0.3) e.currentTime = want;
        } else {
          if (!e.paused) e.pause();
          if (Math.abs(e.currentTime - want) > 0.03) e.currentTime = want;
        }
      }
    }
  },
  toggle() { if (S.playing) this.pause(); else this.play(); },
  play() {
    const end = projEnd();
    if (!end) return;
    if (S.t >= end - 0.02) S.t = 0;
    S.playing = true;
    this.last = performance.now();
    this.syncPlayback(true);
    this.raf = requestAnimationFrame((ts) => this.tick(ts));
    updateTransportUI();
  },
  pause() {
    S.playing = false;
    cancelAnimationFrame(this.raf);
    this.syncPlayback(false);
    for (const map of [this.vids, this.auds]) for (const e of map.values()) if (!e.paused) e.pause();
    updateTransportUI();
    this.draw();
  },
  tick(ts) {
    if (!S.playing) return;
    S.t += Math.min(0.1, (ts - this.last) / 1000);
    this.last = ts;
    const end = projEnd();
    if (S.t >= end) { S.t = end; this.pause(); updateTimeUI(); return; }
    this.syncPlayback(true);
    this.draw();
    updateTimeUI();
    this.raf = requestAnimationFrame((t2) => this.tick(t2));
  },
  seek(t) {
    S.t = Math.max(0, t);
    if (!S.playing) this.syncPlayback(false);
    this.draw();
    updateTimeUI();
  },
};
