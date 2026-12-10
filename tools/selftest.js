'use strict';
// Самотест: рендерит проекты настоящим ffmpeg и проверяет пиксели/звук в готовых файлах.
// Запуск:  npm test     (или:  FFMPEG=/путь/к/ffmpeg node tools/selftest.js)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ff = require('../src/ffmpeg');

let bin = process.env.FFMPEG;
if (!bin) { try { bin = require('ffmpeg-static'); } catch (e) { bin = 'ffmpeg'; } }
ff.setBinary(bin);

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-test-'));
const sh = (args) => { const r = spawnSync(bin, ['-v', 'error', '-y', ...args]); if (r.status !== 0) throw new Error(String(r.stderr)); };
const P = (n) => path.join(tmp, n);
const results = [];
const check = (name, ok, info = '') => { results.push(ok); console.log((ok ? 'OK   ' : 'FAIL ') + name + (info ? '  — ' + info : '')); };

function pixel(file, t, x, y) {
  const r = spawnSync(bin, ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', `format=rgb24,crop=1:1:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  return r.stdout.length >= 3 ? [r.stdout[0], r.stdout[1], r.stdout[2]] : [-1, -1, -1];
}
const near = (p, q, tol = 40) => p.every((v, i) => Math.abs(v - q[i]) <= tol);
const fmt = (p) => `rgb(${p.join(',')})`;
function ydif(file) {
  const r = spawnSync(bin, ['-v', 'error', '-i', file, '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YDIF:file=-', '-f', 'null', '-']);
  const v = String(r.stdout).split('\n').filter((l) => l.includes('YDIF')).map((l) => parseFloat(l.split('=')[1]));
  return v.reduce((a, b) => a + b, 0) / Math.max(1, v.length);
}
function rms(file, from, to) {
  const r = spawnSync(bin, ['-v', 'error', '-ss', String(from), '-t', String(to - from), '-i', file, '-af', 'astats=metadata=1:reset=0,ametadata=print:key=lavfi.astats.Overall.RMS_level:file=-', '-f', 'null', '-']);
  const v = String(r.stdout).split('\n').filter((l) => l.includes('RMS_level')).map((l) => parseFloat(l.split('=')[1]));
  const last = v.length ? v[v.length - 1] : NaN;
  return Number.isFinite(last) ? last : -999; // «-inf» = полная тишина
}

const base = { speed: 1, volume: 100, fadeIn: 0, fadeOut: 0, opacity: 100, scale: 100, x: 0, y: 0, rot: 0, flipH: false, flipV: false, mute: false, anim: 'none', fx: {}, kf: {}, kfEase: 'linear', trans: null, chroma: { on: false }, stab: { on: false } };
const tracks = [{ id: 'V3', kind: 'video' }, { id: 'V2', kind: 'video' }, { id: 'V1', kind: 'video' }, { id: 'A1', kind: 'audio' }, { id: 'A2', kind: 'audio' }];
const S0 = { format: 'mp4', codec: 'h264', quality: 'medium', preset: 'fast', width: 320, height: 180, fps: 25, audioBitrate: 128 };
let media = [];

async function render(name, clips, settings = S0, opts = {}) {
  const out = P(`${name}.${settings.format}`);
  const proj = { width: 320, height: 180, fps: 25, bg: '#000000', media, clips, tracks: opts.tracks || tracks };
  const { args, duration, pre, cwd } = ff.buildRender({ project: proj, settings, textImages: opts.textImages || {}, sequences: opts.sequences, out, caps: opts.caps }, tmp);
  const job = ff.startRender({ args, duration, pre, cwd }, () => {});
  const res = await job.done;
  if (!res.ok) throw new Error(name + ': ' + res.error);
  return { out, duration, pre };
}

(async () => {
  // ---------- исходники ----------
  sh(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=25:d=6', '-f', 'lavfi', '-i', 'sine=f=440:d=6', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', P('v.mp4')]);
  sh(['-f', 'lavfi', '-i', 'smptebars=s=480x640:r=30:d=4', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', P('v2.mp4')]);
  sh(['-f', 'lavfi', '-i', 'color=c=red@0.6:s=300x300,format=rgba', '-frames:v', '1', P('i.png')]);
  sh(['-f', 'lavfi', '-i', 'sine=f=880:d=3', P('a.wav')]);
  sh(['-f', 'lavfi', '-i', 'color=c=yellow:s=680x100,format=rgba,pad=1280:720:300:300:color=black@0', '-frames:v', '1', P('t.png')]);
  for (const [n, c, d] of [['red6', 'e02020', 6], ['blue6', '2030e0', 6], ['red3', 'e02020', 3], ['blue3', '2030e0', 3]]) {
    sh(['-f', 'lavfi', '-i', `color=c=0x${c}:s=640x360:r=25:d=${d}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', P(n + '.mp4')]);
  }
  sh(['-f', 'lavfi', '-i', 'color=c=0x00b140:s=640x360:r=25:d=3', '-f', 'lavfi', '-i', 'color=c=0xffd23c:s=200x200:r=25:d=3', '-filter_complex', '[0:v][1:v]overlay=220:80,noise=alls=5:allf=t,format=yuv420p', '-c:v', 'libx264', P('gs.mp4')]);
  sh(['-f', 'lavfi', '-i', 'testsrc2=s=800x500:r=30:d=4', '-vf', "crop=640:360:x='80+30*sin(t*7)+15*sin(t*13)':y='70+20*cos(t*9)+10*sin(t*17)',format=yuv420p", '-c:v', 'libx264', P('shaky.mp4')]);
  sh(['-f', 'lavfi', '-i', 'sine=f=300:d=4', '-ac', '2', P('tone.wav')]);

  const meta = {};
  for (const n of ['v.mp4', 'v2.mp4', 'i.png', 'a.wav', 'red6.mp4', 'blue6.mp4', 'red3.mp4', 'blue3.mp4', 'gs.mp4', 'shaky.mp4', 'tone.wav']) meta[n] = await ff.probe(P(n));
  const caps = await ff.capabilities();
  console.log('Возможности ffmpeg:', JSON.stringify({ vidstab: caps.vidstab, chromakey: caps.chromakey, h265: caps.h265, vp9: caps.vp9 }));
  media = Object.entries(meta).map(([n, m]) => ({ id: n, path: P(n), ...m }));
  const V = (id, mid, track, start, dur, o = {}) => ({ ...base, id, type: 'video', mediaId: mid, track, start, dur, in: 0, ...o });

  // ---------- 1. все форматы ----------
  const fmtClips = [
    { ...base, id: 'c1', type: 'video', mediaId: 'v.mp4', track: 'V1', start: 0, dur: 5, in: 0.5, fadeIn: 0.5, fadeOut: 0.5, fx: { brightness: 10, contrast: 120, saturation: 130, hue: 20, sepia: 30 } },
    { ...base, id: 'c2', type: 'video', mediaId: 'v.mp4', track: 'V1', start: 5, dur: 2, in: 1, speed: 2, volume: 150, fx: { blur: 6, invert: true } },
    { ...base, id: 'c3', type: 'video', mediaId: 'v2.mp4', track: 'V2', start: 1, dur: 3, scale: 40, x: 25, y: -20, rot: 15, opacity: 80, anim: 'slideL', flipH: true },
    { ...base, id: 'c4', type: 'image', mediaId: 'i.png', track: 'V3', start: 2, dur: 3, scale: 50, anim: 'slideU', fadeIn: 0.3 },
    { ...base, id: 'c5', type: 'text', track: 'V3', start: 0.5, dur: 3 },
    { ...base, id: 'c6', type: 'audio', mediaId: 'a.wav', track: 'A1', start: 1, dur: 3, volume: 60, fadeOut: 1 },
  ];
  const textUrl = 'data:image/png;base64,' + fs.readFileSync(P('t.png')).toString('base64');
  console.log('\n— Форматы —');
  for (const [name, s] of [['mp4', S0], ['h265', { ...S0, codec: 'h265' }], ['webm', { ...S0, format: 'webm' }], ['gif', { format: 'gif', quality: 'low', width: 320, height: 180, fps: 12 }], ['mp3', { format: 'mp3', quality: 'high', audioBitrate: 192 }]]) {
    try { const r = await render('fmt_' + name, fmtClips, s, { textImages: { c5: textUrl } }); check('формат ' + name, fs.statSync(r.out).size > 500, r.duration.toFixed(1) + ' с'); }
    catch (e) { check('формат ' + name, false, e.message.slice(0, 300)); }
  }

  // ---------- 2. переходы ----------
  console.log('\n— Переходы (красный → синий, стык на 3.0 с, длительность 1 с) —');
  const T = async (type, mediaA, mediaB) => {
    const clips = [V('a', mediaA, 'V1', 0, 3), V('b', mediaB, 'V1', 3, 3, { trans: { type, dur: 1 } })];
    return (await render('tr_' + type + '_' + mediaA.replace('.mp4', ''), clips)).out;
  };
  const RED = [224, 32, 32], BLUE = [32, 48, 224];
  let f = await T('fade', 'red6.mp4', 'blue6.mp4');
  check('растворение: до стыка красный', near(pixel(f, 2.0, 160, 90), RED), fmt(pixel(f, 2.0, 160, 90)));
  const mid = pixel(f, 3.0, 160, 90);
  check('растворение: в середине смесь', mid[0] > 90 && mid[0] < 160 && mid[2] > 90 && mid[2] < 160, fmt(mid));
  check('растворение: после стыка синий', near(pixel(f, 4.0, 160, 90), BLUE), fmt(pixel(f, 4.0, 160, 90)));
  f = await T('fade', 'red3.mp4', 'blue3.mp4'); // нет запаса в исходниках — заморозка кадра
  const mid2 = pixel(f, 3.0, 160, 90);
  check('растворение без запаса у исходников (заморозка кадра)', mid2[0] > 90 && mid2[0] < 160 && mid2[2] > 90 && mid2[2] < 160, fmt(mid2));
  f = await T('pushL', 'red6.mp4', 'blue6.mp4');
  check('выталкивание влево: слева красный, справа синий', near(pixel(f, 3.0, 20, 90), RED) && near(pixel(f, 3.0, 300, 90), BLUE), `${fmt(pixel(f, 3.0, 20, 90))} / ${fmt(pixel(f, 3.0, 300, 90))}`);
  f = await T('slideU', 'red6.mp4', 'blue6.mp4');
  check('наезд сверху: сверху синий, снизу красный', near(pixel(f, 3.0, 160, 10), BLUE) && near(pixel(f, 3.0, 160, 170), RED), `${fmt(pixel(f, 3.0, 160, 10))} / ${fmt(pixel(f, 3.0, 160, 170))}`);
  f = await T('dipw', 'red6.mp4', 'blue6.mp4');
  check('белая вспышка: в центре перехода почти белый', pixel(f, 3.0, 160, 90).every((v) => v > 225), fmt(pixel(f, 3.0, 160, 90)));
  f = await T('dipb', 'red6.mp4', 'blue6.mp4');
  check('через чёрный: в центре перехода почти чёрный', pixel(f, 3.0, 160, 90).every((v) => v < 40), fmt(pixel(f, 3.0, 160, 90)));
  // ускоренный клип со «входом» в исходнике: запас кадров пересчитывается с учётом скорости
  f = (await render('tr_speed', [V('a', 'red6.mp4', 'V1', 0, 3), V('b', 'blue6.mp4', 'V1', 3, 2, { in: 1, speed: 2, trans: { type: 'fade', dur: 1 } })])).out;
  const ms = pixel(f, 3.0, 160, 90);
  check('переход с ускоренным клипом: в середине смесь', ms[0] > 90 && ms[0] < 160 && ms[2] > 90 && ms[2] < 160, fmt(ms));
  f = (await render('tr_img', [{ ...base, id: 'ia', type: 'image', mediaId: 'i.png', track: 'V1', start: 0, dur: 3, scale: 100 }, { ...base, id: 'ib', type: 'text', track: 'V1', start: 3, dur: 3, trans: { type: 'slideL', dur: 1 } }], S0, { textImages: { ib: textUrl } })).out;
  check('переход между картинкой и текстом: рендер', fs.statSync(f).size > 500);
  const ra = await render('tr_audio', [V('a', 'v.mp4', 'V1', 0, 3), V('b', 'v.mp4', 'V1', 3, 3, { trans: { type: 'fade', dur: 1 } })]);
  check('переход: звук в стыке затухает', rms(ra.out, 2.95, 3.05) < rms(ra.out, 1.0, 1.5) - 6, `${rms(ra.out, 2.95, 3.05).toFixed(1)} дБ в стыке против ${rms(ra.out, 1.0, 1.5).toFixed(1)}`);
  // звук клипа с «входом» (in>0) после перехода: раньше после adelay кадры оставались без отметок времени (NOPTS),
  // atrim выбрасывал их, и звук второго клипа пропадал (а у соседа играл поверх него)
  const rb = await render('tr_audio_in', [V('a', 'v.mp4', 'V1', 0, 4), V('b', 'v.mp4', 'V1', 4, 4, { in: 2, trans: { type: 'fade', dur: 1 } })]);
  check('переход + вход в клип: звук второго клипа не пропадает', rms(rb.out, 5.0, 7.5) > -40 && rms(rb.out, 5.0, 7.5) > rms(rb.out, 1.0, 1.5) - 12, `${rms(rb.out, 5.0, 7.5).toFixed(1)} дБ во втором клипе против ${rms(rb.out, 1.0, 1.5).toFixed(1)} в первом`);

  // ---------- дополнительные дорожки (V4, A3…) ----------
  console.log('\n— Дополнительные дорожки —');
  const tracks5 = [{ id: 'V4', kind: 'video' }, { id: 'V3', kind: 'video' }, { id: 'V2', kind: 'video' }, { id: 'V1', kind: 'video' }, { id: 'A1', kind: 'audio' }, { id: 'A2', kind: 'audio' }, { id: 'A3', kind: 'audio' }];
  const ex = [V('lo', 'red6.mp4', 'V1', 0, 3), V('hi', 'blue6.mp4', 'V4', 0, 3)];
  f = (await render('extra_v', ex, S0, { tracks: tracks5 })).out;
  check('V4 лежит поверх V1', near(pixel(f, 1.5, 160, 90), [32, 48, 224]), fmt(pixel(f, 1.5, 160, 90)));
  f = (await render('extra_v_off', ex, S0, { tracks: tracks5.map((t) => (t.id === 'V4' ? { ...t, off: true } : t)) })).out;
  check('скрытая V4: виден нижний слой', near(pixel(f, 1.5, 160, 90), [224, 32, 32]), fmt(pixel(f, 1.5, 160, 90)));
  const aOn = await render('extra_a', [{ ...base, id: 'x3', type: 'audio', mediaId: 'tone.wav', track: 'A3', start: 0, dur: 3, in: 0 }], S0, { tracks: tracks5 });
  check('звук с дорожки A3 попадает в видео', rms(aOn.out, 0.5, 2.5) > -40, rms(aOn.out, 0.5, 2.5).toFixed(1) + ' дБ');
  const aOff = await render('extra_a_off', [V('bg', 'red6.mp4', 'V1', 0, 3), { ...base, id: 'x3', type: 'audio', mediaId: 'tone.wav', track: 'A3', start: 0, dur: 3, in: 0 }], S0, { tracks: tracks5.map((t) => (t.id === 'A3' ? { ...t, off: true } : t)) });
  check('выключенная дорожка A3 — тишина', rms(aOff.out, 0.5, 2.5) < -80, rms(aOff.out, 0.5, 2.5).toFixed(1) + ' дБ');

  // ---------- 3. ключевые кадры ----------
  console.log('\n— Ключевые кадры —');
  const kfClip = V('k', 'blue6.mp4', 'V1', 0, 4, { scale: 30, kf: { x: [{ t: 0, v: -30 }, { t: 2, v: 30 }], opacity: [{ t: 2, v: 100 }, { t: 4, v: 0 }] } });
  f = (await render('kf_pos', [kfClip])).out;
  check('позиция: в начале клип слева', near(pixel(f, 0.1, 64, 90), BLUE) && near(pixel(f, 0.1, 256, 90), [0, 0, 0], 30), `${fmt(pixel(f, 0.1, 64, 90))} / ${fmt(pixel(f, 0.1, 256, 90))}`);
  check('позиция: через 2 с клип справа', near(pixel(f, 2.0, 256, 90), BLUE) && near(pixel(f, 2.0, 64, 90), [0, 0, 0], 30), `${fmt(pixel(f, 2.0, 256, 90))} / ${fmt(pixel(f, 2.0, 64, 90))}`);
  check('прозрачность: к концу клип исчезает', pixel(f, 3.8, 256, 90).every((v) => v < 60), fmt(pixel(f, 3.8, 256, 90)));
  f = (await render('kf_scale', [V('k2', 'blue6.mp4', 'V1', 0, 4, { kf: { scale: [{ t: 0, v: 40 }, { t: 3, v: 100 }] } })])).out;
  check('масштаб: в начале мал, в конце заполняет кадр', near(pixel(f, 0.1, 30, 90), [0, 0, 0], 30) && near(pixel(f, 3.5, 30, 90), BLUE), `${fmt(pixel(f, 0.1, 30, 90))} / ${fmt(pixel(f, 3.5, 30, 90))}`);
  f = (await render('kf_rot', [V('k3', 'blue6.mp4', 'V1', 0, 4, { scale: 30, kf: { rot: [{ t: 0, v: 0 }, { t: 2, v: 90 }], scale: [{ t: 0, v: 30 }, { t: 2, v: 30 }] } })])).out;
  check('поворот и масштаб по ключам: центр на месте', near(pixel(f, 1.0, 160, 90), BLUE), fmt(pixel(f, 1.0, 160, 90)));
  const kfV = { ...base, id: 'kv', type: 'audio', mediaId: 'tone.wav', track: 'A1', start: 0, dur: 4, in: 0, kf: { volume: [{ t: 0, v: 100 }, { t: 3, v: 0 }] } };
  f = (await render('kf_vol', [V('bg', 'blue6.mp4', 'V1', 0, 4), kfV])).out;
  check('громкость по ключам: затихает', rms(f, 0.2, 0.7) > rms(f, 3.2, 3.8) + 15, `${rms(f, 0.2, 0.7).toFixed(1)} дБ → ${rms(f, 3.2, 3.8).toFixed(1)} дБ`);

  // ---------- 4. хромакей ----------
  console.log('\n— Хромакей —');
  const bgRed = V('bg', 'red6.mp4', 'V1', 0, 3);
  const keyed = V('ck', 'gs.mp4', 'V2', 0, 3, { chroma: { on: true, color: '#00b140', sim: 40, soft: 10, spill: 0 } });
  f = (await render('chroma_on', [bgRed, keyed])).out;
  const plain = (await render('chroma_off', [bgRed, { ...keyed, chroma: { on: false } }])).out;
  check('хромакей выкл: виден зелёный фон', pixel(plain, 1, 10, 10)[1] > 120 && pixel(plain, 1, 10, 10)[0] < 80, fmt(pixel(plain, 1, 10, 10)));
  check('хромакей вкл: зелёный заменён нижним слоем', near(pixel(f, 1, 10, 10), RED, 50), fmt(pixel(f, 1, 10, 10)));
  check('хромакей вкл: объект сохранён', near(pixel(f, 1, 160, 90), [255, 210, 60], 50), fmt(pixel(f, 1, 160, 90)));
  f = (await render('chroma_spill', [bgRed, { ...keyed, chroma: { ...keyed.chroma, spill: 50 } }])).out;
  check('подавление отсветов: рендер', fs.statSync(f).size > 500);

  // ---------- 5. стабилизация ----------
  console.log('\n— Стабилизация —');
  const shaky = V('sh', 'shaky.mp4', 'V1', 0, 3.5);
  const y0 = ydif((await render('stab_off', [shaky])).out);
  if (caps.vidstab) {
    const r1 = await render('stab_vidstab', [{ ...shaky, stab: { on: true, strength: 60, crop: true } }]);
    check('vidstab: есть проход анализа', r1.pre.length === 1);
    const y1 = ydif(r1.out);
    check('vidstab: тряска уменьшилась', y1 < y0 * 0.8, `${y0.toFixed(2)} → ${y1.toFixed(2)}`);
  } else console.log('--   vidstab в этом ffmpeg недоступен — проверяется только запасной режим');
  const r2 = await render('stab_deshake', [{ ...shaky, stab: { on: true, strength: 60, crop: true } }], S0, { caps: { vidstab: false } });
  check('запасной режим deshake: рендер', r2.pre.length === 0 && fs.statSync(r2.out).size > 500);

  // ---------- 8. готовые анимации и 3D-кадры ----------
  console.log('\n— Готовые анимации (красный клип поверх синего фона) —');
  const bgB = V('bg', 'blue6.mp4', 'V1', 0, 6);
  const small = (o) => V('r', 'red6.mp4', 'V2', 0, 6, { scale: 40, ...o });
  let fa = (await render('anim_in', [bgB, small({ animIn: { id: 'slideL', dur: 1 } })])).out;
  check('«Въезд слева»: в начале клипа в центре виден фон', near(pixel(fa, 0.04, 160, 90), BLUE), fmt(pixel(fa, 0.04, 160, 90)));
  check('«Въезд слева»: после въезда в центре клип', near(pixel(fa, 2.0, 160, 90), RED), fmt(pixel(fa, 2.0, 160, 90)));
  fa = (await render('anim_out', [bgB, small({ animOut: { id: 'fade', dur: 1 } })])).out;
  check('«Исчезновение»: до выхода клип на месте', near(pixel(fa, 3.0, 160, 90), RED), fmt(pixel(fa, 3.0, 160, 90)));
  const fin = pixel(fa, 5.95, 160, 90);
  check('«Исчезновение»: к концу клип почти прозрачен', fin[2] > 150 && fin[0] < 100, fmt(fin));
  fa = (await render('anim_grow', [bgB, small({ animIn: { id: 'grow', dur: 1 } })])).out;
  check('«Рост из точки»: в начале клип крошечный (рядом с центром — фон)', near(pixel(fa, 0.05, 190, 90), BLUE), fmt(pixel(fa, 0.05, 190, 90)));
  check('«Рост из точки»: потом клип занимает своё место', near(pixel(fa, 2.0, 190, 90), RED), fmt(pixel(fa, 2.0, 190, 90)));
  fa = (await render('kf_bounce', [bgB, small({ kf: { x: [{ t: 0, v: 0, e: 'bounce.out' }, { t: 4, v: 20 }] } })])).out;
  check('ключи с плавностью «отскок»: в конце клип сдвинут вправо на 20% кадра', near(pixel(fa, 5.0, 230, 90), RED) && near(pixel(fa, 5.0, 100, 90), BLUE), fmt(pixel(fa, 5.0, 230, 90)));

  console.log('\n— 3D-кадры (PNG с прозрачностью от окна программы) —');
  const seqDir = P('seq'); fs.mkdirSync(seqDir, { recursive: true });
  sh(['-f', 'lavfi', '-i', 'color=c=0x00ff00:s=100x80:r=25:d=1.5,format=rgba,pad=320:180:110:50:color=0x00000000', '-start_number', '0', path.join(seqDir, 'm3d_x_%05d.png')]);
  const fm = (await render('m3d', [bgB, { ...base, id: 'x', type: 'model3d', mediaId: 'none', track: 'V2', start: 1, dur: 1.5 }], S0, { sequences: { x: { dir: seqDir, pattern: 'm3d_x_%05d.png' } } })).out;
  check('3D-слой: до старта виден только фон', near(pixel(fm, 0.5, 160, 90), BLUE), fmt(pixel(fm, 0.5, 160, 90)));
  check('3D-слой: во время клипа поверх фона зелёный объект, вокруг прозрачно', near(pixel(fm, 1.5, 160, 90), [0, 255, 0], 60) && near(pixel(fm, 1.5, 20, 20), BLUE), fmt(pixel(fm, 1.5, 160, 90)));
  check('3D-слой: после конца клипа снова фон', near(pixel(fm, 3.0, 160, 90), BLUE), fmt(pixel(fm, 3.0, 160, 90)));

  const failed = results.filter((x) => !x).length;
  console.log(failed ? `\nПровалено проверок: ${failed} из ${results.length}` : `\nВсе проверки пройдены (${results.length}).`);
  if (process.env.KEEP) console.log('Файлы:', tmp); else fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
