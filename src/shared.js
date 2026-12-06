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
    { id: 'slideL', e: 'quad.out', name: 'Наезд слева', kind: 'slide', dx: -1, dy: 0 },
    { id: 'slideR', e: 'quad.out', name: 'Наезд справа', kind: 'slide', dx: 1, dy: 0 },
    { id: 'slideU', e: 'quad.out', name: 'Наезд сверху', kind: 'slide', dx: 0, dy: -1 },
    { id: 'slideD', e: 'quad.out', name: 'Наезд снизу', kind: 'slide', dx: 0, dy: 1 },
    { id: 'pushL', name: 'Выталкивание влево', kind: 'push', dx: 1, dy: 0 },
    { id: 'pushR', name: 'Выталкивание вправо', kind: 'push', dx: -1, dy: 0 },
    { id: 'pushU', name: 'Выталкивание вверх', kind: 'push', dx: 0, dy: 1 },
    { id: 'pushD', name: 'Выталкивание вниз', kind: 'push', dx: 0, dy: -1 },
  ];
  const TRANS_BY_ID = Object.fromEntries(TRANSITIONS.map((t) => [t.id, t]));
  const ANIM_DUR = 0.6; // длительность «въезда» клипа (поле anim), сек
  const end = (c) => c.start + c.dur;
  const isVis = (c) => c.type !== 'audio' && c.type !== 'model3d';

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

  /* ---------- плавность (easing) ---------- */
  // Идентификатор: «стиль» или «стиль.направление» (in / out / io). Линейная, S-кривая и ступенька — без направления.
  const EASE_STYLES = [
    { id: 'linear', name: 'Линейная' },
    { id: 'smooth', name: 'Плавная (S-кривая)' },
    { id: 'hold', name: 'Ступенька (без перехода)' },
    { id: 'quad', name: 'Квадратичная', dir: true },
    { id: 'cubic', name: 'Кубическая', dir: true },
    { id: 'sine', name: 'Синусоидальная', dir: true },
    { id: 'back', name: 'С заносом', dir: true },
    { id: 'elastic', name: 'Упругая', dir: true },
    { id: 'bounce', name: 'Отскок', dir: true },
  ];
  const EASE_DIRS = [['in', 'Вход'], ['out', 'Выход'], ['io', 'Вход-выход']];
  const EASE_BY_ID = Object.fromEntries(EASE_STYLES.map((e) => [e.id, e]));
  function parseEase(id) {
    const [s, d] = String(id || 'smooth').split('.');
    const st = EASE_BY_ID[s];
    if (!st) return { s: 'smooth', d: null };
    return { s, d: st.dir ? (d === 'in' || d === 'io' ? d : 'out') : null };
  }
  const easeName = (id) => {
    const { s, d } = parseEase(id);
    return EASE_BY_ID[s].name + (d ? ' · ' + EASE_DIRS.find((x) => x[0] === d)[1].toLowerCase() : '');
  };
  const bounceOut = (x) => {
    const n = 7.5625, d = 2.75;
    if (x < 1 / d) return n * x * x;
    if (x < 2 / d) { x -= 1.5 / d; return n * x * x + 0.75; }
    if (x < 2.5 / d) { x -= 2.25 / d; return n * x * x + 0.9375; }
    x -= 2.625 / d; return n * x * x + 0.984375;
  };
  const EASE_IN = {
    quad: (x) => x * x,
    cubic: (x) => x * x * x,
    sine: (x) => 1 - Math.cos((x * Math.PI) / 2),
    back: (x) => 2.70158 * x * x * x - 1.70158 * x * x,
    elastic: (x) => (x <= 0 ? 0 : x >= 1 ? 1 : -Math.pow(2, 10 * x - 10) * Math.sin((10 * x - 10.75) * ((2 * Math.PI) / 3))),
    bounce: (x) => 1 - bounceOut(1 - x),
  };
  /** Прогресс 0..1 → «выровненный» прогресс (может выходить за 0..1 у «заноса» и «упругой»). */
  function easeFn(id, p) {
    p = clamp(p, 0, 1);
    const { s, d } = parseEase(id);
    if (s === 'linear') return p;
    if (s === 'smooth') return p * p * (3 - 2 * p);
    if (s === 'hold') return p < 1 ? 0 : 1;
    const f = EASE_IN[s];
    if (d === 'in') return f(p);
    if (d === 'io') return p < 0.5 ? f(2 * p) / 2 : 1 - f(2 - 2 * p) / 2;
    return 1 - f(1 - p);
  }
  const BO = (Y) => `if(lt(${Y},0.363636),7.5625*${Y}*${Y},if(lt(${Y},0.727273),7.5625*(${Y}-0.545455)*(${Y}-0.545455)+0.75,if(lt(${Y},0.909091),7.5625*(${Y}-0.818182)*(${Y}-0.818182)+0.9375,7.5625*(${Y}-0.954545)*(${Y}-0.954545)+0.984375)))`;
  const EASE_IN_EXPR = {
    quad: (X) => `((${X})*(${X}))`,
    cubic: (X) => `pow(${X},3)`,
    sine: (X) => `(1-cos((${X})*PI/2))`,
    back: (X) => `(2.70158*pow(${X},3)-1.70158*pow(${X},2))`,
    elastic: (X) => `if(lte(${X},0),0,if(gte(${X},1),1,-pow(2,10*(${X})-10)*sin((10*(${X})-10.75)*2.0943951)))`,
    bounce: (X) => `(1-${BO(`(1-(${X}))`)})`,
  };
  /** То же самое в виде выражения ffmpeg; P — выражение прогресса, уже ограниченное 0..1. */
  function easeExpr(id, P) {
    const { s, d } = parseEase(id);
    if (s === 'linear') return P;
    if (s === 'smooth') return `(${P}*${P}*(3-2*${P}))`;
    if (s === 'hold') return `lt(${P},1)*0+gte(${P},1)`;
    const IN = EASE_IN_EXPR[s];
    if (d === 'in') return IN(P);
    if (d === 'io') return `if(lt(${P},0.5),${IN(`(2*${P})`)}/2,1-${IN(`(2-2*${P})`)}/2)`;
    return `(1-${IN(`(1-${P})`)})`;
  }

  /* ---------- ключевые кадры ---------- */
  // Свойства, которые можно анимировать. Для 3D-моделей добавляются z, rotX, rotY (рисует окно, не ffmpeg).
  const KF_PROPS = ['scale', 'x', 'y', 'rot', 'opacity', 'volume', 'z', 'rotX', 'rotY'];
  const PROP_META = {
    x: { name: 'Позиция X', short: 'Позиция X', unit: '%', min: -100, max: 100, step: 0.5, def: 0 },
    y: { name: 'Позиция Y', short: 'Позиция Y', unit: '%', min: -100, max: 100, step: 0.5, def: 0 },
    scale: { name: 'Масштаб', short: 'Масштаб', unit: '%', min: 5, max: 400, step: 1, def: 100 },
    rot: { name: 'Поворот', short: 'Поворот', unit: '°', min: -720, max: 720, step: 1, def: 0 },
    opacity: { name: 'Прозрачность', short: 'Непрозр.', unit: '%', min: 0, max: 100, step: 1, def: 100 },
    volume: { name: 'Громкость', short: 'Громкость', unit: '%', min: 0, max: 200, step: 1, def: 100 },
    z: { name: 'Глубина (Z)', short: 'Глубина Z', unit: '%', min: -90, max: 300, step: 1, def: 0 },
    rotX: { name: 'Наклон вперёд-назад (X)', short: 'Наклон X', unit: '°', min: -720, max: 720, step: 1, def: 0 },
    rotY: { name: 'Поворот вокруг оси Y', short: 'Поворот Y', unit: '°', min: -720, max: 720, step: 1, def: 0 },
  };
  /** Какие свойства показывает редактор анимации для клипа этого типа. */
  function animProps(c) {
    if (c.type === 'audio') return ['volume'];
    if (c.type === 'model3d') return ['x', 'y', 'z', 'scale', 'rotX', 'rotY', 'rot', 'opacity'];
    if (c.type === 'video') return ['x', 'y', 'scale', 'rot', 'opacity', 'volume'];
    return ['x', 'y', 'scale', 'rot', 'opacity'];
  }
  const kfList = (c, prop) => { const k = c.kf && c.kf[prop]; return k && k.length ? k : null; };
  const keyEase = (a, c) => (a && a.e) || c.kfEase || 'smooth';
  const propDef = (c, prop) => (c[prop] !== undefined ? c[prop] : PROP_META[prop].def);

  /** Значение свойства в момент tl (секунды от начала клипа). */
  function kfValue(c, prop, tl) {
    const k = kfList(c, prop);
    if (!k) return propDef(c, prop);
    const n = k.length;
    if (tl <= k[0].t) return k[0].v;
    if (tl >= k[n - 1].t) return k[n - 1].v;
    for (let i = 0; i < n - 1; i++) {
      if (tl < k[i + 1].t) {
        const a = k[i], b = k[i + 1];
        return a.v + (b.v - a.v) * easeFn(keyEase(a, c), (tl - a.t) / (b.t - a.t));
      }
    }
    return k[n - 1].v;
  }

  /** То же значение в виде выражения ffmpeg; T — выражение «секунды от начала клипа». */
  function kfExpr(c, prop, T) {
    const k = kfList(c, prop);
    if (!k) return null;
    const f = (v) => Number(v).toFixed(4);
    const n = k.length;
    if (n === 1) return `(${f(k[0].v)})`;
    const seg = (i) => {
      const a = k[i], b = k[i + 1], mode = keyEase(a, c);
      if (parseEase(mode).s === 'hold') return `(${f(a.v)})`;
      const P = `min(1,max(0,(${T}-(${f(a.t)}))/${f(b.t - a.t)}))`;
      return `((${f(a.v)})+(${f(b.v - a.v)})*${easeExpr(mode, P)})`;
    };
    let expr = `(${f(k[n - 1].v)})`;
    for (let i = n - 2; i >= 0; i--) expr = `if(lt(${T},${f(k[i + 1].t)}),${seg(i)},${expr})`;
    return expr;
  }

  /** Вставляет/обновляет ключевой кадр. Новый ключ наследует плавность предыдущего. */
  function kfSet(c, prop, tl, v) {
    c.kf = c.kf || {};
    const k = (c.kf[prop] = c.kf[prop] || []);
    const hit = k.find((x) => Math.abs(x.t - tl) < 0.02);
    if (hit) hit.v = v;
    else {
      const prev = [...k].reverse().find((x) => x.t < tl);
      const nk = { t: +tl.toFixed(3), v };
      if (prev && prev.e) nk.e = prev.e;
      k.push(nk); k.sort((a, b) => a.t - b.t);
    }
  }
  function kfRemove(c, prop, tl) {
    const k = kfList(c, prop);
    if (!k) return;
    c.kf[prop] = k.filter((x) => Math.abs(x.t - tl) >= 0.02);
    if (!c.kf[prop].length) delete c.kf[prop];
  }
  const kfHas = (c, prop, tl) => { const k = kfList(c, prop); return !!k && k.some((x) => Math.abs(x.t - tl) < 0.02); };
  /** Все моменты, где у клипа есть хоть один ключ (по возрастанию). */
  function kfTimes(c) {
    const set = new Set();
    for (const p of Object.keys(c.kf || {})) for (const k of c.kf[p]) set.add(+k.t.toFixed(3));
    return [...set].sort((a, b) => a - b);
  }
  /** Переносит ключи из момента a в момент b (для одного свойства или для всех). Возвращает false, если место занято. */
  function kfMove(c, a, b, prop) {
    const props = prop ? [prop] : Object.keys(c.kf || {});
    for (const p of props) {
      const k = kfList(c, p);
      if (!k) continue;
      if (Math.abs(a - b) > 0.02 && k.some((x) => Math.abs(x.t - b) < 0.02 && Math.abs(x.t - a) >= 0.02)) return false;
    }
    for (const p of props) {
      const k = kfList(c, p);
      if (!k) continue;
      for (const x of k) if (Math.abs(x.t - a) < 0.02) x.t = +b.toFixed(3);
      k.sort((m, n) => m.t - n.t);
    }
    return true;
  }
  /** Сдвиг времени всех ключей (при обрезке слева) и масштабирование (при смене скорости). */
  function kfShift(c, delta) { for (const p of Object.keys(c.kf || {})) for (const k of c.kf[p]) k.t = +(k.t + delta).toFixed(3); }
  function kfScale(c, ratio) { for (const p of Object.keys(c.kf || {})) for (const k of c.kf[p]) k.t = +(k.t * ratio).toFixed(3); }
  /** Разрез клипа в точке d (секунды от начала): возвращает ключи для правой части. */
  function kfSplit(c, d) {
    const right = {};
    for (const p of Object.keys(c.kf || {})) {
      const v = kfValue(c, p, d), k = c.kf[p];
      const prev = [...k].reverse().find((x) => x.t <= d + 0.02);
      const e = prev && prev.e;
      const left = k.filter((x) => x.t < d - 0.02);
      const rest = k.filter((x) => x.t > d + 0.02).map((x) => ({ ...x, t: +(x.t - d).toFixed(3) }));
      left.push(e ? { t: +d.toFixed(3), v, e } : { t: +d.toFixed(3), v });
      right[p] = [e ? { t: 0, v, e } : { t: 0, v }, ...rest];
      c.kf[p] = left;
    }
    return right;
  }

  /* ---------- библиотека готовых анимаций ---------- */
  // Каждая запись — «скрытое» состояние в начале появления: dx, dy — сдвиг (в долях ширины/высоты кадра),
  // rot — поворот (°), sc — множитель размера, al — прозрачность (0..1). Появление идёт из этого состояния
  // к обычному, исчезновение — то же самое в обратную сторону. e — плавность появления.
  const ANIM_PRESETS = [
    { id: 'fade', inName: 'Появление', outName: 'Исчезновение', al: 0, e: 'linear' },
    { id: 'slideL', e: 'quad.out', inName: 'Въезд слева', outName: 'Выезд влево', dx: -1 },
    { id: 'slideR', e: 'quad.out', inName: 'Въезд справа', outName: 'Выезд вправо', dx: 1 },
    { id: 'slideU', e: 'quad.out', inName: 'Въезд сверху', outName: 'Выезд вверх', dy: -1 },
    { id: 'slideD', e: 'quad.out', inName: 'Въезд снизу', outName: 'Выезд вниз', dy: 1 },
    { id: 'driftL', inName: 'Плавно слева', outName: 'Плавно влево', dx: -0.18, al: 0, e: 'quad.out' },
    { id: 'driftR', inName: 'Плавно справа', outName: 'Плавно вправо', dx: 0.18, al: 0, e: 'quad.out' },
    { id: 'driftU', inName: 'Плавно сверху', outName: 'Плавно вверх', dy: -0.18, al: 0, e: 'quad.out' },
    { id: 'driftD', inName: 'Плавно снизу', outName: 'Плавно вниз', dy: 0.18, al: 0, e: 'quad.out' },
    { id: 'zoomIn', inName: 'Увеличение', outName: 'Уменьшение', sc: 0.35, al: 0 },
    { id: 'zoomOut', inName: 'Уменьшение', outName: 'Увеличение', sc: 1.7, al: 0 },
    { id: 'grow', inName: 'Рост из точки', outName: 'Схлопывание', sc: 0.02 },
    { id: 'pop', inName: 'Всплытие с отскоком', outName: 'Втягивание', sc: 0.02, e: 'back.out' },
    { id: 'elastic', inName: 'Резинка', outName: 'Резкое сжатие', sc: 0.02, e: 'elastic.out' },
    { id: 'bounceD', inName: 'Падение с отскоком', outName: 'Подброс вверх', dy: -1, e: 'bounce.out' },
    { id: 'bounceU', inName: 'Подскок снизу', outName: 'Падение вниз', dy: 1, e: 'bounce.out' },
    { id: 'bounceL', inName: 'Отскок слева', outName: 'Откат влево', dx: -1, e: 'bounce.out' },
    { id: 'bounceR', inName: 'Отскок справа', outName: 'Откат вправо', dx: 1, e: 'bounce.out' },
    { id: 'spin', inName: 'Вращение с ростом', outName: 'Вращение с уходом', sc: 0.02, rot: -360, al: 0 },
    { id: 'whirl', inName: 'Вихрь', outName: 'Воронка', sc: 0.02, rot: 720, e: 'quad.out' },
    { id: 'turnL', inName: 'Поворот слева', outName: 'Поворот влево', rot: -90, al: 0 },
    { id: 'turnR', inName: 'Поворот справа', outName: 'Поворот вправо', rot: 90, al: 0 },
    { id: 'swingL', inName: 'Въезд с поворотом слева', outName: 'Выезд с поворотом влево', dx: -1, rot: -45 },
    { id: 'swingR', inName: 'Въезд с поворотом справа', outName: 'Выезд с поворотом вправо', dx: 1, rot: 45 },
    { id: 'rise', inName: 'Всплытие', outName: 'Погружение', dy: 0.15, al: 0, e: 'quad.out' },
    { id: 'sink', inName: 'Опускание', outName: 'Подъём', dy: -0.15, al: 0, e: 'quad.out' },
    { id: 'swoopL', inName: 'Влёт сверху-слева', outName: 'Вылет вверх-влево', dx: -1, dy: -0.6, rot: -20 },
    { id: 'swoopR', inName: 'Влёт сверху-справа', outName: 'Вылет вверх-вправо', dx: 1, dy: -0.6, rot: 20 },
    { id: 'tilt', inName: 'Наклон', outName: 'Опрокидывание', rot: 18, dy: 0.12, al: 0, e: 'back.out' },
    { id: 'slam', inName: 'Удар камеры', outName: 'Отлёт камеры', sc: 3, al: 0, e: 'cubic.out' },
  ];
  const PRESET_BY_ID = Object.fromEntries(ANIM_PRESETS.map((p) => [p.id, p]));
  const presetEase = (p) => p.e || 'cubic.out';
  // Циклические анимации действуют на протяжении всего клипа. a — размах, f — частота (Гц), lin — градусов в секунду.
  const ANIM_LOOPS = [
    { id: 'pulse', name: 'Пульс', sc: { a: 0.08, f: 1.2 } },
    { id: 'breathe', name: 'Дыхание', sc: { a: 0.05, f: 0.5 } },
    { id: 'zoomLoop', name: 'Приближение-отдаление', sc: { a: 0.15, f: 0.35 } },
    { id: 'wobble', name: 'Покачивание', rot: { a: 6, f: 1.4 } },
    { id: 'swing', name: 'Маятник', rot: { a: 14, f: 0.7 } },
    { id: 'float', name: 'Парение', dy: { a: 0.025, f: 0.6 } },
    { id: 'sway', name: 'Дрейф вбок', dx: { a: 0.03, f: 0.5 } },
    { id: 'shake', name: 'Тряска', dx: { a: 0.008, f: 9 }, dy: { a: 0.006, f: 11 } },
    { id: 'blink', name: 'Мигание', al: { a: 0.65, f: 1.5 } },
    { id: 'spinSlow', name: 'Медленное вращение', rot: { lin: 40 } },
    { id: 'spinFast', name: 'Быстрое вращение', rot: { lin: 180 } },
  ];
  const LOOP_BY_ID = Object.fromEntries(ANIM_LOOPS.map((p) => [p.id, p]));
  const animDurIn = (c) => clamp((c.animIn && c.animIn.dur) || ANIM_DUR, 0.05, Math.max(0.05, c.dur));
  const animDurOut = (c) => clamp((c.animOut && c.animOut.dur) || ANIM_DUR, 0.05, Math.max(0.05, c.dur));

  /** Состояние появления: p = 0 — «скрытое», p = 1 — обычное. */
  function animCurve(pr, p) {
    const h = 1 - easeFn(presetEase(pr), p);
    return { dx: (pr.dx || 0) * h, dy: (pr.dy || 0) * h, rot: (pr.rot || 0) * h, sc: 1 + ((pr.sc === undefined ? 1 : pr.sc) - 1) * h, al: 1 + ((pr.al === undefined ? 1 : pr.al) - 1) * h };
  }
  function loopState(c, tl) {
    const L = c.animLoop && LOOP_BY_ID[c.animLoop.id];
    const s = { dx: 0, dy: 0, rot: 0, sc: 1, al: 1 };
    if (!L) return s;
    const amt = c.animLoop.amt ?? 1, spd = c.animLoop.speed ?? 1;
    const w = (ch) => Math.sin(2 * Math.PI * ch.f * spd * tl);
    if (L.dx) s.dx = L.dx.a * amt * w(L.dx);
    if (L.dy) s.dy = L.dy.a * amt * w(L.dy);
    if (L.rot) s.rot = L.rot.lin !== undefined ? L.rot.lin * spd * amt * tl : L.rot.a * amt * w(L.rot);
    if (L.sc) s.sc = 1 + L.sc.a * amt * w(L.sc);
    if (L.al) s.al = 1 - Math.min(1, L.al.a * amt) * (0.5 + 0.5 * w(L.al));
    return s;
  }
  /** Итог всех анимаций клипа в момент tl (сек от начала клипа): dx, dy — доли кадра, rot — °, sc, al — множители. */
  function animState(c, tl) {
    const s = { dx: 0, dy: 0, rot: 0, sc: 1, al: 1 };
    const add = (o) => { s.dx += o.dx; s.dy += o.dy; s.rot += o.rot; s.sc *= o.sc; s.al *= o.al; };
    const pin = c.animIn && PRESET_BY_ID[c.animIn.id], pout = c.animOut && PRESET_BY_ID[c.animOut.id];
    if (pin) add(animCurve(pin, tl / animDurIn(c)));
    if (pout) { const d = animDurOut(c); add(animCurve(pout, 1 - clamp((tl - (c.dur - d)) / d, 0, 1))); }
    if (c.animLoop && LOOP_BY_ID[c.animLoop.id]) add(loopState(c, tl));
    s.sc = Math.max(0.0001, s.sc); s.al = clamp(s.al, 0, 1);
    return s;
  }
  /** Старые проекты хранили «въезд» в поле anim — переносим в animIn. */
  function migrateClip(c) {
    if (c.anim && c.anim !== 'none' && !c.animIn && PRESET_BY_ID[c.anim]) c.animIn = { id: c.anim, dur: ANIM_DUR };
    if (c.anim) c.anim = 'none';
    return c;
  }
  const hasAnim = (c) => !!((c.animIn && PRESET_BY_ID[c.animIn.id]) || (c.animOut && PRESET_BY_ID[c.animOut.id]) || (c.animLoop && LOOP_BY_ID[c.animLoop.id]));

  /** То же в виде выражений ffmpeg (null — канал не затронут). Tl — выражение «секунды от начала клипа». */
  function animExpr(c, Tl) {
    const f = (v) => Number(v).toFixed(4);
    const ch = { dx: [], dy: [], rot: [], sc: [], al: [] };
    const addPreset = (pr, P) => {
      const h = `(1-${easeExpr(presetEase(pr), P)})`;
      if (pr.dx) ch.dx.push(`(${f(pr.dx)}*${h})`);
      if (pr.dy) ch.dy.push(`(${f(pr.dy)}*${h})`);
      if (pr.rot) ch.rot.push(`(${f(pr.rot)}*${h})`);
      if (pr.sc !== undefined && pr.sc !== 1) ch.sc.push(`(1+(${f(pr.sc - 1)})*${h})`);
      if (pr.al !== undefined && pr.al !== 1) ch.al.push(`(1+(${f(pr.al - 1)})*${h})`);
    };
    const pin = c.animIn && PRESET_BY_ID[c.animIn.id], pout = c.animOut && PRESET_BY_ID[c.animOut.id];
    if (pin) addPreset(pin, `min(1,max(0,(${Tl})/${f(animDurIn(c))}))`);
    if (pout) { const d = animDurOut(c); addPreset(pout, `(1-min(1,max(0,((${Tl})-${f(c.dur - d)})/${f(d)})))`); }
    const L = c.animLoop && LOOP_BY_ID[c.animLoop.id];
    if (L) {
      const amt = c.animLoop.amt ?? 1, spd = c.animLoop.speed ?? 1;
      const w = (x) => `sin(2*PI*${f(x.f * spd)}*(${Tl}))`;
      if (L.dx) ch.dx.push(`(${f(L.dx.a * amt)}*${w(L.dx)})`);
      if (L.dy) ch.dy.push(`(${f(L.dy.a * amt)}*${w(L.dy)})`);
      if (L.rot) ch.rot.push(L.rot.lin !== undefined ? `(${f(L.rot.lin * spd * amt)}*(${Tl}))` : `(${f(L.rot.a * amt)}*${w(L.rot)})`);
      if (L.sc) ch.sc.push(`(1+${f(L.sc.a * amt)}*${w(L.sc)})`);
      if (L.al) ch.al.push(`(1-${f(Math.min(1, L.al.a * amt))}*(0.5+0.5*${w(L.al)}))`);
    }
    const sum = (a) => (a.length ? '(' + a.join('+') + ')' : null);
    const prod = (a) => (a.length ? '(' + a.join('*') + ')' : null);
    const out = { dx: sum(ch.dx), dy: sum(ch.dy), rot: sum(ch.rot), sc: prod(ch.sc), al: prod(ch.al) };
    if (out.sc) out.sc = `max(0.0001,${out.sc})`;
    if (out.al) out.al = `min(1,max(0,${out.al}))`;
    return out;
  }

  return {
    TRANSITIONS, TRANS_BY_ID, ANIM_DUR, KF_PROPS, PROP_META, EASE_STYLES, EASE_DIRS, ANIM_PRESETS, PRESET_BY_ID, ANIM_LOOPS, LOOP_BY_ID,
    adjacentPrev, adjacentNext, maxTransDur, layout, flashes, easeOut, clamp,
    parseEase, easeName, easeFn, easeExpr, animProps, kfList, kfValue, kfExpr, kfSet, kfRemove, kfHas, kfTimes, kfMove, kfShift, kfScale, kfSplit,
    animCurve, animState, animExpr, hasAnim, migrateClip, animDurIn, animDurOut, loopState,
  };
});
