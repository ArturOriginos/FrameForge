'use strict';
// Общая логика предпросмотра и рендера: переходы между клипами и ключевые кадры.
// Подключается и в окне (как глобальный Shared), и в ffmpeg.js (через require).
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api; else root.Shared = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* ---------- переходы ---------- */
  // kind: fade — растворение; dipb — через чёрный; dipw — белая вспышка;
  // slide — новый клип «наезжает» сверху; push — новый клип выталкивает предыдущий.
  // dx, dy — сторона, с которой входит новый клип (-1 слева/сверху, +1 справа/снизу).
  const TRANSITIONS = [
    { id: 'fade', name: 'Растворение', kind: 'fade' },
    { id: 'dipb', name: 'Через чёрный', kind: 'dipb' },
    { id: 'dipw', name: 'Белая вспышка', kind: 'dipw' },
    { id: 'slideL', name: 'Наезд слева', kind: 'slide', dx: -1, dy: 0 },
    { id: 'slideR', name: 'Наезд справа', kind: 'slide', dx: 1, dy: 0 },
    { id: 'slideU', name: 'Наезд сверху', kind: 'slide', dx: 0, dy: -1 },
    { id: 'slideD', name: 'Наезд снизу', kind: 'slide', dx: 0, dy: 1 },
    { id: 'pushL', name: 'Выталкивание влево', kind: 'push', dx: 1, dy: 0 },
    { id: 'pushR', name: 'Выталкивание вправо', kind: 'push', dx: -1, dy: 0 },
    { id: 'pushU', name: 'Выталкивание вверх', kind: 'push', dx: 0, dy: 1 },
    { id: 'pushD', name: 'Выталкивание вниз', kind: 'push', dx: 0, dy: -1 },
  ];
  const TRANS_BY_ID = Object.fromEntries(TRANSITIONS.map((t) => [t.id, t]));
  const ANIM_DUR = 0.6; // длительность «въезда» клипа (поле anim), сек
  const end = (c) => c.start + c.dur;
  const isVis = (c) => c.type !== 'audio';

  /** Предыдущий клип, вплотную примыкающий слева на той же дорожке. */
  function adjacentPrev(clips, B) {
    let best = null, bd = 0.04;
    for (const c of clips) {
      if (c === B || c.track !== B.track || !isVis(c)) continue;
      const d = Math.abs(end(c) - B.start);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  function adjacentNext(clips, A) {
    let best = null, bd = 0.04;
    for (const c of clips) {
      if (c === A || c.track !== A.track || !isVis(c)) continue;
      const d = Math.abs(c.start - end(A));
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }
  const maxTransDur = (A, B) => Math.max(0.1, Math.min(A.dur, B.dur, 5));

  /** Для каждого клипа: насколько продлить показ (extL/extR), эффективные затухания и данные переходов. */
  function layout(clips) {
    const info = new Map();
    for (const c of clips) info.set(c.id, { extL: 0, extR: 0, fadeIn: c.fadeIn || 0, fadeOut: c.fadeOut || 0, afadeIn: c.fadeIn || 0, afadeOut: c.fadeOut || 0, tin: null, tout: null });
    for (const B of clips) {
      if (!B.trans || !isVis(B)) continue;
      const tt = TRANS_BY_ID[B.trans.type];
      const A = tt && adjacentPrev(clips, B);
      if (!A) continue;
      const d = clamp(B.trans.dur || 1, 0.1, maxTransDur(A, B));
      const t = { id: tt.id, kind: tt.kind, dx: tt.dx || 0, dy: tt.dy || 0, d, T: B.start, t0: B.start - d / 2, A, B };
      const ia = info.get(A.id), ib = info.get(B.id);
      ia.tout = t; ib.tin = t;
      if (tt.kind === 'fade' || tt.kind === 'slide' || tt.kind === 'push') { ib.extL = Math.max(ib.extL, d / 2); ia.extR = Math.max(ia.extR, d / 2); }
      if (tt.kind === 'dipb') { ib.fadeIn = Math.max(ib.fadeIn, d / 2); ia.fadeOut = Math.max(ia.fadeOut, d / 2); }
      ib.afadeIn = Math.max(ib.afadeIn, d / 2); ia.afadeOut = Math.max(ia.afadeOut, d / 2);
    }
    return info;
  }
  /** Белые вспышки (рисуются поверх всего кадра). */
  function flashes(info) {
    const out = [];
    for (const i of info.values()) if (i.tin && i.tin.kind === 'dipw') out.push(i.tin);
    return out;
  }
  const easeOut = (p) => (1 - p) * (1 - p); // 1 → 0, «остаток пути»

  /* ---------- ключевые кадры ---------- */
  const KF_PROPS = ['scale', 'x', 'y', 'rot', 'opacity', 'volume'];
  const kfList = (c, prop) => { const k = c.kf && c.kf[prop]; return k && k.length ? k : null; };
  const ease = (p, mode) => (mode === 'linear' ? p : mode === 'hold' ? 0 : p * p * (3 - 2 * p));

  /** Значение свойства в момент tl (секунды от начала клипа). */
  function kfValue(c, prop, tl) {
    const k = kfList(c, prop);
    if (!k) return c[prop];
    const n = k.length;
    if (tl <= k[0].t) return k[0].v;
    if (tl >= k[n - 1].t) return k[n - 1].v;
    for (let i = 0; i < n - 1; i++) {
      if (tl < k[i + 1].t) {
        const a = k[i], b = k[i + 1];
        return a.v + (b.v - a.v) * ease((tl - a.t) / (b.t - a.t), c.kfEase || 'smooth');
      }
    }
    return k[n - 1].v;
  }

  /** То же значение в виде выражения ffmpeg; T — выражение «секунды от начала клипа». */
  function kfExpr(c, prop, T) {
    const k = kfList(c, prop);
    if (!k) return null;
    const f = (v) => Number(v).toFixed(4);
    const n = k.length, mode = c.kfEase || 'smooth';
    if (n === 1) return `(${f(k[0].v)})`;
    const seg = (i) => {
      const a = k[i], b = k[i + 1];
      if (mode === 'hold') return `(${f(a.v)})`;
      const p = `min(1,max(0,(${T}-(${f(a.t)}))/${f(b.t - a.t)}))`;
      const e = mode === 'linear' ? p : `(${p}*${p}*(3-2*${p}))`;
      return `((${f(a.v)})+(${f(b.v - a.v)})*${e})`;
    };
    let expr = `(${f(k[n - 1].v)})`;
    for (let i = n - 2; i >= 0; i--) expr = `if(lt(${T},${f(k[i + 1].t)}),${seg(i)},${expr})`;
    return expr;
  }

  /** Вставляет/обновляет ключевой кадр. */
  function kfSet(c, prop, tl, v) {
    c.kf = c.kf || {};
    const k = (c.kf[prop] = c.kf[prop] || []);
    const hit = k.find((x) => Math.abs(x.t - tl) < 0.02);
    if (hit) hit.v = v; else { k.push({ t: +tl.toFixed(3), v }); k.sort((a, b) => a.t - b.t); }
  }
  function kfRemove(c, prop, tl) {
    const k = kfList(c, prop);
    if (!k) return;
    c.kf[prop] = k.filter((x) => Math.abs(x.t - tl) >= 0.02);
    if (!c.kf[prop].length) delete c.kf[prop];
  }
  const kfHas = (c, prop, tl) => { const k = kfList(c, prop); return !!k && k.some((x) => Math.abs(x.t - tl) < 0.02); };
  /** Сдвиг времени всех ключей (при обрезке слева) и масштабирование (при смене скорости). */
  function kfShift(c, delta) { for (const p of Object.keys(c.kf || {})) for (const k of c.kf[p]) k.t = +(k.t + delta).toFixed(3); }
  function kfScale(c, ratio) { for (const p of Object.keys(c.kf || {})) for (const k of c.kf[p]) k.t = +(k.t * ratio).toFixed(3); }
  /** Разрез клипа в точке d (секунды от начала): возвращает ключи для правой части. */
  function kfSplit(c, d) {
    const right = {};
    for (const p of Object.keys(c.kf || {})) {
      const v = kfValue(c, p, d), k = c.kf[p];
      const left = k.filter((x) => x.t < d - 0.02), rest = k.filter((x) => x.t > d + 0.02).map((x) => ({ t: +(x.t - d).toFixed(3), v: x.v }));
      left.push({ t: +d.toFixed(3), v });
      right[p] = [{ t: 0, v }, ...rest];
      c.kf[p] = left;
    }
    return right;
  }

  return { TRANSITIONS, TRANS_BY_ID, ANIM_DUR, KF_PROPS, adjacentPrev, adjacentNext, maxTransDur, layout, flashes, easeOut, kfList, kfValue, kfExpr, kfSet, kfRemove, kfHas, kfShift, kfScale, kfSplit, clamp };
});
