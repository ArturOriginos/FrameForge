'use strict';
// Сверка математики: значения ключевых кадров, плавность и готовые анимации считаются в окне (JS) и в ffmpeg (выражения)
// одинаково. Каждое выражение вычисляется настоящим ffmpeg (aevalsrc) и сравнивается с JS.
const { spawnSync } = require('child_process');
const S = require('../src/shared.js');
let bin = process.env.FFMPEG;
if (!bin) { try { bin = require('ffmpeg-static'); } catch (e) { bin = 'ffmpeg'; } }
// считает выражение ffmpeg через aevalsrc: t = n / 1000, возвращает массив значений
function evalExpr(expr, dur) {
  const r = spawnSync(bin, ['-v', 'error', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=1000:d=${dur}:c=mono`, '-f', 'f32le', '-'], { maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(String(r.stderr).slice(0, 400));
  const b = r.stdout, out = [];
  for (let i = 0; i + 4 <= b.length; i += 4) out.push(b.readFloatLE(i));
  return out;
}
let bad = 0, total = 0;
function cmp(name, expr, fn, dur) {
  const v = evalExpr(expr, dur);
  let maxd = 0;
  for (let n = 0; n < v.length; n += 7) maxd = Math.max(maxd, Math.abs(v[n] - fn(n / 1000)));
  total++;
  const ok = maxd < 2e-3;
  if (!ok) bad++;
  console.log((ok ? 'OK   ' : 'FAIL ') + name + ' maxdiff=' + maxd.toExponential(2) + ' len=' + expr.length);
}
const styles = ['linear', 'smooth', 'quad', 'cubic', 'sine', 'back', 'elastic', 'bounce'];
for (const s of styles) for (const d of (['linear', 'smooth'].includes(s) ? [null] : ['in', 'out', 'io'])) {
  const id = d ? s + '.' + d : s;
  const c = { dur: 3, kf: { x: [{ t: 0.2, v: -30, e: id }, { t: 1.7, v: 55 }] }, kfEase: 'smooth' };
  cmp('kf ' + id, S.kfExpr(c, 'x', 't'), (t) => S.kfValue(c, 'x', t), 2);
}
// несколько ключей с разной плавностью + ступенька
{
  const c = { dur: 4, kf: { scale: [{ t: 0, v: 40, e: 'bounce.out' }, { t: 1, v: 120, e: 'hold' }, { t: 2, v: 60, e: 'elastic.io' }, { t: 3, v: 100 }] }, kfEase: 'linear' };
  cmp('kf multi', S.kfExpr(c, 'scale', 't'), (t) => S.kfValue(c, 'scale', t), 3.5);
}
// анимации появления/исчезновения/циклы: проверяем каждый канал
for (const pr of S.ANIM_PRESETS) {
  const c = { dur: 2.4, start: 0, animIn: { id: pr.id, dur: 0.8 }, animOut: { id: pr.id, dur: 0.6 }, kf: {} };
  const E = S.animExpr(c, 't');
  for (const ch of ['dx', 'dy', 'rot', 'sc', 'al']) {
    const used = ch === 'dx' ? pr.dx : ch === 'dy' ? pr.dy : ch === 'rot' ? pr.rot : ch === 'sc' ? pr.sc : pr.al;
    if (used === undefined) { if (E[ch] !== null) { bad++; console.log('FAIL ' + pr.id + ' лишний канал ' + ch); } continue; }
    cmp(`preset ${pr.id}.${ch}`, E[ch], (t) => S.animState(c, t)[ch], 2.4);
  }
}
for (const L of S.ANIM_LOOPS) {
  const c = { dur: 3, animLoop: { id: L.id, amt: 1.3, speed: 0.8 }, kf: {} };
  const E = S.animExpr(c, 't');
  for (const ch of ['dx', 'dy', 'rot', 'sc', 'al']) if (E[ch]) cmp(`loop ${L.id}.${ch}`, E[ch], (t) => S.animState(c, t)[ch], 3);
}
console.log(bad ? `ПРОВАЛЕНО ${bad} из ${total}` : `Все ${total} сравнений совпали`);
process.exit(bad ? 1 : 0);
