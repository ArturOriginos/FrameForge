'use strict';
/* ====== Анимация ======
   1. Ключевые кадры «как в CapCut»: ромбики на клипе, кнопка ◆ на указателе, перетаскивание, переход между ключами.
   2. Редактор анимации «как в Roblox Studio»: отдельная строка на каждое свойство (позиция, масштаб, поворот,
      прозрачность…), у каждого ключа своя плавность, автоключ, копирование, свои пресеты.
   3. Библиотека готовых анимаций появления, исчезновения и циклических эффектов.
   Все данные — те же клипы (c.kf, c.animIn / animOut / animLoop), поэтому предпросмотр и экспорт совпадают. */
const PMETA = Shared.PROP_META;
const curClip = () => getClip(S.sel);
const tlOf = (c) => clamp(S.t - c.start, 0, c.dur);
const fmtVal = (prop, v) => round(v, Math.abs(v) < 10 ? 2 : 1) + PMETA[prop].unit;

/* ---------- запись значения (с автоключом) ---------- */
function setPropValue(c, prop, v) {
  const tl = tlOf(c);
  if (Shared.kfList(c, prop)) Shared.kfSet(c, prop, tl, v);
  else if (S.autoKey && Shared.animProps(c).includes(prop)) {
    if (tl > 0.02) Shared.kfSet(c, prop, 0, c[prop] ?? PMETA[prop].def); // исходное значение — ключ в начале клипа
    Shared.kfSet(c, prop, tl, v);
  } else c[prop] = v;
}
/** Убирает ключ; если он был последним — свойство снова становится обычным (с этим значением). */
function dropKey(c, prop, t) {
  const k = Shared.kfList(c, prop);
  if (!k) return;
  if (k.length === 1) { c[prop] = k[0].v; delete c.kf[prop]; } else Shared.kfRemove(c, prop, t);
}

/* ---------- ключи на указателе (как в CapCut) ---------- */
function needClip() {
  const c = curClip();
  if (!c) toast('Сначала выберите клип на таймлайне.', 'info');
  return c;
}
function kfToggleHere() {
  const c = needClip();
  if (!c) return;
  const tl = tlOf(c), props = Shared.animProps(c);
  if (S.t < c.start - 0.001 || S.t > clipEnd(c) + 0.001) { toast('Поставьте указатель внутрь выбранного клипа.', 'info'); return; }
  if (props.some((p) => Shared.kfHas(c, p, tl))) { for (const p of props) dropKey(c, p, tl); S.kfSel = null; }
  else { for (const p of props) Shared.kfSet(c, p, tl, Shared.kfValue(c, p, tl)); S.kfSel = { cid: c.id, t: +tl.toFixed(3), prop: null }; }
  commit();
}
function kfNav(dir) {
  const c = curClip();
  if (!c) return;
  const tl = S.t - c.start, times = Shared.kfTimes(c);
  const to = dir > 0 ? times.find((t) => t > tl + 0.02) : [...times].reverse().find((t) => t < tl - 0.02);
  if (to === undefined) { toast(dir > 0 ? 'Дальше ключевых кадров нет.' : 'Раньше ключевых кадров нет.', 'info', 1800); return; }
  if (S.playing) Pre.pause();
  S.kfSel = { cid: c.id, t: to, prop: null };
  Pre.seek(c.start + to);
  renderTimeline(); renderInspector();
}
function kfDeleteSel() {
  const k = S.kfSel, c = k && getClip(k.cid);
  if (!c || c.id !== S.sel) return false;
  const props = (k.prop ? [k.prop] : Object.keys(c.kf || {})).filter((p) => Shared.kfHas(c, p, k.t));
  if (!props.length) { S.kfSel = null; return false; } // ключ уже удалён — Delete относится к клипу
  for (const p of props) dropKey(c, p, k.t);
  S.kfSel = null;
  commit();
  return true;
}
const kfIsSel = (cid, t, prop) => !!S.kfSel && S.kfSel.cid === cid && Math.abs(S.kfSel.t - t) < 0.02 && (S.kfSel.prop || null) === (prop || null);

/** Перетаскивание ключа. Для ромбика на клипе prop = null (двигаются все свойства), в редакторе — одно свойство. */
function startKfDrag(ev, cid, t0, prop, onMove) {
  ev.preventDefault(); ev.stopPropagation();
  const c = getClip(cid);
  if (!c) return;
  if (S.sel !== cid) { S.sel = cid; renderInspector(); }
  S.kfSel = { cid, t: t0, prop: prop || null };
  if (S.playing) Pre.pause();
  Pre.seek(c.start + t0);
  const x0 = ev.clientX;
  let cur = t0, moved = false;
  const others = () => {
    const pts = [0, c.dur, S.t - c.start];
    for (const p of Object.keys(c.kf || {})) if (!prop || p === prop) for (const k of c.kf[p]) if (Math.abs(k.t - cur) > 0.02) pts.push(k.t);
    return pts;
  };
  const mv = (e) => {
    if (!moved && Math.abs(e.clientX - x0) < 3) return;
    moved = true;
    let nt = clamp(t0 + (e.clientX - x0) / S.zoom, 0, c.dur);
    if (S.snap && !e.altKey) {
      let best = null, bd = 8 / S.zoom;
      for (const p of others()) if (Math.abs(p - nt) < bd) { bd = Math.abs(p - nt); best = p; }
      if (best !== null) nt = best;
    }
    nt = +nt.toFixed(3);
    if (Math.abs(nt - cur) < 1e-4) return;
    if (Shared.kfMove(c, cur, nt, prop)) { cur = nt; S.kfSel.t = cur; onMove && onMove(cur); Pre.draw(); }
  };
  const up = () => {
    document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up);
    if (moved) { commit(); Pre.seek(c.start + cur); } else { renderTimeline(); renderInspector(); }
  };
  document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
}

/* ---------- плавность ключа ---------- */
function kfSetEase(cid, t, prop, id) {
  const c = getClip(cid);
  if (!c) return;
  for (const p of prop ? [prop] : Object.keys(c.kf || {})) for (const k of c.kf[p] || []) if (Math.abs(k.t - t) < 0.02) { if (id) k.e = id; else delete k.e; }
  commit();
}
function easeMenuItems(cid, t, prop) {
  const c = getClip(cid);
  const k = c && (prop ? (Shared.kfList(c, prop) || []) : Object.values(c.kf || {}).flat()).find((x) => Math.abs(x.t - t) < 0.02);
  const cur = k ? (k.e || c.kfEase || 'smooth') : '';
  const same = (a, b) => Shared.parseEase(a).s === Shared.parseEase(b).s && Shared.parseEase(a).d === Shared.parseEase(b).d;
  const items = [{ head: 'Как двигаться до следующего ключа' }];
  for (const st of Shared.EASE_STYLES) {
    if (!st.dir) items.push({ label: st.name, checked: same(cur, st.id), onClick: () => kfSetEase(cid, t, prop, st.id) });
    else items.push({ lead: st.name, row: Shared.EASE_DIRS.map(([d, n]) => ({ label: n, title: `${st.name}, ${n.toLowerCase()}`, checked: same(cur, st.id + '.' + d), onClick: () => kfSetEase(cid, t, prop, st.id + '.' + d) })) });
  }
  return items;
}
function kfMenu(ev, cid, t, prop) {
  ev.preventDefault(); ev.stopPropagation();
  const c = getClip(cid);
  if (!c) return;
  S.kfSel = { cid, t, prop: prop || null };
  if (S.sel !== cid) { S.sel = cid; renderInspector(); }
  Pre.seek(c.start + t);
  ctxMenu(ev.clientX, ev.clientY, [
    { label: 'Удалить ключ', danger: true, onClick: kfDeleteSel },
    { label: 'Копировать ключ', onClick: () => kfCopyKeys(cid, t, prop) },
    { label: 'Вставить в точку указателя', disabled: !S.kfClip, onClick: () => kfPasteKeys() },
    { sep: true }, ...easeMenuItems(cid, t, prop),
  ]);
}
function kfCopyKeys(cid, t, prop) {
  const c = getClip(cid), props = {};
  for (const p of prop ? [prop] : Object.keys(c.kf || {})) { const k = (c.kf[p] || []).find((x) => Math.abs(x.t - t) < 0.02); if (k) props[p] = { v: k.v, e: k.e }; }
  S.kfClip = props;
  toast('Ключ скопирован. Поставьте указатель и выберите «Вставить».', 'info', 2500);
}
function kfPasteKeys() {
  const c = curClip();
  if (!c || !S.kfClip) return;
  const tl = tlOf(c);
  for (const [p, d] of Object.entries(S.kfClip)) { if (!PMETA[p] || !Shared.animProps(c).includes(p)) continue; Shared.kfSet(c, p, tl, d.v); if (d.e) Shared.kfList(c, p).find((k) => Math.abs(k.t - tl) < 0.02).e = d.e; }
  commit();
}

/* ---------- копирование анимации целиком, очистка, свои пресеты ---------- */
const hasKeys = (c) => Object.keys(c.kf || {}).length > 0;
function copyAnim() {
  const c = needClip();
  if (!c) return;
  S.animClip = JSON.parse(JSON.stringify({ dur: c.dur, kf: c.kf || {}, kfEase: c.kfEase, animIn: c.animIn, animOut: c.animOut, animLoop: c.animLoop }));
  toast('Анимация клипа скопирована.', 'ok', 2200);
  updateAnimToolbar();
}
function applyAnimData(c, d, ratio) {
  const kf = JSON.parse(JSON.stringify(d.kf || {}));
  for (const p of Object.keys(kf)) {
    if (!Shared.animProps(c).includes(p)) { delete kf[p]; continue; }
    for (const k of kf[p]) k.t = +clamp(k.t * ratio, 0, c.dur).toFixed(3);
  }
  c.kf = kf; if (d.kfEase) c.kfEase = d.kfEase;
}
function pasteAnim() {
  const c = needClip();
  if (!c || !S.animClip) return;
  const d = S.animClip;
  applyAnimData(c, d, d.dur > c.dur ? c.dur / d.dur : 1);
  c.animIn = d.animIn ? { ...d.animIn } : null; c.animOut = d.animOut ? { ...d.animOut } : null; c.animLoop = d.animLoop ? { ...d.animLoop } : null;
  commit();
}
async function clearAnim() {
  const c = needClip();
  if (!c) return;
  if (!hasKeys(c) && !Shared.hasAnim(c)) { toast('У клипа нет анимации.', 'info', 1800); return; }
  if (!(await confirmBox('Убрать всю анимацию?', 'Будут удалены ключевые кадры и готовые анимации этого клипа. Значения свойств останутся такими, как в текущей точке.', 'Убрать', 'danger'))) return;
  const tl = tlOf(c);
  for (const p of Object.keys(c.kf || {})) c[p] = Shared.kfValue(c, p, tl);
  c.kf = {}; c.animIn = c.animOut = c.animLoop = null; S.kfSel = null;
  commit();
}
const userAnims = () => { try { return JSON.parse(localStorage.getItem('ff.userAnims') || '[]'); } catch (e) { return []; } };
const saveUserAnims = (a) => { try { localStorage.setItem('ff.userAnims', JSON.stringify(a)); } catch (e) { toast('Не удалось сохранить пресет.', 'err'); } };
async function savePreset() {
  const c = needClip();
  if (!c) return;
  if (!hasKeys(c)) { toast('Сначала создайте ключевые кадры — пресет сохраняет движение.', 'info', 4000); return; }
  const name = await promptBox('Сохранить анимацию', 'Название пресета (он появится в «Мои» в библиотеке анимаций):', c.name || 'Моя анимация');
  if (!name) return;
  const kf = JSON.parse(JSON.stringify(c.kf));
  for (const p of Object.keys(kf)) for (const k of kf[p]) k.t = +(k.t / c.dur).toFixed(4); // время хранится долей длины клипа
  const list = userAnims();
  list.push({ id: uid(), name, kf, kfEase: c.kfEase });
  saveUserAnims(list);
  S.animTab = 'mine';
  toast(`Пресет «${name}» сохранён.`, 'ok');
  renderInspector(); if (S.libCat === 'anim') renderLibrary();
}
function applyUserAnim(preset) {
  const c = needClip();
  if (!c) return;
  const props = Shared.animProps(c);
  if (!Object.keys(preset.kf).some((p) => props.includes(p))) { toast('Этот пресет не подходит для клипа такого типа.', 'info'); return; }
  applyAnimData(c, { kf: preset.kf, kfEase: preset.kfEase }, c.dur); // времена — доли длины клипа
  commit();
  previewAnim(c, 'in', true);
}

/* ---------- готовые анимации ---------- */
function applyPreset(kind, id) {
  const c = needClip();
  if (!c) return;
  const key = { in: 'animIn', out: 'animOut', loop: 'animLoop' }[kind];
  if (id === 'none') c[key] = null;
  else if (kind === 'loop') c[key] = { id, amt: 1, speed: 1 };
  else c[key] = { id, dur: clamp((c[key] && c[key].dur) || Shared.ANIM_DUR, 0.1, Math.max(0.1, c.dur)) };
  commit();
  if (id !== 'none') previewAnim(c, kind);
}
/** Проигрывает кусок вокруг анимации, чтобы сразу увидеть результат. */
function previewAnim(c, kind, whole) {
  if (S.playing) Pre.pause();
  let from, stop;
  if (whole) { from = Math.max(0, c.start - 0.1); stop = c.start + c.dur; }
  else if (kind === 'out') { from = Math.max(0, c.start + c.dur - Shared.animDurOut(c) - 0.5); stop = c.start + c.dur + 0.15; }
  else if (kind === 'loop') { from = Math.max(0, c.start - 0.1); stop = Math.min(c.start + c.dur, c.start + 3.5); }
  else { from = Math.max(0, c.start - 0.25); stop = Math.min(c.start + c.dur, c.start + Shared.animDurIn(c) + 0.7); }
  Pre.seek(from); Pre.stopAt = stop; Pre.play();
}

/** Мини-превью анимации на плитке: квадратик двигается по тем же формулам, что и клип. */
function tilePreview(tile, kind, pr) {
  const box = tile.querySelector('.abox'), dot = tile.querySelector('.adot');
  let raf = 0, t0 = 0;
  const frame = (ts) => {
    const el_ = (ts - t0) / 1000;
    let s;
    if (kind === 'loop') s = Shared.loopState({ animLoop: { id: pr.id, amt: 1, speed: 1 } }, el_);
    else {
      const cyc = el_ % 1.8, p = Math.min(1, cyc / 0.8), hold = cyc > 1.2 ? 1 : 0; // появление → пауза → повтор
      s = Shared.animCurve(pr, kind === 'in' ? p : 1 - p);
      if (hold) s = Shared.animCurve(pr, kind === 'in' ? 1 : 0);
    }
    const w = box.clientWidth, h = box.clientHeight;
    dot.style.transform = `translate(${s.dx * w}px, ${s.dy * h}px) rotate(${s.rot}deg) scale(${s.sc})`;
    dot.style.opacity = clamp(s.al, 0, 1);
    raf = requestAnimationFrame(frame);
  };
  tile.addEventListener('mouseenter', () => { t0 = performance.now(); raf = requestAnimationFrame(frame); });
  tile.addEventListener('mouseleave', () => { cancelAnimationFrame(raf); dot.style.transform = ''; dot.style.opacity = ''; });
}

/** Галерея готовых анимаций (в инспекторе и в библиотеке). */
function animGallery() {
  const c = curClip();
  const tabs = [['in', 'Появление'], ['out', 'Исчезновение'], ['loop', 'Цикл'], ['mine', 'Мои']];
  const wrap = el('div', { class: 'agal' });
  wrap.append(el('div', { class: 'pills' }, tabs.map(([id, n]) => el('button', { class: 'pill' + (S.animTab === id ? ' on' : ''), onclick: () => { S.animTab = id; refreshAnimUI(); } }, n))));
  const grid = el('div', { class: 'agrid' });
  const tile = (kind, id, name, pr, cur) => {
    const t = el('div', {
      class: 'atile' + (cur ? ' on' : ''), title: name + (c ? '' : '\nВыберите клип на таймлайне, чтобы применить'), draggable: id === 'none' ? false : 'true',
      onclick: () => (kind === 'mine' ? applyUserAnim(pr) : applyPreset(kind, id)),
      ondragstart: (e) => { e.dataTransfer.setData('text/plain', JSON.stringify({ t: 'anim', kind, id })); e.dataTransfer.effectAllowed = 'copy'; },
    }, el('div', { class: 'abox' }, el('div', { class: 'adot' })), el('div', { class: 'anm' }, name));
    if (pr && kind !== 'mine') tilePreview(t, kind, pr);
    return t;
  };
  if (S.animTab === 'mine') {
    const list = userAnims();
    if (!list.length) grid.append(el('div', { class: 'hint', style: { gridColumn: '1 / -1' } }, 'Здесь появятся ваши анимации. Настройте движение ключевыми кадрами и нажмите «Сохранить как пресет» в редакторе анимации — потом его можно применить к любому клипу.'));
    for (const u of list) {
      const t = tile('mine', u.id, u.name, u, false);
      t.append(el('button', { class: 'adel', title: 'Удалить пресет', onclick: (e) => { e.stopPropagation(); saveUserAnims(userAnims().filter((x) => x.id !== u.id)); refreshAnimUI(); } }, icon('x')));
      t.querySelector('.adot').style.opacity = '.9';
      grid.append(t);
    }
  } else {
    const key = { in: 'animIn', out: 'animOut', loop: 'animLoop' }[S.animTab], curId = c && c[key] ? c[key].id : 'none';
    grid.append(tile(S.animTab, 'none', 'Нет', null, curId === 'none'));
    if (S.animTab === 'loop') for (const L of Shared.ANIM_LOOPS) grid.append(tile('loop', L.id, L.name, L, curId === L.id));
    else for (const P of Shared.ANIM_PRESETS) grid.append(tile(S.animTab, P.id, S.animTab === 'in' ? P.inName : P.outName, P, curId === P.id));
  }
  wrap.append(grid);
  return wrap;
}
function refreshAnimUI() { renderInspector(); if (S.libCat === 'anim') renderLibrary(); }

/** Раздел инспектора «Анимации». */
function animSection(c) {
  const kids = [animGallery()];
  if (S.animTab === 'in' && c.animIn) kids.push(ctlSlider('Длительность, с', { get: () => cur().animIn.dur, set: (v) => { cur().animIn.dur = v; }, min: 0.1, max: Math.max(0.2, round(Math.min(5, c.dur), 1)), step: 0.05, def: Shared.ANIM_DUR }));
  if (S.animTab === 'out' && c.animOut) kids.push(ctlSlider('Длительность, с', { get: () => cur().animOut.dur, set: (v) => { cur().animOut.dur = v; }, min: 0.1, max: Math.max(0.2, round(Math.min(5, c.dur), 1)), step: 0.05, def: Shared.ANIM_DUR }));
  if (S.animTab === 'loop' && c.animLoop) kids.push(
    ctlSlider('Сила, ×', { get: () => cur().animLoop.amt, set: (v) => { cur().animLoop.amt = v; }, min: 0.2, max: 3, step: 0.1, def: 1 }),
    ctlSlider('Скорость, ×', { get: () => cur().animLoop.speed, set: (v) => { cur().animLoop.speed = v; }, min: 0.25, max: 4, step: 0.05, def: 1 }));
  if (S.animTab !== 'mine') {
    const on = [c.animIn && 'появление', c.animOut && 'исчезновение', c.animLoop && 'цикл'].filter(Boolean);
    kids.push(el('div', { class: 'hint' }, on.length ? `Включено: ${on.join(', ')}. Клик по плитке применяет анимацию и сразу показывает её; наведите мышь — увидите превью. Плитку можно перетащить на клип.` : 'Клик по плитке применяет анимацию и сразу показывает её; наведите мышь — увидите превью. Плитку можно перетащить на клип.'));
  }
  kids.push(el('div', { class: 'btnrow' },
    el('button', { class: 'btn', title: 'Открыть редактор анимации с отдельной строкой для каждого свойства', onclick: () => setMode('anim') }, icon('diamond'), 'Редактор анимации'),
    el('button', { class: 'btn', onclick: copyAnim }, 'Копировать'),
    el('button', { class: 'btn', disabled: !S.animClip, onclick: pasteAnim }, 'Вставить')));
  return section('anim', 'Анимации', kids, true);
}

/* ---------- режим «Анимация» на таймлайне ---------- */
function setMode(m) {
  S.mode = m;
  $('#timeline').classList.toggle('mode-anim', m === 'anim');
  $$('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === m));
  renderTimeline();
  updateAnimToolbar();
  if (m === 'anim' && !curClip()) {
    const first = S.proj.clips.find((c) => !isOff(c) && c.type !== 'audio') || S.proj.clips[0];
    if (first) { S.sel = first.id; renderInspector(); renderTimeline(); Pre.draw(); updateAnimToolbar(); }
  }
}

function updateAnimToolbar() {
  const c = curClip();
  const has = !!c && Shared.animProps(c).some((p) => Shared.kfHas(c, p, tlOf(c))) && S.t >= c.start - 0.001 && S.t <= clipEnd(c) + 0.001;
  $$('[data-cmd="kfToggle"]').forEach((b) => { b.classList.toggle('on', has); b.disabled = !c; });
  $$('[data-cmd="kfPrev"], [data-cmd="kfNext"]').forEach((b) => { b.disabled = !c; });
  const ab = $('#btnAuto');
  if (ab) ab.classList.toggle('on', S.autoKey);
  const sel = $('#animClipSel');
  if (sel) {
    sel.innerHTML = '';
    const list = [...S.proj.clips].sort((a, b) => a.start - b.start);
    if (!list.length) sel.append(el('option', { value: '' }, 'нет клипов'));
    for (const x of list) sel.append(el('option', { value: x.id }, `${x.track} · ${x.type === 'text' ? (x.text.text.split('\n')[0] || 'Текст') : x.name}`));
    sel.value = c ? c.id : '';
  }
  const paste = $('[data-cmd="animPaste"]');
  if (paste) paste.disabled = !S.animClip || !c;
}

/** Рисует строки редактора анимации для выбранного клипа (вместо дорожек). */
function renderAnimRows(box, W) {
  box.innerHTML = '';
  const c = curClip();
  if (!c) {
    box.append(el('div', { class: 'anim-empty' }, el('b', {}, 'Редактор анимации'), 'Выберите клип в списке сверху или в окне «Слои» — здесь появятся его свойства. Двойной клик по строке создаёт ключ, ромбики можно двигать, правая кнопка мыши — выбор плавности.'));
    return;
  }
  for (const prop of Shared.animProps(c)) box.append(animRow(c, prop, W));
  box.append(el('div', { class: 'anim-foot' }, S.autoKey
    ? 'Автоключ включён: любое изменение значения (в окне просмотра, справа или в строках) создаёт ключевой кадр в точке указателя.'
    : 'Двойной клик по строке — ключ в этой точке. Кнопка ● «Автоключ» создаёт ключи сама при любом изменении значения.'));
}

function animRow(c, prop, W) {
  const m = PMETA[prop], keys = Shared.kfList(c, prop) || [];
  const lane = el('div', { class: 'lane alane', style: { width: W + 'px' }, 'data-prop': prop });
  lane.append(el('div', { class: 'aband', style: { left: c.start * S.zoom + 'px', width: Math.max(2, c.dur * S.zoom) + 'px' } }));
  if (keys.length > 1) lane.append(curveCanvas(c, prop));
  for (const k of keys) {
    const mode = Shared.parseEase(k.e || c.kfEase || 'smooth').s;
    const d = el('div', {
      class: `kd${mode === 'hold' ? ' hold' : mode === 'linear' ? ' lin' : ''}${kfIsSel(c.id, k.t, prop) ? ' sel' : ''}`,
      style: { left: (c.start + k.t) * S.zoom + 'px' }, title: `${m.name}: ${fmtVal(prop, k.v)} · ${Shared.easeName(k.e || c.kfEase || 'smooth')}\nПравая кнопка — плавность, Delete — удалить`,
      onmousedown: (e) => { if (e.button === 0) startKfDrag(e, c.id, k.t, prop, (t) => { d.style.left = (c.start + t) * S.zoom + 'px'; }); },
      oncontextmenu: (e) => kfMenu(e, c.id, k.t, prop),
    });
    lane.append(d);
  }
  lane.addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.classList.contains('kd')) scrub(e); });
  lane.addEventListener('dblclick', (e) => {
    if (e.target.classList.contains('kd')) return;
    const t = timeAtX(e.clientX) - c.start;
    if (t < -0.001 || t > c.dur + 0.001) { toast('Ключ можно поставить только внутри клипа (светлая полоса).', 'info', 2500); return; }
    const tt = +clamp(t, 0, c.dur).toFixed(3);
    if (!Shared.kfList(c, prop)) Shared.kfSet(c, prop, 0, c[prop] ?? m.def); // чтобы значение до первого ключа сохранилось
    Shared.kfSet(c, prop, tt, Shared.kfValue(c, prop, tt));
    S.kfSel = { cid: c.id, t: tt, prop };
    commit();
  });
  // левая часть строки
  const tl = tlOf(c), animated = keys.length > 0, here = Shared.kfHas(c, prop, tl);
  const inp = el('input', { type: 'number', class: 'aval', min: m.min, max: m.max, step: m.step, value: round(Shared.kfValue(c, prop, tl), 1), title: m.name });
  inp.addEventListener('change', () => { const v = clamp(parseFloat(inp.value) || 0, m.min, m.max); setPropValue(curClip(), prop, v); commit(); });
  const btn = el('button', {
    class: 'akey' + (here ? ' on' : animated ? ' anim' : ''), title: here ? 'Удалить ключ в этой точке' : animated ? 'Добавить ключ в этой точке' : 'Начать анимацию: создать ключ в этой точке',
    onclick: () => { const cc = curClip(), t2 = tlOf(cc); if (Shared.kfHas(cc, prop, t2)) dropKey(cc, prop, t2); else Shared.kfSet(cc, prop, t2, Shared.kfValue(cc, prop, t2)); commit(); },
  }, icon(here ? 'diamondFill' : 'diamond'));
  const label = el('span', {
    class: 'alabel' + (animated ? ' on' : ''), title: m.name + (animated ? '\nПравая кнопка — убрать анимацию свойства' : ''),
    oncontextmenu: (e) => { e.preventDefault(); if (animated) ctxMenu(e.clientX, e.clientY, [{ label: 'Убрать анимацию свойства', danger: true, onClick: () => { const cc = curClip(); cc[prop] = Shared.kfValue(cc, prop, tlOf(cc)); delete cc.kf[prop]; commit(); } }]); },
  }, m.short);
  return el('div', { class: 'trow arow' }, el('div', { class: 'thead ahead' }, label, inp, btn), lane);
}

/** График значения свойства (подложка в строке) — видно, как оно меняется со временем. */
function curveCanvas(c, prop) {
  const w = Math.min(8000, Math.max(8, Math.ceil(c.dur * S.zoom))), h = 30;
  const cv = el('canvas', { class: 'acurve', width: w, height: h, style: { left: c.start * S.zoom + 'px', width: Math.max(8, c.dur * S.zoom) + 'px' } });
  const g = cv.getContext('2d'), n = Math.min(240, Math.max(8, Math.floor(w / 3))), vals = [];
  for (let i = 0; i <= n; i++) vals.push(Shared.kfValue(c, prop, (i / n) * c.dur));
  let lo = Math.min(...vals), hi = Math.max(...vals);
  if (hi - lo < 1e-6) { lo -= 1; hi += 1; }
  g.strokeStyle = 'rgba(255,210,74,.7)'; g.lineWidth = 1.5; g.beginPath();
  vals.forEach((v, i) => { const x = (i / n) * w, y = h - 3 - ((v - lo) / (hi - lo)) * (h - 6); if (i) g.lineTo(x, y); else g.moveTo(x, y); });
  g.stroke();
  return cv;
}

/** Обновляет числа в строках без полной перерисовки (при движении указателя). */
function updateAnimValues() {
  if (S.mode !== 'anim') return;
  const c = curClip();
  if (!c) return;
  const tl = tlOf(c);
  $$('.arow').forEach((row) => {
    const prop = $('.alane', row).dataset.prop, inp = $('.aval', row), btn = $('.akey', row);
    if (document.activeElement !== inp) inp.value = round(Shared.kfValue(c, prop, tl), 1);
    const animated = !!Shared.kfList(c, prop), here = Shared.kfHas(c, prop, tl);
    btn.classList.toggle('on', here); btn.classList.toggle('anim', animated && !here);
    btn.innerHTML = ''; btn.append(icon(here ? 'diamondFill' : 'diamond'));
  });
}

/** Ромбики ключей на клипе в основном таймлайне. */
function clipKeyMarks(c, e) {
  const times = Shared.kfTimes(c), w = Math.max(4, c.dur * S.zoom), selected = c.id === S.sel;
  for (const t of times) {
    if (t < -0.001 || t > c.dur + 0.001) continue;
    const modes = new Set(Object.values(c.kf).flat().filter((k) => Math.abs(k.t - t) < 0.02).map((k) => Shared.parseEase(k.e || c.kfEase || 'smooth').s));
    const px = clamp(t * S.zoom, 6, Math.max(6, w - 6)); // не даём ромбику залезть под ручки обрезки
    const k = el('div', {
      class: 'kfm' + (selected ? ' on' : '') + (modes.size === 1 && modes.has('hold') ? ' hold' : '') + (kfIsSel(c.id, t, null) ? ' sel' : ''), style: { left: px + 'px' },
      title: selected ? 'Ключевой кадр: клик — перейти, потяните — сдвинуть, правая кнопка — плавность, Delete — удалить' : 'Ключевой кадр',
    });
    if (selected) {
      k.addEventListener('mousedown', (ev) => { if (ev.button === 0) startKfDrag(ev, c.id, t, null, (nt) => { k.style.left = clamp(nt * S.zoom, 6, Math.max(6, w - 6)) + 'px'; }); });
      k.addEventListener('contextmenu', (ev) => kfMenu(ev, c.id, t, null));
    } else k.style.pointerEvents = 'none';
    e.append(k);
  }
}
