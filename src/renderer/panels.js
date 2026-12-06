'use strict';
/* ====== импорт и «Мои файлы» ====== */
async function importPaths(paths) {
  const added = [];
  for (const p of paths.filter(Boolean)) {
    const existing = S.proj.media.find((m) => m.path === p);
    if (existing) { added.push(existing); continue; }
    toast('Импорт: ' + p.split(/[\\/]/).pop(), 'info', 1800);
    const r = await window.ff.probe(p);
    if (!r.ok) { toast(r.error, 'err', 7000); continue; }
    const m = { id: uid(), ...r.media };
    if (m.kind === 'model' && !(await prepareModel(m))) continue;
    const firstVideo = m.kind === 'video' && !S.proj.clips.length && !S.proj.media.some((x) => x.kind === 'video');
    S.proj.media.push(m);
    added.push(m);
    if (firstVideo) { // как в Premiere: проект подстраивается под первое видео
      const fps = [24, 25, 30, 50, 60].reduce((a, b) => (Math.abs(b - m.fps) < Math.abs(a - m.fps) ? b : a));
      Object.assign(S.proj, { width: Math.round(m.w / 2) * 2, height: Math.round(m.h / 2) * 2, fps });
      Pre.resize(); histReset(); renderTopbar();
      toast(`Параметры проекта подстроены под видео: ${S.proj.width}×${S.proj.height}, ${fps} к/с`, 'ok');
    }
  }
  renderMedia();
  if (added.length) { setDirty(true); scheduleAutosave(); }
  return added;
}

/** Загружает 3D-модель, снимает миниатюру и запоминает сведения (число треугольников, анимации). */
async function prepareModel(m) {
  try {
    const model = await M3D.load(m.path);
    m.thumb = M3D.thumb(model);
    m.tris = model.info.tris; m.modelAnims = model.info.anims.length;
    return true;
  } catch (e) {
    toast(`Не удалось открыть 3D-модель «${m.name}»: ${e.message}`, 'err', 9000);
    return false;
  }
}

async function ensureMedia(path) {
  let m = S.proj.media.find((x) => x.path === path);
  if (m) return m;
  const r = await window.ff.probe(path);
  if (!r.ok) { toast(r.error, 'err'); return null; }
  m = { id: uid(), asset: true, ...r.media };
  if (m.kind === 'model' && !(await prepareModel(m))) return null;
  S.proj.media.push(m);
  renderMedia();
  return m;
}

function removeMedia(m) {
  const used = S.proj.clips.filter((c) => c.mediaId === m.id).length;
  const go = () => {
    S.proj.clips = S.proj.clips.filter((c) => c.mediaId !== m.id);
    S.proj.media = S.proj.media.filter((x) => x.id !== m.id);
    if (S.sel && !getClip(S.sel)) S.sel = null;
    renderMedia(); commit();
  };
  if (!used) { go(); return; }
  confirmBox('Убрать файл?', `Файл используется в проекте (клипов: ${used}). Они тоже будут удалены с таймлайна.`, 'Убрать', 'danger').then((ok) => ok && go());
}

function dragData(obj) { return (e) => { e.dataTransfer.setData('text/plain', JSON.stringify(obj)); e.dataTransfer.effectAllowed = 'copy'; }; }

function mediaThumb(m) {
  const t = el('div', { class: 'thumb' + (m.kind === 'image' ? ' checker' : '') + (m.kind === 'model' ? ' m3' : '') });
  if (m.thumb) t.style.backgroundImage = `url(${m.thumb})`;
  if (m.kind === 'image') t.style.backgroundSize = 'contain';
  if (!m.thumb) t.append(icon(m.kind === 'audio' ? 'music' : m.kind === 'model' ? 'cube' : 'film'));
  return t;
}

function renderMedia() {
  const g = $('#mediaGrid');
  g.innerHTML = '';
  const list = S.proj.media;
  $('#mediaEmpty').hidden = list.length > 0;
  for (const m of list) {
    const card = el('div', { class: 'card', draggable: 'true', title: m.name + '\nДвойной клик — добавить на таймлайн', ondragstart: dragData({ t: 'media', id: m.id }), ondblclick: () => addMediaClip(m) },
      mediaThumb(m),
      el('span', { class: 'badge' }, m.kind === 'image' ? 'фото' : m.kind === 'model' ? '3D' : fmtDur(m.dur)),
      el('div', { class: 'act' },
        el('button', { class: 'mini', title: 'Добавить на таймлайн', onclick: (e) => { e.stopPropagation(); addMediaClip(m); } }, icon('plus')),
        el('button', { class: 'mini', title: 'Убрать из проекта', onclick: (e) => { e.stopPropagation(); removeMedia(m); } }, icon('x'))),
      el('div', { class: 'nm' }, m.name));
    g.append(card);
  }
}

/* ====== библиотека ассетов ====== */
let previewAudio = null;
function renderLibrary() {
  const cats = S.assets.categories, pills = $('#libCats'), grid = $('#libGrid');
  pills.innerHTML = ''; grid.innerHTML = '';
  for (const c of cats) pills.append(el('button', { class: 'pill' + (c.id === S.libCat ? ' on' : ''), onclick: () => { S.libCat = c.id; renderLibrary(); } }, c.name));
  pills.append(el('button', { class: 'pill' + (S.libCat === 'anim' ? ' on' : ''), onclick: () => { S.libCat = 'anim'; renderLibrary(); } }, 'Анимации'));
  grid.classList.toggle('grid', S.libCat !== 'anim');
  if (S.libCat === 'anim') {
    grid.append(el('div', { class: 'hint', style: { marginBottom: '8px' } }, curClip() ? 'Выберите анимацию — она применится к выделенному клипу. Можно перетащить плитку на любой клип.' : 'Сначала выберите клип на таймлайне (или перетащите плитку прямо на клип).'), animGallery());
    return;
  }
  const cat = cats.find((c) => c.id === S.libCat) || cats[0];
  if (!cat) { grid.append(el('div', { class: 'empty' }, 'Библиотека пуста.')); return; }
  cat.items.forEach((it, i) => {
    let thumb;
    if (it.kind === 'text') {
      const p = it.props;
      thumb = el('div', { class: 'thumb' }, el('div', { class: 'tile-text' }, el('span', {
        style: {
          fontFamily: `"${p.font}", sans-serif`, color: p.color, fontWeight: p.bold ? 700 : 400, fontStyle: p.italic ? 'italic' : 'normal',
          background: p.bg ? hexA(p.bgColor, p.bgOpacity / 100) : 'none', webkitTextStroke: p.outline ? `${Math.min(2, p.outline / 4)}px ${p.outlineColor}` : '0',
          textShadow: p.shadow === 'glow' ? `0 0 8px ${p.color}, 0 0 16px ${p.color}` : p.shadow === 'soft' ? '0 2px 4px #000a' : 'none',
          textAlign: p.align,
        },
      }, p.text.split('\n')[0])));
    } else if (it.kind === 'transition') {
      const R = '#c0392b', B = '#2b4acb';
      const bgs = {
        fade: `linear-gradient(90deg,${R},${B})`, dipb: `linear-gradient(90deg,${R},#000 50%,${B})`, dipw: `linear-gradient(90deg,${R},#fff 50%,${B})`,
        slideL: `linear-gradient(90deg,${B} 45%,${R} 45%)`, slideR: `linear-gradient(270deg,${B} 45%,${R} 45%)`, slideU: `linear-gradient(180deg,${B} 45%,${R} 45%)`, slideD: `linear-gradient(0deg,${B} 45%,${R} 45%)`,
        pushL: `linear-gradient(90deg,${R} 50%,${B} 50%)`, pushR: `linear-gradient(90deg,${B} 50%,${R} 50%)`, pushU: `linear-gradient(180deg,${R} 50%,${B} 50%)`, pushD: `linear-gradient(180deg,${B} 50%,${R} 50%)`,
      };
      const arrow = { slideL: '→', slideR: '←', slideU: '↓', slideD: '↑', pushL: '←', pushR: '→', pushU: '↑', pushD: '↓' }[it.type] || '';
      const bg = bgs[it.type];
      thumb = el('div', { class: 'thumb trthumb', style: { background: bg } }, el('span', {}, arrow));
    } else if (it.kind === 'image') {
      thumb = el('div', { class: 'thumb checker' }, el('img', { src: fileURL(it.path), alt: it.name, draggable: 'false' }));
    } else if (it.kind === 'model') {
      thumb = el('div', { class: 'thumb m3' }, icon('cube'));
      const known = S.proj.media.find((x) => x.path === it.path);
      if (known && known.thumb) thumb.style.backgroundImage = `url(${known.thumb})`;
    } else {
      thumb = el('div', { class: 'thumb' }, icon('music'));
    }
    const act = el('div', { class: 'act' }, el('button', { class: 'mini', title: 'Добавить на таймлайн', onclick: (e) => { e.stopPropagation(); addAsset(cat.id, i); } }, icon('plus')));
    if (it.kind === 'audio') act.append(el('button', { class: 'mini', title: 'Прослушать', onclick: (e) => { e.stopPropagation(); if (previewAudio) previewAudio.pause(); previewAudio = new Audio(fileURL(it.path)); previewAudio.play(); } }, icon('play')));
    grid.append(el('div', { class: 'card', draggable: 'true', title: it.name + (it.kind === 'transition' ? '\nВыберите клип у стыка и нажмите «+» (или перетащите на стык)' : '\nДвойной клик или «+» — добавить'), ondragstart: dragData({ t: 'asset', cat: cat.id, i }), ondblclick: () => addAsset(cat.id, i) }, thumb, act, el('div', { class: 'nm' }, it.name)));
  });
}

async function addAsset(catId, i, opts = {}) {
  const cat = S.assets.categories.find((c) => c.id === catId), it = cat && cat.items[i];
  if (!it) return;
  if (it.kind === 'text') { addTextClip(it, opts.start, opts.track); return; }
  if (it.kind === 'transition') { applyTransition(it.type, it.dur, opts.start); return; }
  const m = await ensureMedia(it.path);
  if (!m) return;
  addMediaClip(m, { ...opts, high: cat.id === 'overlay' || cat.id === 'shape', props: { name: it.name, dur: it.kind === 'image' ? it.dur : undefined, scale: it.scale } });
}

/* ====== инспектор ====== */
const live = () => { Pre.draw(); renderTimeline(); };
const cur = () => getClip(S.sel);

function ctlSlider(label, { get, set, min, max, step = 1, def, title }) {
  const v0 = get();
  const rng = el('input', { type: 'range', min, max, step, value: v0 });
  const num = el('input', { type: 'number', min, max, step, value: round(v0) });
  rng.addEventListener('input', () => { num.value = round(rng.value); set(+rng.value); live(); });
  rng.addEventListener('change', () => commit());
  num.addEventListener('change', () => { const v = clamp(parseFloat(num.value) || 0, min, max); num.value = v; rng.value = v; set(v); live(); commit(); });
  return el('div', { class: 'row' }, el('label', { title: title || (def !== undefined ? 'Двойной клик — сбросить' : ''), ondblclick: () => { if (def !== undefined) { set(def); commit(); } } }, label), rng, num);
}
/** Ползунок с секундомером: включает анимацию свойства по ключевым кадрам (как в Premiere). */
function ctlKfSlider(label, prop, { min, max, step = 1, def }) {
  const c = cur(), tl = clamp(S.t - c.start, 0, c.dur), animated = !!Shared.kfList(c, prop);
  const v0 = Shared.kfValue(c, prop, tl);
  const rng = el('input', { type: 'range', min, max, step, value: v0 });
  const num = el('input', { type: 'number', min, max, step, value: round(v0, 1) });
  const setVal = (v) => setPropValue(cur(), prop, v);
  rng.addEventListener('input', () => { num.value = round(rng.value, 1); setVal(+rng.value); live(); });
  rng.addEventListener('change', () => commit());
  num.addEventListener('change', () => { const v = clamp(parseFloat(num.value) || 0, min, max); num.value = v; rng.value = v; setVal(v); live(); commit(); });
  const sw = el('button', {
    class: 'kfsw' + (animated ? ' on' : ''),
    title: animated ? 'Выключить анимацию (останется значение в текущей точке)' : 'Включить анимацию: создать ключевой кадр в текущей точке',
    onclick: () => {
      const cc = cur(), t2 = clamp(S.t - cc.start, 0, cc.dur);
      if (Shared.kfList(cc, prop)) { const val = Shared.kfValue(cc, prop, t2); delete cc.kf[prop]; cc[prop] = val; } else Shared.kfSet(cc, prop, t2, cc[prop] ?? PMETA[prop].def);
      commit();
    },
  }, icon('stopwatch'));
  const row = el('div', { class: 'row kf' }, el('label', { title: def !== undefined ? 'Двойной клик — сбросить' : '', ondblclick: () => { if (def !== undefined) { setVal(def); commit(); } } }, label), rng, num, sw);
  if (!animated) return row;
  const keys = c.kf[prop], on = Shared.kfHas(c, prop, tl);
  const prev = [...keys].reverse().find((k) => k.t < tl - 0.02), next = keys.find((k) => k.t > tl + 0.02);
  const go = (k) => () => Pre.seek(cur().start + k.t);
  const strip = el('div', { class: 'kfstrip' },
    el('button', { title: 'Предыдущий ключевой кадр', disabled: !prev, onclick: prev && go(prev) }, icon('stepBack')),
    el('button', {
      class: on ? 'on' : '', title: on ? 'Удалить ключевой кадр в этой точке' : 'Добавить ключевой кадр в этой точке',
      onclick: () => {
        const cc = cur(), t2 = clamp(S.t - cc.start, 0, cc.dur);
        if (Shared.kfHas(cc, prop, t2)) dropKey(cc, prop, t2);
        else Shared.kfSet(cc, prop, t2, Shared.kfValue(cc, prop, t2));
        commit();
      },
    }, icon(on ? 'diamondFill' : 'diamond')),
    el('button', { title: 'Следующий ключевой кадр', disabled: !next, onclick: next && go(next) }, icon('stepFwd')),
    el('span', { class: 'hint' }, `ключей: ${keys.length}`));
  return el('div', { class: 'kfwrap' }, row, strip);
}

function ctlSelect(label, options, get, set) {
  return el('div', { class: 'row two' }, el('label', {}, label),
    el('select', { value: String(get()), onchange: (e) => { set(e.target.value); commit(); } }, options.map(([v, t]) => el('option', { value: String(v) }, t))));
}
function ctlCheck(label, get, set) {
  return el('div', { class: 'row two' }, el('label', {}, label), el('div', {}, el('input', { type: 'checkbox', checked: get(), onchange: (e) => { set(e.target.checked); commit(); } })));
}
function ctlColor(label, get, set) {
  return el('div', { class: 'row two' }, el('label', {}, label),
    el('input', { type: 'color', value: get(), oninput: (e) => { set(e.target.value); live(); }, onchange: () => commit() }));
}
function ctlSeg(label, options, get, set) {
  const row = el('div', { class: 'seg' }, options.map(([v, t, ic]) => el('button', { class: get() === v ? 'on' : '', title: t, onclick: () => { set(v); commit(); } }, ic ? icon(ic) : t)));
  return el('div', { class: 'row two' }, el('label', {}, label), row);
}
function section(id, title, kids, openDefault = true) {
  const d = el('details', { class: 'sec' }, el('summary', {}, title), el('div', { class: 'sec-body' }, kids));
  d.open = S.open[id] ?? openDefault;
  d.addEventListener('toggle', () => { S.open[id] = d.open; });
  return d;
}

const FX_PRESETS = [
  ['Оригинал', {}], ['Кино', { contrast: 115, saturation: 85, brightness: -6, sepia: 15 }], ['Ч/Б', { saturation: 0, contrast: 112 }],
  ['Винтаж', { sepia: 55, contrast: 92, saturation: 85, brightness: 6 }], ['Яркий', { saturation: 150, contrast: 110 }],
  ['Драма', { contrast: 140, saturation: 70, brightness: -10 }], ['Мечта', { blur: 3, brightness: 12, saturation: 120 }], ['Негатив', { invert: true }],
];
const FONTS = ['Segoe UI', 'Arial', 'Arial Black', 'Impact', 'Georgia', 'Times New Roman', 'Trebuchet MS', 'Verdana', 'Tahoma', 'Courier New', 'Consolas', 'Comic Sans MS'];
const RES_PRESETS = [[1920, 1080, 'Full HD 1920×1080'], [1280, 720, 'HD 1280×720'], [3840, 2160, '4K 3840×2160'], [1080, 1920, 'Вертикальное 1080×1920'], [1080, 1080, 'Квадрат 1080×1080'], [1080, 1350, 'Портрет 1080×1350']];

let lastInspKey = null;
function renderInspector() {
  const box = $('#insp');
  const key = S.sel || 'project';
  const keepScroll = key === lastInspKey ? box.scrollTop : 0;
  lastInspKey = key;
  box.innerHTML = '';
  const c = cur();
  if (!c && S.selFolder && getFolder(S.selFolder)) { $('#inspTitle').textContent = 'Папка: ' + getFolder(S.selFolder).name; box.append(folderSection(getFolder(S.selFolder))); box.scrollTop = keepScroll; return; }
  if (!c) { $('#inspTitle').textContent = 'Проект'; box.append(...projectSections()); box.scrollTop = keepScroll; return; }
  const typeName = { video: 'Видео', image: 'Картинка', audio: 'Звук', text: 'Текст', model3d: '3D-модель' }[c.type];
  $('#inspTitle').textContent = `${typeName}: ${layerName(c)}`;
  const secs = [];
  const visual = isVisual(c), media = hasMediaSrc(c);

  secs.push(layerSection(c));
  if (c.type === 'text') secs.push(textSection(c));
  if (c.type === 'model3d') secs.push(modelSection(c));

  const timing = [el('div', { class: 'info' }, el('b', {}, 'Старт: '), tc(c.start), el('br'), el('b', {}, 'Длина: '), fmtDur(c.dur) + ' с')];
  if (media) timing.push(ctlSelect('Скорость', [[0.25, '0.25× (замедление)'], [0.5, '0.5×'], [0.75, '0.75×'], [1, '1× (обычная)'], [1.25, '1.25×'], [1.5, '1.5×'], [2, '2× (ускорение)'], [3, '3×'], [4, '4×']],
    () => (cur().speed), (v) => { if (!setSpeed(cur(), +v)) renderInspector(); }));
  timing.push(
    ctlSlider('Появление, с', { get: () => c.fadeIn, set: (v) => { cur().fadeIn = v; }, min: 0, max: 5, step: 0.1, def: 0, title: 'Плавное появление (картинка и звук)' }),
    ctlSlider('Исчезновение, с', { get: () => c.fadeOut, set: (v) => { cur().fadeOut = v; }, min: 0, max: 5, step: 0.1, def: 0, title: 'Плавное исчезновение (картинка и звук)' }));
  secs.push(section('timing', 'Время и затухание', timing, false));
  if (visual) secs.push(animSection(c));
  if (canTrans(c)) secs.push(transitionsSection(c));

  if (visual) {
    const tr = [
      ctlKfSlider('Масштаб, %', 'scale', { min: 5, max: 400, step: 1, def: 100 }),
      ctlKfSlider('Позиция X, %', 'x', { min: -100, max: 100, step: 0.5, def: 0 }),
      ctlKfSlider('Позиция Y, %', 'y', { min: -100, max: 100, step: 0.5, def: 0 }),
      c.type === 'model3d' && ctlKfSlider('Глубина (Z), %', 'z', { min: -90, max: 300, step: 1, def: 0 }),
      c.type === 'model3d' && ctlKfSlider('Наклон X, °', 'rotX', { min: -360, max: 360, step: 1, def: 0 }),
      c.type === 'model3d' && ctlKfSlider('Поворот Y, °', 'rotY', { min: -360, max: 360, step: 1, def: 0 }),
      ctlKfSlider(c.type === 'model3d' ? 'Крен (Z), °' : 'Поворот, °', 'rot', { min: -360, max: 360, step: 1, def: 0 }),
      ctlKfSlider('Прозрачность, %', 'opacity', { min: 0, max: 100, step: 1, def: 100 }),
      Object.keys(c.kf || {}).length > 0 && ctlSelect('Плавность по умолчанию', [['smooth', 'Плавная'], ['linear', 'Линейная'], ['hold', 'Ступенькой'], ['cubic.out', 'Кубическая (выход)'], ['cubic.in', 'Кубическая (вход)'], ['cubic.io', 'Кубическая (вход-выход)'], ['back.out', 'С заносом'], ['elastic.out', 'Упругая'], ['bounce.out', 'Отскок']], () => cur().kfEase || 'smooth', (v) => { cur().kfEase = v; }),
      el('div', { class: 'btnrow' },
        c.type !== 'model3d' && el('button', { class: 'btn' + (c.flipH ? ' on' : ''), onclick: () => { cur().flipH = !cur().flipH; commit(); } }, 'Отразить ↔'),
        c.type !== 'model3d' && el('button', { class: 'btn' + (c.flipV ? ' on' : ''), onclick: () => { cur().flipV = !cur().flipV; commit(); } }, 'Отразить ↕'),
        c.type !== 'text' && c.type !== 'model3d' && el('button', { class: 'btn', title: 'Растянуть так, чтобы кадр был заполнен без чёрных полос', onclick: () => fillFrame(cur()) }, 'Заполнить кадр'),
        el('button', { class: 'btn', onclick: () => { const cc = cur(); Object.assign(cc, { scale: 100, x: 0, y: 0, rot: 0, z: 0, rotX: 0, rotY: 0, opacity: 100, flipH: false, flipV: false }); for (const p of ['scale', 'x', 'y', 'rot', 'opacity', 'z', 'rotX', 'rotY']) delete cc.kf[p]; commit(); } }, 'Сбросить')),
      el('div', { class: 'hint' }, 'Секундомер справа включает анимацию свойства. Кнопка ◆ над таймлайном ставит ключи сразу на все свойства. Клип можно двигать мышкой в окне просмотра' + (c.type === 'model3d' ? '; с Alt (или правой кнопкой) — вращать модель.' : '.')),
    ];
    secs.push(section('transform', 'Положение и размер', tr));

    const fx = c.fx;
    const fxs = c.type === 'model3d' ? null : [
      el('div', { class: 'chips' }, FX_PRESETS.map(([n, p]) => el('button', { class: 'chip', onclick: () => { cur().fx = { ...defaultFx(), ...p }; commit(); } }, n))),
      ctlSlider('Яркость', { get: () => fx.brightness, set: (v) => { cur().fx.brightness = v; }, min: -100, max: 100, def: 0 }),
      ctlSlider('Контраст, %', { get: () => fx.contrast, set: (v) => { cur().fx.contrast = v; }, min: 0, max: 200, def: 100 }),
      ctlSlider('Насыщенность, %', { get: () => fx.saturation, set: (v) => { cur().fx.saturation = v; }, min: 0, max: 300, def: 100 }),
      ctlSlider('Оттенок, °', { get: () => fx.hue, set: (v) => { cur().fx.hue = v; }, min: -180, max: 180, def: 0 }),
      ctlSlider('Размытие, px', { get: () => fx.blur, set: (v) => { cur().fx.blur = v; }, min: 0, max: 40, def: 0 }),
      ctlSlider('Сепия, %', { get: () => fx.sepia, set: (v) => { cur().fx.sepia = v; }, min: 0, max: 100, def: 0 }),
      ctlCheck('Негатив', () => fx.invert, (v) => { cur().fx.invert = v; }),
    ];
    if (fxs) secs.push(section('color', 'Цвет и эффекты', fxs, c.type !== 'text'));
  }

  if (visual && c.type !== 'text' && c.type !== 'model3d') secs.push(chromaSection(c));
  if (c.type === 'video') secs.push(stabSection(c));
  if (media) {
    const au = [ctlKfSlider('Громкость, %', 'volume', { min: 0, max: 200, step: 1, def: 100 })];
    if (c.type === 'video') au.push(ctlCheck('Без звука', () => c.mute, (v) => { cur().mute = v; }));
    au.push(el('div', { class: 'hint' }, 'Громкость выше 100% слышна только в готовом файле, в предпросмотре она ограничена.'));
    secs.push(section('audio', 'Звук', au, c.type === 'audio'));
  }
  box.append(...secs);
  box.scrollTop = keepScroll;
}


function transitionsSection(c) {
  const clips = S.proj.clips, prev = Shared.adjacentPrev(clips, c), next = Shared.adjacentNext(clips, c);
  const row = (title, owner, A, B) => {
    if (!owner || !A || !B) return el('div', { class: 'hint' }, `${title}: рядом нет клипа — поставьте клипы вплотную на одной дорожке.`);
    const id = owner.id, tr = owner.trans;
    return el('div', { class: 'kfwrap' }, el('div', { class: 'subtitle' }, title),
      ctlSelect('Переход', [['none', 'Нет'], ...Shared.TRANSITIONS.map((t) => [t.id, t.name])], () => { const o = getClip(id); return o.trans ? o.trans.type : 'none'; },
        (v) => { const o = getClip(id); o.trans = v === 'none' ? null : { type: v, dur: o.trans ? o.trans.dur : 1 }; }),
      tr && ctlSlider('Длительность, с', { get: () => getClip(id).trans.dur, set: (v) => { getClip(id).trans.dur = v; }, min: 0.2, max: Math.max(0.3, round(Shared.maxTransDur(A, B), 1)), step: 0.1, def: 1 }));
  };
  return section('trans', 'Переходы между клипами', [
    row('Со стороны предыдущего клипа', c, prev, c),
    row('Со стороны следующего клипа', next, c, next),
    el('div', { class: 'hint' }, 'Переход проигрывается вокруг стыка двух клипов. Растворение и «наезд» работают поверх нижней дорожки; «через чёрный» затемняет сами клипы; «белая вспышка» — весь кадр.'),
  ], !!((c.trans && prev) || (next && next.trans)));
}

function chromaSection(c) {
  const k = () => cur().chroma;
  const on = c.chroma.on;
  return section('chroma', 'Хромакей (зелёный экран)', [
    ctlCheck('Убрать цвет фона', () => c.chroma.on, (v) => { k().on = v; }),
    on && el('div', { class: 'btnrow' },
      el('button', { class: 'btn', onclick: () => { k().color = '#00b140'; commit(); } }, 'Зелёный'),
      el('button', { class: 'btn', onclick: () => { k().color = '#0047bb'; commit(); } }, 'Синий'),
      el('button', { class: 'btn', title: 'Взять цвет прямо из кадра', onclick: () => pickChromaColor(cur()) }, icon('pipette'), 'Пипетка')),
    on && ctlColor('Цвет фона', () => c.chroma.color, (v) => { k().color = v; }),
    on && ctlSlider('Допуск, %', { get: () => c.chroma.sim, set: (v) => { k().sim = v; }, min: 1, max: 100, def: 40, title: 'Насколько сильно цвет может отличаться от выбранного' }),
    on && ctlSlider('Мягкость краёв, %', { get: () => c.chroma.soft, set: (v) => { k().soft = v; }, min: 0, max: 100, def: 10 }),
    on && ctlSlider('Убрать отсветы, %', { get: () => c.chroma.spill, set: (v) => { k().spill = v; }, min: 0, max: 100, def: 0, title: 'Убирает зелёную подсветку на объекте' }),
    on && el('div', { class: 'hint' }, 'Положите клип с зелёным экраном на дорожку выше фона. В окне просмотра ключ приблизительный — окончательный результат смотрите в экспорте.'),
  ], on);
}

function stabSection(c) {
  const s_ = () => cur().stab;
  const on = c.stab.on;
  return section('stab', 'Стабилизация', [
    ctlCheck('Убрать тряску', () => c.stab.on, (v) => { s_().on = v; }),
    on && ctlSlider('Сила, %', { get: () => c.stab.strength, set: (v) => { s_().strength = v; }, min: 0, max: 100, def: 50 }),
    on && ctlCheck('Убрать чёрные края', () => c.stab.crop, (v) => { s_().crop = v; }),
    el('div', { class: 'hint' }, on
      ? (S.caps.vidstab ? 'Перед рендером программа сделает дополнительный проход анализа. Эффект виден только в готовом файле.' : 'В этой сборке ffmpeg нет библиотеки vidstab — используется упрощённый режим (слабее). Эффект виден только в готовом файле.')
      : 'Для видео, снятого с рук. Анализ запускается при экспорте.'),
  ], on);
}

/** Пипетка: кадр берётся через ffmpeg (данные data:, поэтому пиксели можно читать). */
async function pickChromaColor(c) {
  const m = getMedia(c.mediaId);
  if (!m) return;
  const t = c.type === 'video' ? clamp(srcRaw(c, S.t), 0, Math.max(0, m.dur - 0.05)) : 0;
  const url = await window.ff.frame(m.path, t);
  if (!url) { toast('Не удалось получить кадр для пипетки.', 'err'); return; }
  const img = new Image();
  img.src = url;
  await img.decode();
  const cv = el('canvas', { width: img.naturalWidth, height: img.naturalHeight, style: { width: '100%', cursor: 'crosshair', borderRadius: '6px', background: '#000' } });
  cv.getContext('2d').drawImage(img, 0, 0);
  let picked = null;
  const sw = el('span', { style: { display: 'inline-block', width: '28px', height: '28px', borderRadius: '6px', border: '1px solid var(--line2)', background: '#000', verticalAlign: 'middle' } });
  const hex = el('b', {}, '—');
  cv.addEventListener('click', (e) => {
    const r = cv.getBoundingClientRect(), x = Math.floor(((e.clientX - r.left) / r.width) * cv.width), y = Math.floor(((e.clientY - r.top) / r.height) * cv.height);
    const d = cv.getContext('2d').getImageData(Math.max(0, x - 2), Math.max(0, y - 2), 5, 5).data;
    let R = 0, G = 0, B = 0; const n = d.length / 4;
    for (let i = 0; i < d.length; i += 4) { R += d[i]; G += d[i + 1]; B += d[i + 2]; }
    picked = '#' + [R, G, B].map((v) => pad2(Math.round(v / n).toString(16))).join('');
    sw.style.background = picked; hex.textContent = picked;
  });
  modal({
    title: 'Пипетка: кликните по цвету фона', wide: true,
    body: [cv, el('div', { class: 'est' }, 'Выбран цвет: ', sw, ' ', hex)],
    buttons: [{ text: 'Отмена' }, { text: 'Применить', cls: 'accent', onClick: () => { if (!picked) { toast('Сначала кликните по кадру.', 'info'); return false; } const cc = getClip(c.id); cc.chroma.color = picked; cc.chroma.on = true; commit(); } }],
  });
}

function fillFrame(c) {
  const m = getMedia(c.mediaId);
  if (!m) return;
  const rw = S.proj.width / m.w, rh = S.proj.height / m.h;
  c.scale = round((Math.max(rw, rh) / Math.min(rw, rh)) * 100, 1);
  commit();
}

function textSection(c) {
  const t = () => cur().text;
  return section('text', 'Текст', [
    el('div', { class: 'row full' }, el('textarea', { value: c.text.text, rows: 3, placeholder: 'Введите текст…', oninput: (e) => { t().text = e.target.value; Pre.draw(); renderTimeline(); $('#inspTitle').textContent = 'Текст: ' + (e.target.value.split('\n')[0] || 'Текст'); }, onchange: () => commit() })),
    ctlSelect('Шрифт', FONTS.map((f) => [f, f]), () => c.text.font, (v) => { t().font = v; }),
    ctlSlider('Размер, %', { get: () => c.text.size, set: (v) => { t().size = v; }, min: 2, max: 40, step: 0.5, def: 9, title: 'Размер в процентах от высоты кадра' }),
    el('div', { class: 'row two' }, el('label', {}, 'Начертание'), el('div', { class: 'seg' },
      el('button', { class: c.text.bold ? 'on' : '', onclick: () => { t().bold = !t().bold; commit(); } }, el('b', {}, 'Ж')),
      el('button', { class: c.text.italic ? 'on' : '', onclick: () => { t().italic = !t().italic; commit(); } }, el('i', {}, 'К')))),
    ctlSeg('Выравнивание', [['left', 'Слева'], ['center', 'Центр'], ['right', 'Справа']], () => c.text.align, (v) => { t().align = v; }),
    ctlColor('Цвет текста', () => c.text.color, (v) => { t().color = v; }),
    ctlSlider('Обводка', { get: () => c.text.outline, set: (v) => { t().outline = v; }, min: 0, max: 20, step: 0.5, def: 0 }),
    c.text.outline > 0 && ctlColor('Цвет обводки', () => c.text.outlineColor, (v) => { t().outlineColor = v; }),
    ctlSelect('Эффект', [['none', 'Нет'], ['soft', 'Тень'], ['glow', 'Свечение']], () => c.text.shadow, (v) => { t().shadow = v; }),
    ctlCheck('Фон под текстом', () => c.text.bg, (v) => { t().bg = v; }),
    c.text.bg && ctlColor('Цвет фона', () => c.text.bgColor, (v) => { t().bgColor = v; }),
    c.text.bg && ctlSlider('Непрозр. фона, %', { get: () => c.text.bgOpacity, set: (v) => { t().bgOpacity = v; }, min: 0, max: 100, def: 60 }),
  ]);
}

function projectSections() {
  const p = S.proj;
  const resVal = `${p.width}x${p.height}`;
  const opts = RES_PRESETS.map(([w, h, n]) => [`${w}x${h}`, n]);
  if (!opts.some(([v]) => v === resVal)) opts.unshift([resVal, `Своё ${p.width}×${p.height}`]);
  const stats = p.clips.length ? `Клипов на таймлайне: <b>${p.clips.length}</b><br>Длительность: <b>${fmtDur(projEnd())}</b> (${tc(projEnd())})` : 'Таймлайн пока пуст.';
  return [
    section('proj', 'Настройки проекта', [
      el('div', { class: 'row two' }, el('label', {}, 'Название'), el('input', { type: 'text', value: p.name, onchange: (e) => { p.name = e.target.value.trim() || 'Без названия'; commit(); } })),
      ctlSelect('Размер кадра', opts, () => resVal, (v) => { const [w, h] = v.split('x').map(Number); p.width = w; p.height = h; Pre.resize(); }),
      ctlSelect('Частота кадров', [24, 25, 30, 50, 60].map((f) => [f, f + ' к/с']), () => p.fps, (v) => { p.fps = +v; }),
      ctlColor('Фон проекта', () => p.bg, (v) => { p.bg = v; }),
      el('div', { class: 'info', html: stats }),
    ]),
    section('tips', 'С чего начать', [
      el('ol', { class: 'info', style: { margin: 0, paddingLeft: '18px' } },
        el('li', {}, 'Добавьте файлы кнопкой «Импорт» или перетащите их в окно.'),
        el('li', {}, 'Перетащите файл на дорожку внизу (или дважды кликните по нему).'),
        el('li', {}, 'Клик по клипу — настройки здесь. Клавиша S — разрезать.'),
        el('li', {}, 'Кнопка «Экспорт» сверху — выбрать качество и сохранить видео.')),
      el('button', { class: 'btn', onclick: showHelp }, 'Открыть инструкцию'),
    ]),
  ];
}

/** Настройки 3D-модели. */
function modelSection(c) {
  const m = getMedia(c.mediaId), e = m && M3D.cache.get(m.path), model = e && e.model;
  const mc = () => cur().model, kids = [];
  if (model) {
    kids.push(el('div', { class: 'info' }, `Треугольников: ${model.info.tris.toLocaleString('ru-RU')}${model.info.skinned ? ' · есть скелет' : ''}`));
    if (model.anims.length) {
      const opts = [['-1', 'Без анимации (поза по умолчанию)'], ...model.anims.map((a, i) => [String(i), `${a.name} (${round(a.dur, 1)} с)`])];
      kids.push(
        ctlSelect('Анимация модели', opts, () => String(mc().anim === undefined ? 0 : mc().anim), (v) => { mc().anim = +v; }),
        ctlSlider('Скорость анимации, ×', { get: () => mc().animSpeed, set: (v) => { mc().animSpeed = v; }, min: 0.1, max: 4, step: 0.05, def: 1 }),
        ctlCheck('Повторять анимацию', () => mc().loop !== false, (v) => { mc().loop = v; }));
    } else kids.push(el('div', { class: 'hint' }, 'У этой модели нет встроенной анимации — двигайте и вращайте её ключевыми кадрами (редактор анимации).'));
  } else if (m && M3D.errorOf(m.path)) kids.push(el('div', { class: 'info err' }, M3D.errorOf(m.path).message));
  else kids.push(el('div', { class: 'info' }, 'Загружаю модель…'));
  kids.push(
    ctlSlider('Вращение вокруг Y, °/с', { get: () => mc().spin, set: (v) => { mc().spin = v; }, min: -360, max: 360, step: 1, def: 0, title: 'Постоянное вращение модели («поворотный стол»)' }),
    ctlSlider('Перспектива, °', { get: () => mc().fov, set: (v) => { mc().fov = v; }, min: 8, max: 80, step: 1, def: 30, title: 'Угол обзора камеры: меньше — «плоская» модель, больше — сильнее искажение вблизи' }),
    ctlSlider('Яркость света, %', { get: () => mc().light, set: (v) => { mc().light = v; }, min: 20, max: 200, step: 5, def: 100 }),
    el('div', { class: 'hint' }, 'Размеры, положение и повороты — в разделе «Положение и размер» (с ключевыми кадрами). Перетаскивание в окне просмотра двигает модель, с зажатым Alt — вращает.'));
  return section('model', '3D-модель', kids, true);
}

/** Инспектор выбранной папки. */
function folderSection(f) {
  const inner = clipsInFolder(f.id);
  const total = inner.reduce((a, c) => a + c.dur, 0);
  return section('folder', 'Папка', [
    el('div', { class: 'row two' }, el('label', {}, 'Название'), el('input', { type: 'text', value: f.name, maxlength: 80, onchange: (e) => { const v = e.target.value.trim(); if (v) { f.name = v; commit(); } } })),
    el('div', { class: 'row two' }, el('label', {}, 'Цвет'), el('div', { class: 'chips' }, FOLDER_COLORS.map((col) => el('button', { class: 'swatch' + (f.color === col ? ' on' : ''), style: { background: col }, title: col, onclick: () => { f.color = col; commit(); } })))),
    ctlCheck('Скрыть папку', () => !!f.off, (v) => { f.off = v; }),
    el('div', { class: 'info' }, `Слоёв внутри: ${inner.length}`, el('br'), `Суммарная длина: ${fmtDur(total)} с`),
    el('div', { class: 'btnrow' },
      el('button', { class: 'btn', onclick: () => newFolder(f.id) }, icon('folderPlus'), 'Папка внутри'),
      el('button', { class: 'btn', onclick: () => startRename('folder', f.id) }, 'Переименовать'),
      el('button', { class: 'btn danger', onclick: () => deleteFolder(f.id) }, 'Удалить…')),
    el('div', { class: 'hint' }, 'Перетащите слои из списка «Слои» на эту папку. Скрытая папка не видна в просмотре и не попадает в видео.'),
  ]);
}
