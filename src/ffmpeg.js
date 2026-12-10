'use strict';
// Всё, что связано с ffmpeg: анализ файлов, миниатюры, волна звука и сборка команды рендера.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

const Shared = require('./shared');

let FFMPEG = 'ffmpeg';
let CAPS = { vidstab: false, chromakey: true };
function setBinary(p) { FFMPEG = p; }

function run(args) {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, args, { windowsHide: true });
    const out = [];
    let err = '';
    p.stdout.on('data', (d) => out.push(d));
    p.stderr.on('data', (d) => { err += d.toString('utf8'); if (err.length > 300000) err = err.slice(-150000); });
    p.on('error', (e) => resolve({ code: -1, stdout: Buffer.alloc(0), stderr: String(e) }));
    p.on('close', (code) => resolve({ code, stdout: Buffer.concat(out), stderr: err }));
  });
}

/* ---------------------------- анализ файлов ---------------------------- */
const IMG = new Set(['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'tif', 'tiff']);
const AUD = new Set(['mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'wma', 'aif', 'aiff', 'mka', 'ape', 'amr']);
const MODELS = new Set(['glb', 'gltf', 'obj', 'stl']);

async function probe(file) {
  const ext = path.extname(file).slice(1).toLowerCase();
  if (MODELS.has(ext)) { // 3D-модель: ffmpeg не нужен, разбирает файл окно программы
    if (!fs.existsSync(file)) throw new Error('Файл не найден: ' + path.basename(file));
    return { kind: 'model', dur: 5, w: 0, h: 0, fps: 0, hasAudio: false, fmt: ext, size: fs.statSync(file).size };
  }
  const r = await run(['-hide_banner', '-i', file]);
  const s = r.stderr;
  if (!/Stream #/.test(s)) throw new Error('Не удалось прочитать файл: ' + path.basename(file));
  const dm = s.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  let dur = dm ? +dm[1] * 3600 + +dm[2] * 60 + parseFloat(dm[3]) : 0;
  const lines = s.split('\n');
  const vline = lines.find((l) => /Stream #\d+:\d+.*: Video:/.test(l) && !/attached pic/.test(l));
  let hasAudio = /Stream #\d+:\d+.*: Audio:/.test(s);
  let w = 0, h = 0, fps = 0;
  if (vline) {
    const m = vline.match(/[,\s](\d{2,5})x(\d{2,5})/);
    if (m) { w = +m[1]; h = +m[2]; }
    const f = vline.match(/(\d+(?:\.\d+)?)\s*fps/);
    if (f) fps = parseFloat(f[1]);
    const rot = s.slice(s.indexOf(vline), s.indexOf(vline) + 700).match(/rotation of (-?\d+(?:\.\d+)?) degrees/);
    if (rot && Math.abs(Math.round(+rot[1])) % 180 === 90) { const t = w; w = h; h = t; }
  }
  let kind;
  if (IMG.has(ext)) kind = 'image';
  else if (AUD.has(ext)) kind = 'audio';
  else if (vline) kind = 'video';
  else if (hasAudio) kind = 'audio';
  else throw new Error('Неподдерживаемый формат: ' + path.basename(file));
  if (kind === 'image') { dur = 5; hasAudio = false; }
  if (kind === 'audio') { w = 0; h = 0; }
  if ((kind === 'video' || kind === 'audio') && !(dur > 0)) throw new Error('Не удалось определить длительность: ' + path.basename(file));
  if (kind !== 'audio' && !(w > 0 && h > 0)) throw new Error('Не удалось определить размер кадра: ' + path.basename(file));
  return { kind, dur, w, h, fps: fps > 0 && fps < 241 ? fps : 30, hasAudio };
}

async function thumb(file, kind, dur) {
  if (kind === 'audio' || kind === 'model') return null;
  const args = ['-v', 'error'];
  if (kind === 'video') args.push('-ss', String(Math.min(1, dur / 2)));
  args.push('-i', file, '-frames:v', '1', '-vf', 'scale=-2:56', '-f', 'image2pipe', '-vcodec', 'png', '-');
  const r = await run(args);
  if (r.code !== 0 || !r.stdout.length) return null;
  return 'data:image/png;base64,' + r.stdout.toString('base64');
}

// Пики громкости по 0.1 с (значения 0..100) для отрисовки волны на таймлайне
function peaks(file) {
  return new Promise((resolve) => {
    const p = spawn(FFMPEG, ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { windowsHide: true });
    const out = [];
    let carry = null, cur = 0, n = 0;
    p.stdout.on('data', (chunk) => {
      const buf = carry ? Buffer.concat([carry, chunk]) : chunk;
      const len = buf.length - (buf.length % 2);
      for (let i = 0; i < len; i += 2) {
        const v = Math.abs(buf.readInt16LE(i));
        if (v > cur) cur = v;
        if (++n === 800) { out.push(Math.round(cur / 327.68)); cur = 0; n = 0; }
      }
      carry = len < buf.length ? buf.subarray(len) : null;
    });
    p.on('error', () => resolve([]));
    p.on('close', () => { if (n) out.push(Math.round(cur / 327.68)); resolve(out); });
  });
}

/** Название, исполнитель и длительность аудиофайла (для плейлистов). */
async function audioMeta(file) {
  const r = await run(['-hide_banner', '-i', file]);
  const s = r.stderr;
  if (!/Stream #\d+:\d+.*: Audio:/.test(s)) throw new Error('В файле нет звука: ' + path.basename(file));
  const dm = s.match(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/);
  const head = s.split(/Duration:/)[0];
  const tag = (k) => { const m = head.match(new RegExp('^\\s+' + k + '\\s*:\\s*(.+)$', 'im')); return m ? m[1].trim() : ''; };
  return { dur: dm ? +dm[1] * 3600 + +dm[2] * 60 + parseFloat(dm[3]) : 0, title: tag('title'), artist: tag('artist') };
}

/** Перекодирует формат, который не умеет проигрывать окно (WMA, APE и т. п.), в MP3/WAV во временной папке. */
async function transcodeAudio(file, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const st = fs.statSync(file);
  const key = require('crypto').createHash('md5').update(file + '|' + st.size + '|' + st.mtimeMs).digest('hex');
  const mp3 = CAPS.mp3 !== false;
  const out = path.join(outDir, key + (mp3 ? '.mp3' : '.wav'));
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return out;
  const r = await run(['-y', '-v', 'error', '-i', file, '-vn', '-map', '0:a:0', ...(mp3 ? ['-c:a', 'libmp3lame', '-q:a', '2'] : ['-c:a', 'pcm_s16le']), out]);
  if (r.code !== 0 || !fs.existsSync(out)) throw new Error('Не удалось преобразовать звук: ' + r.stderr.trim().split('\n').slice(-2).join(' '));
  return out;
}

async function capabilities() {
  const r = await run(['-hide_banner', '-encoders']);
  const s = r.stdout.toString('utf8') + r.stderr;
  const has = (n) => new RegExp('\\s' + n + '\\s').test(s);
  const fl = await run(['-hide_banner', '-filters']);
  const fs_ = fl.stdout.toString('utf8') + fl.stderr;
  const hasF = (n) => new RegExp('\\s' + n + '\\s').test(fs_);
  const caps = {
    h264: has('libx264'), h265: has('libx265'), vp9: has('libvpx-vp9'),
    mp3: has('libmp3lame'), opus: has('libopus'), nvenc: false, nvencHevc: false,
    vidstab: hasF('vidstabdetect') && hasF('vidstabtransform'), chromakey: hasF('chromakey'),
  };
  const test = async (enc) => {
    const t = await run(['-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.2', '-c:v', enc, '-f', 'null', '-']);
    return t.code === 0;
  };
  if (has('h264_nvenc')) caps.nvenc = await test('h264_nvenc');
  if (has('hevc_nvenc')) caps.nvencHevc = await test('hevc_nvenc');
  CAPS = caps;
  return caps;
}

// Один кадр видео (для пипетки хромакея)
async function frame(file, t, maxW = 960) {
  const r = await run(['-v', 'error', '-ss', String(Math.max(0, t)), '-i', file, '-frames:v', '1', '-vf', `scale='min(${maxW},iw)':-2`, '-f', 'image2pipe', '-vcodec', 'png', '-']);
  return r.code === 0 && r.stdout.length ? 'data:image/png;base64,' + r.stdout.toString('base64') : null;
}

/* ---------------------------- сборка рендера ---------------------------- */
const n3 = (x, d = 3) => Number(x).toFixed(d);
const ffColor = (hex) => '0x' + String(hex || '#000000').replace('#', '').slice(0, 6);
const even = (v) => Math.max(2, Math.round(v / 2) * 2);
const BUF = 0.1; // запас на конце входного потока, сек

function atempoChain(s) {
  const out = [];
  while (s > 2) { out.push('atempo=2.0'); s /= 2; }
  while (s < 0.5) { out.push('atempo=0.5'); s *= 2; }
  out.push('atempo=' + s.toFixed(5));
  return out;
}

/** Фильтр стабилизации. vidstab — двухпроходный (точный), иначе упрощённый deshake. */
function stabFilter(c, i, inputArgs, ctx) {
  const s = c.stab, strength = Shared.clamp(s.strength ?? 50, 0, 100);
  if (ctx.caps.vidstab) {
    const trf = `stab_${i}.trf`;
    ctx.pre.push({
      duration: parseFloat(inputArgs[3]),
      args: ['-y', '-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', ...inputArgs, '-an', '-vf', `vidstabdetect=shakiness=${strength > 70 ? 9 : 6}:accuracy=15:result=${trf}`, '-f', 'null', '-'],
    });
    return `vidstabtransform=input=${trf}:smoothing=${Math.round(5 + strength * 0.4)}:optzoom=${s.crop === false ? 0 : 1}:zoom=0:interpol=bicubic`;
  }
  const r = Shared.clamp(Math.round((16 + (strength / 100) * 48) / 16) * 16, 16, 64);
  return `deshake=rx=${r}:ry=${r}:edge=3`;
}

/**
 * Собирает цепочку фильтров одного визуального клипа и возвращает метку результата и выражения позиции.
 * Все времена внутри цепочки — «абсолютные» (время таймлайна): сдвиг по времени делается сразу после подготовки потока.
 */
function visualLayer(c, i, m, inf, inputArgs, ctx) {
  const { P, W, H, FPS, filters } = ctx;
  const kf = (p) => Shared.kfList(c, p);
  const speed = c.speed || 1;
  const Tl = `(t-${n3(c.start)})`; // секунды от начала клипа
  const A = Shared.animExpr(c, Tl); // готовые анимации (появление, исчезновение, цикл)
  const dynScale = !!(kf('scale') || A.sc);
  const sc0 = dynScale ? 1 : (c.scale ?? 100) / 100;
  const srcW = c.type === 'text' ? W : m.w, srcH = c.type === 'text' ? H : m.h;
  const fit = Math.min(W / srcW, H / srcH);
  const w0 = even(srcW * fit * sc0), h0 = even(srcH * fit * sc0);
  let label = `${i}:v`, seg = [];
  const flush = (name) => { if (!seg.length) seg.push('null'); filters.push(`[${label}]${seg.join(',')}[${name}]`); label = name; seg = []; };

  if (c.type === 'video' && c.stab && c.stab.on) seg.push(stabFilter(c, i, inputArgs, ctx));
  seg.push(c.type === 'video' ? `setpts=(PTS-STARTPTS)/${n3(speed, 5)}` : 'setpts=PTS-STARTPTS', `fps=${FPS}`);
  if (c.type === 'video') {
    if (inf.missHead > 0.001) seg.push(`tpad=start_mode=clone:start_duration=${n3(inf.missHead)}`);
    if (inf.extR > 0.001) seg.push(`tpad=stop_mode=clone:stop_duration=${n3(inf.extR)}`);
  }
  seg.push(`setpts=PTS+${n3(c.start - inf.extL)}/TB`);
  seg.push(`scale=${w0}:${h0}:flags=bicubic`, 'setsar=1');
  if (c.flipH) seg.push('hflip');
  if (c.flipV) seg.push('vflip');

  // хромакей и цвет
  const fx = c.fx || {}, ck = c.chroma && c.chroma.on && c.type !== 'text' && ctx.caps.chromakey !== false ? c.chroma : null;
  const eq = [];
  if (fx.brightness) eq.push(`brightness=${n3(fx.brightness / 200)}`);
  if (fx.contrast !== undefined && fx.contrast !== 100) eq.push(`contrast=${n3(fx.contrast / 100)}`);
  if (fx.saturation !== undefined && fx.saturation !== 100) eq.push(`saturation=${n3(fx.saturation / 100)}`);
  if (ck || eq.length || fx.hue) {
    seg.push('format=yuva420p');
    if (ck) seg.push(`chromakey=color=${ffColor(ck.color)}:similarity=${n3(0.01 + (ck.sim / 100) * 0.49)}:blend=${n3((ck.soft / 100) * 0.3)}`);
    if (eq.length) seg.push('eq=' + eq.join(':'));
    if (fx.hue) seg.push(`hue=h=${n3(fx.hue, 1)}`);
  }
  seg.push('format=rgba');
  if (ck && ck.spill > 0) {
    const rgb = parseInt(String(ck.color).replace('#', ''), 16);
    seg.push('format=gbrap', `despill=type=${(rgb >> 8 & 255) >= (rgb & 255) ? 'green' : 'blue'}:mix=${n3(ck.spill / 100)}:expand=0.1`, 'format=rgba');
  }
  if (fx.sepia > 0) {
    const a = fx.sepia / 100, b = 1 - a;
    seg.push(`colorchannelmixer=rr=${n3(.393 * a + b)}:rg=${n3(.769 * a)}:rb=${n3(.189 * a)}:gr=${n3(.349 * a)}:gg=${n3(.686 * a + b)}:gb=${n3(.168 * a)}:br=${n3(.272 * a)}:bg=${n3(.534 * a)}:bb=${n3(.131 * a + b)}`);
  }
  if (fx.invert) seg.push('negate');
  if (fx.blur > 0) seg.push(`gblur=sigma=${n3(Math.max(0.1, fx.blur * (W / P.width)), 2)}`, 'format=rgba');

  // поворот (статичный, по ключевым кадрам или из готовой анимации)
  if (kf('rot') || A.rot) {
    const side = even(Math.ceil(Math.hypot(w0, h0)));
    const base = kf('rot') ? Shared.kfExpr(c, 'rot', Tl) : `(${n3(c.rot || 0, 4)})`;
    seg.push(`rotate=a='(${A.rot ? `(${base}+${A.rot})` : base})*PI/180':ow=${side}:oh=${side}:c=black@0`);
  } else if (c.rot) {
    const rad = n3((c.rot * Math.PI) / 180, 5);
    seg.push(`rotate=a=${rad}:ow='rotw(${rad})':oh='roth(${rad})':c=black@0`);
  }
  // прозрачность
  if (kf('opacity') || A.al) {
    const base = kf('opacity') ? Shared.kfExpr(c, 'opacity', Tl) : `(${n3(c.opacity ?? 100, 4)})`;
    const K = `min(1,max(0,(${base})/100${A.al ? '*' + A.al : ''}))`;
    seg.push('format=rgba');
    flush(`o${i}a`);
    filters.push(`[o${i}a]split[o${i}b][o${i}c]`);
    filters.push(`[o${i}b]alphaextract,eq=contrast='${K}':brightness='0.5*${K}-0.5':eval=frame[o${i}m]`);
    filters.push(`[o${i}c][o${i}m]alphamerge[o${i}d]`);
    label = `o${i}d`;
    seg.push('format=rgba');
  } else if ((c.opacity ?? 100) < 99.9) seg.push(`colorchannelmixer=aa=${n3(c.opacity / 100)}`);
  // затухания и растворение (абсолютное время)
  if (inf.fadeIn > 0) seg.push(`fade=t=in:st=${n3(c.start)}:d=${n3(inf.fadeIn)}:alpha=1`);
  if (inf.fadeOut > 0) seg.push(`fade=t=out:st=${n3(Math.max(c.start, c.start + c.dur - inf.fadeOut))}:d=${n3(inf.fadeOut)}:alpha=1`);
  if (inf.tin && inf.tin.kind === 'fade') seg.push(`fade=t=in:st=${n3(inf.tin.t0)}:d=${n3(inf.tin.d)}:alpha=1`);
  // масштаб: по ключевым кадрам и/или из готовой анимации
  if (dynScale) {
    const base = kf('scale') ? Shared.kfExpr(c, 'scale', Tl) : `(${n3(c.scale ?? 100, 4)})`;
    const S = A.sc ? `(${base}*${A.sc})` : base;
    seg.push(`scale=w='max(2,trunc(iw*(${S})/200)*2)':h='max(2,trunc(ih*(${S})/200)*2)':eval=frame:flags=bicubic`);
  }
  flush(`c${i}`);

  // позиция: ключевые кадры, готовые анимации и переходы
  const Xe = Shared.kfExpr(c, 'x', Tl), Ye = Shared.kfExpr(c, 'y', Tl);
  let xe = `(${W}-w)/2+` + (Xe ? `(${Xe})*${n3(W / 100, 4)}` : `(${n3(((c.x || 0) / 100) * W, 2)})`);
  let ye = `(${H}-h)/2+` + (Ye ? `(${Ye})*${n3(H / 100, 4)}` : `(${n3(((c.y || 0) / 100) * H, 2)})`);
  if (A.dx) xe += `+${W}*${A.dx}`;
  if (A.dy) ye += `+${H}*${A.dy}`;
  const tq = (tr) => `pow(1-min(1,max(0,(t-${n3(tr.t0)})/${n3(tr.d)})),2)`;
  if (inf.tin && (inf.tin.kind === 'slide' || inf.tin.kind === 'push')) {
    xe += `+(${inf.tin.dx})*${W}*${tq(inf.tin)}`; ye += `+(${inf.tin.dy})*${H}*${tq(inf.tin)}`;
  }
  if (inf.tout && inf.tout.kind === 'push') {
    xe += `+(${-inf.tout.dx})*${W}*(1-${tq(inf.tout)})`; ye += `+(${-inf.tout.dy})*${H}*(1-${tq(inf.tout)})`;
  }
  return { label: `c${i}`, xe, ye };
}

/** req: { project:{width,height,bg,media,tracks,clips}, settings:{...}, textImages:{id:dataURL}, out } */
function buildRender(req, tmpDir) {
  const { project: P, settings: st } = req;
  const W = even(st.width), H = even(st.height), FPS = st.fps || 30;
  const audioOnly = st.format === 'mp3', noAudio = st.format === 'gif';
  const media = new Map(P.media.map((m) => [m.id, m]));
  const off = new Set(P.tracks.filter((t) => t.off).map((t) => t.id));
  const vTracks = P.tracks.filter((t) => t.kind === 'video').map((t) => t.id).reverse(); // снизу вверх
  const rank = (id) => vTracks.indexOf(id);
  const clips = P.clips.filter((c) => !off.has(c.track) && !c.hidden && c.dur > 0.01).map((c) => Shared.migrateClip({ ...c }));
  const duration = clips.reduce((mx, c) => Math.max(mx, c.start + c.dur), 0);
  if (!(duration > 0)) throw new Error('Таймлайн пуст — добавьте хотя бы один клип.');

  const layout = Shared.layout(clips);
  const visual = clips.filter((c) => c.type !== 'audio').sort((a, b) => rank(a.track) - rank(b.track) || a.start - b.start);
  const order = [...visual, ...clips.filter((c) => c.type === 'audio')];
  const inputs = [], filters = [], aLabels = [], pre = [];
  const ctx = { P, W, H, FPS, filters, pre, caps: { ...CAPS, ...(req.caps || {}) } };
  let idx = 0, vi = 0, cur = 'v0';
  if (!audioOnly) filters.push(`color=c=${ffColor(P.bg)}:s=${W}x${H}:r=${FPS}:d=${n3(duration)},format=yuv420p[v0]`);

  for (const c of order) {
    const m = c.type === 'text' ? null : media.get(c.mediaId);
    if (c.type !== 'text' && c.type !== 'model3d' && !m) continue;
    const inf = layout.get(c.id);
    if (c.type === 'model3d') { // 3D-модель: окно программы заранее отрисовало её в PNG-кадры с прозрачностью
      const seq = req.sequences && req.sequences[c.id];
      if (!seq || audioOnly) continue;
      inputs.push('-framerate', String(FPS), '-start_number', '0', '-t', n3(c.dur + BUF), '-i', path.join(seq.dir, seq.pattern));
      const k = idx++;
      filters.push(`[${k}:v]format=rgba,setpts=PTS-STARTPTS+${n3(c.start)}/TB[m3d${k}]`);
      filters.push(`[${cur}][m3d${k}]overlay=0:0:eof_action=pass:enable='between(t,${n3(c.start)},${n3(c.start + c.dur)})'[v${++vi}]`);
      cur = 'v' + vi;
      continue;
    }
    const speed = c.speed || 1, span = c.dur * speed;
    const wantV = !audioOnly && c.type !== 'audio';
    const wantA = !noAudio && ((c.type === 'video' && m.hasAudio && !c.mute) || c.type === 'audio');
    if (!wantV && !wantA) continue;
    let i, inputArgs, headSrc = 0;
    if (c.type === 'video' || c.type === 'audio') {
      if (c.type === 'video') headSrc = Math.min(inf.extL * speed, c.in || 0);
      inf.missHead = c.type === 'video' ? Math.max(0, inf.extL - headSrc / speed) : 0;
      inputArgs = ['-ss', n3((c.in || 0) - headSrc), '-t', n3(headSrc + span + (c.type === 'video' ? inf.extR * speed : 0) + BUF), '-i', m.path];
      inputs.push(...inputArgs); i = idx++;
    } else {
      let file = m && m.path;
      if (c.type === 'text') {
        const url = req.textImages && req.textImages[c.id];
        if (!url) continue;
        file = path.join(tmpDir, `text_${c.id}.png`);
        fs.writeFileSync(file, Buffer.from(url.split(',')[1], 'base64'));
      }
      inputArgs = ['-loop', '1', '-framerate', String(FPS), '-t', n3(c.dur + inf.extL + inf.extR + BUF), '-i', file];
      inputs.push(...inputArgs); i = idx++;
    }
    if (wantV) {
      const L = visualLayer(c, i, m, inf, inputArgs, ctx);
      filters.push(`[${cur}][${L.label}]overlay=x='${L.xe}':y='${L.ye}':eof_action=pass:enable='between(t,${n3(c.start - inf.extL)},${n3(c.start + c.dur + inf.extR)})'[v${++vi}]`);
      cur = 'v' + vi;
    }
    if (wantA) {
      const a = [`atrim=start=${n3(headSrc)}:end=${n3(headSrc + span)}`, 'asetpts=PTS-STARTPTS', 'aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo'];
      if (speed !== 1) a.push(...atempoChain(speed));
      const Vx = Shared.kfExpr(c, 'volume', 't');
      if (Vx) a.push(`volume='(${Vx})/100':eval=frame`);
      else if (Math.abs((c.volume ?? 100) / 100 - 1) > 0.001) a.push(`volume=${n3((c.volume ?? 100) / 100)}`);
      if (inf.afadeIn > 0) a.push(`afade=t=in:st=0:d=${n3(inf.afadeIn)}`);
      if (inf.afadeOut > 0) a.push(`afade=t=out:st=${n3(Math.max(0, c.dur - inf.afadeOut))}:d=${n3(inf.afadeOut)}`);
      const ms = Math.round(c.start * 1000);
      if (ms > 0) a.push(`adelay=${ms}|${ms}`);
      // После adelay у звука из видео первые кадры остаются без отметок времени (pts=NOPTS), и atrim
      // отбрасывает всё, что идёт после них: звук пропадал или съезжал в начало. Пересчитываем отметки по числу сэмплов.
      a.push('asetpts=N/SR/TB', `apad=whole_dur=${n3(duration)}`, `atrim=0:${n3(duration)}`);
      filters.push(`[${i}:a]${a.join(',')}[a${i}]`);
      aLabels.push(`[a${i}]`);
    }
  }

  const maps = [];
  if (!audioOnly) {
    // белые вспышки поверх всего кадра
    Shared.flashes(layout).forEach((fl, k) => {
      filters.push(`color=c=white:s=${W}x${H}:r=${FPS}:d=${n3(fl.d)},format=rgba,fade=t=in:st=0:d=${n3(fl.d / 2)}:alpha=1,fade=t=out:st=${n3(fl.d / 2)}:d=${n3(fl.d / 2)}:alpha=1,setpts=PTS+${n3(fl.t0)}/TB[fl${k}]`);
      filters.push(`[${cur}][fl${k}]overlay=eof_action=pass:enable='between(t,${n3(fl.t0)},${n3(fl.t0 + fl.d)})'[v${++vi}]`);
      cur = 'v' + vi;
    });
    if (st.format === 'gif') filters.push(`[${cur}]split[g0][g1];[g0]palettegen=stats_mode=diff[gp];[g1][gp]paletteuse=dither=bayer:bayer_scale=4[vout]`);
    else filters.push(`[${cur}]format=yuv420p[vout]`);
    maps.push('-map', '[vout]');
  }
  if (!noAudio) {
    const n = aLabels.length + 1;
    filters.push(`anullsrc=r=48000:cl=stereo:d=${n3(duration)}[a_base]`);
    if (aLabels.length) filters.push(`[a_base]${aLabels.join('')}amix=inputs=${n}:duration=longest:dropout_transition=0,volume=${n},alimiter=limit=0.95[aout]`);
    else filters.push('[a_base]anull[aout]');
    maps.push('-map', '[aout]');
  }

  const script = path.join(tmpDir, 'graph.txt');
  fs.writeFileSync(script, filters.join(';\n'), 'utf8');
  const ab = (st.audioBitrate || 192) + 'k';
  const args = ['-y', '-hide_banner', '-nostdin', '-nostats', '-progress', 'pipe:1', ...inputs,
    '-filter_complex_script', script, ...maps, ...codecArgs(st, ab)];
  if (!audioOnly) args.push('-r', String(FPS));
  args.push('-t', n3(duration), req.out);
  return { args, duration, pre, cwd: tmpDir };
}

function codecArgs(st, ab) {
  const q = { low: 0, medium: 1, high: 2, max: 3 }[st.quality] ?? 2;
  const preset = ['fast', 'medium', 'slow'].includes(st.preset) ? st.preset : 'medium';
  const crf = [28, 23, 19, 15][q];
  const A = ['-c:a', 'aac', '-b:a', ab];
  switch (st.format) {
    case 'mp3': return ['-vn', '-c:a', 'libmp3lame', '-b:a', ab];
    case 'gif': return ['-loop', '0'];
    case 'webm': {
      const cpu = { fast: '5', medium: '2', slow: '1' }[preset];
      return ['-c:v', 'libvpx-vp9', '-crf', String([40, 34, 30, 24][q]), '-b:v', '0', '-row-mt', '1', '-deadline', 'good', '-cpu-used', cpu, '-pix_fmt', 'yuv420p', '-c:a', 'libopus', '-b:a', ab];
    }
    default: // mp4
      if (st.codec === 'h265') {
        if (st.gpu) return ['-c:v', 'hevc_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String([34, 29, 25, 21][q]), '-b:v', '0', '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-movflags', '+faststart', ...A];
        return ['-c:v', 'libx265', '-preset', preset, '-crf', String(crf + 5), '-pix_fmt', 'yuv420p', '-tag:v', 'hvc1', '-movflags', '+faststart', ...A];
      }
      if (st.gpu) return ['-c:v', 'h264_nvenc', '-preset', 'p5', '-rc', 'vbr', '-cq', String([30, 25, 21, 17][q]), '-b:v', '0', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', ...A];
      return ['-c:v', 'libx264', '-preset', preset, '-crf', String(crf), '-pix_fmt', 'yuv420p', '-movflags', '+faststart', ...A];
  }
}

/** Выполняет план рендера: сначала проходы анализа (стабилизация), затем основной рендер. */
function startRender(plan, onProgress) {
  let cancelled = false, proc = null;
  const pre = plan.pre || [];
  const preW = pre.length ? 0.2 : 0, preTot = pre.reduce((s, p) => s + p.duration, 0) || 1;
  const runOne = (args, duration, cb) => new Promise((resolve) => {
    proc = spawn(FFMPEG, args, { windowsHide: true, cwd: plan.cwd });
    let tail = '', buf = '', speed = 0;
    proc.stdout.on('data', (d) => {
      buf += d.toString();
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        const m = line.match(/^out_time_(?:us|ms)=(\d+)/), sp = line.match(/^speed=\s*([\d.]+)x/);
        if (sp) speed = parseFloat(sp[1]);
        if (m) cb(Math.min(1, +m[1] / 1e6 / duration), +m[1] / 1e6, speed);
      }
    });
    proc.stderr.on('data', (d) => { tail = (tail + d.toString()).slice(-4000); });
    proc.on('error', (e) => resolve({ code: -1, tail: String(e) }));
    proc.on('close', (code) => resolve({ code, tail }));
  });
  const fail = (r) => ({ ok: false, error: r.tail.trim().split('\n').slice(-6).join('\n') || 'ffmpeg завершился с кодом ' + r.code });
  const done = (async () => {
    let acc = 0;
    for (const p of pre) {
      const r = await runOne(p.args, p.duration, (f) => onProgress({ percent: (preW * (acc + f * p.duration)) / preTot, stage: 'Анализ стабилизации…' }));
      if (cancelled) return { ok: false, cancelled: true };
      if (r.code !== 0) return fail(r);
      acc += p.duration;
    }
    const r = await runOne(plan.args, plan.duration, (f, sec, speed) => onProgress({
      percent: preW + (1 - preW) * f, seconds: sec, speed, stage: 'Рендер',
      eta: speed > 0 ? Math.max(0, (plan.duration - sec) / speed) : null,
    }));
    if (cancelled) return { ok: false, cancelled: true };
    return r.code === 0 ? { ok: true } : fail(r);
  })();
  return { done, cancel() { cancelled = true; if (proc) proc.kill('SIGKILL'); } };
}

module.exports = { setBinary, probe, thumb, peaks, frame, audioMeta, transcodeAudio, capabilities, buildRender, startRender, MODELS, AUD };
