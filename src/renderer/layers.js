'use strict';
/* ====== Слои и папки ======
   Папка — группа слоёв (клипов). Папки можно создавать, переименовывать, удалять, вкладывать друг в друга;
   слои свободно переносятся между папками перетаскиванием или через меню. Глазок папки скрывает все её слои
   и в окне просмотра, и в готовом видео. Данные: S.proj.folders и clip.folder. */
const FOLDER_COLORS = ['#5b7cff', '#3ecf8e', '#f2b24a', '#ff6b6b', '#b36cff', '#4cc9f0', '#9aa3b5'];
const TYPE_ICON = { video: 'film', image: 'image', audio: 'music', text: 'type', model3d: 'cube' };
let dragItem = null;      // что сейчас тянут: { kind: 'clip' | 'folder', id }
let renaming = null;      // { kind, id }

const layerName = (c) => (c.type === 'text' && !c.userName ? (c.text.text || '').split('\n')[0] || 'Текст' : c.name || 'Без названия');
const trackRank = (id) => S.proj.tracks.findIndex((t) => t.id === id);

/** Приводит данные в порядок: ссылки на несуществующие папки превращаются в «без папки», циклы разрываются. */
function fixFolders() {
  const ids = new Set(S.proj.folders.map((f) => f.id));
  for (const c of S.proj.clips) if (c.folder && !ids.has(c.folder)) c.folder = null;
  for (const f of S.proj.folders) {
    if (f.parent && !ids.has(f.parent)) f.parent = null;
    let g = 0, p = getFolder(f.parent);
    while (p && g++ < 60) { if (p.id === f.id) { f.parent = null; break; } p = getFolder(p.parent); }
  }
}
const folderDepth = (f) => { let d = 0, p = getFolder(f.parent); while (p && d < 60) { d++; p = getFolder(p.parent); } return d; };
const isInside = (id, ancestorId) => { for (let f = getFolder(id), g = 0; f && g < 60; f = getFolder(f.parent), g++) if (f.id === ancestorId) return true; return false; };
/** Папка и все вложенные в неё. */
const folderTree = (id) => [id, ...S.proj.folders.filter((f) => f.parent === id).flatMap((f) => folderTree(f.id))];
const clipsInFolder = (id) => { const set = new Set(folderTree(id)); return S.proj.clips.filter((c) => c.folder && set.has(c.folder)); };
const inSelFolder = (c) => !!S.selFolder && !!c.folder && folderTree(S.selFolder).includes(c.folder);

/* ---------- операции ---------- */
function newFolder(parent) {
  const base = 'Папка';
  let n = 1;
  while (S.proj.folders.some((f) => f.name === `${base} ${n}`)) n++;
  const f = { id: uid(), name: `${base} ${n}`, parent: parent || null, open: true, off: false, color: FOLDER_COLORS[(S.proj.folders.length) % FOLDER_COLORS.length] };
  S.proj.folders.push(f);
  if (parent && getFolder(parent)) getFolder(parent).open = true;
  S.selFolder = f.id; S.sel = null;
  renaming = { kind: 'folder', id: f.id };
  commit();
  return f;
}
function commitRename(value) {
  if (!renaming) return;
  const r = renaming, v = String(value || '').trim();
  renaming = null;
  if (v) {
    if (r.kind === 'folder') { const f = getFolder(r.id); if (f) f.name = v; } else { const c = getClip(r.id); if (c) { c.name = v; c.userName = true; } }
    commit();
  } else renderLayers();
}
function startRename(kind, id) { renaming = { kind, id }; if (kind === 'folder') { S.selFolder = id; } renderLayers(); }
function moveClip(cid, fid) {
  const c = getClip(cid);
  if (!c || (c.folder || null) === (fid || null)) return;
  c.folder = fid || null;
  if (fid && getFolder(fid)) getFolder(fid).open = true;
  commit();
}
function moveFolder(id, parent) {
  const f = getFolder(id);
  if (!f || (f.parent || null) === (parent || null) || id === parent || (parent && isInside(parent, id))) return;
  f.parent = parent || null;
  if (parent && getFolder(parent)) getFolder(parent).open = true;
  commit();
}
async function deleteFolder(id) {
  const f = getFolder(id);
  if (!f) return;
  const inner = clipsInFolder(id), subs = folderTree(id).length - 1;
  const describe = `В папке «${f.name}»: слоёв — ${inner.length}${subs ? `, вложенных папок — ${subs}` : ''}.`;
  const choice = await new Promise((res) => {
    modal({
      title: 'Удалить папку?', body: [el('p', { style: { margin: 0 } }, describe), el('p', { class: 'hint', style: { margin: 0 } }, 'Можно удалить только папку (слои останутся на таймлайне) или вместе со всем содержимым.')],
      buttons: [{ text: 'Отмена', onClick: () => res(null) }, { text: 'Только папку', onClick: () => res('keep') }, { text: 'Папку и слои', cls: 'danger', onClick: () => res('all') }],
    });
  });
  if (!choice) return;
  const set = new Set(folderTree(id));
  if (choice === 'all') {
    S.proj.clips = S.proj.clips.filter((c) => !(c.folder && set.has(c.folder)));
    S.proj.folders = S.proj.folders.filter((x) => !set.has(x.id));
  } else {
    for (const c of S.proj.clips) if (c.folder === id) c.folder = f.parent || null;
    for (const x of S.proj.folders) if (x.parent === id) x.parent = f.parent || null;
    S.proj.folders = S.proj.folders.filter((x) => x.id !== id);
  }
  if (S.selFolder && !getFolder(S.selFolder)) S.selFolder = null;
  if (S.sel && !getClip(S.sel)) S.sel = null;
  commit();
}
function toggleOpenAll() {
  const anyOpen = S.proj.folders.some((f) => f.open);
  for (const f of S.proj.folders) f.open = !anyOpen;
  renderLayers();
}
function selectClip(id, { reveal = true } = {}) {
  S.sel = id; S.selFolder = null;
  renderTimeline(); renderInspector(); renderLayers(); updateAnimToolbar(); Pre.draw();
  const c = getClip(id);
  if (c && reveal) revealClip(c);
}
function revealClip(c) {
  const sc = $('#tlScroll'), x = c.start * S.zoom;
  if (x < sc.scrollLeft || x > sc.scrollLeft + sc.clientWidth - 120) sc.scrollLeft = Math.max(0, x - 40);
}
function moveMenuItems(onPick, currentId, exclude = []) {
  const items = [{ head: 'Переместить в папку' }, { label: 'Без папки (корень)', checked: !currentId, onClick: () => onPick(null) }];
  const walk = (parent, depth) => { for (const f of S.proj.folders.filter((x) => (x.parent || null) === parent && !exclude.includes(x.id))) { items.push({ label: '\u2003'.repeat(depth) + '📁 ' + f.name, checked: currentId === f.id, onClick: () => onPick(f.id) }); walk(f.id, depth + 1); } };
  walk(null, 0);
  return items;
}

/* ---------- отрисовка ---------- */
function renderLayers() {
  const box = $('#layerTree');
  if (!box) return;
  fixFolders();
  const keep = box.scrollTop;
  box.innerHTML = '';
  const total = S.proj.clips.length;
  $('#layersEmpty').hidden = total > 0 || S.proj.folders.length > 0;
  const rows = [];
  const addLevel = (parent, depth) => {
    for (const f of S.proj.folders.filter((x) => (x.parent || null) === parent)) {
      rows.push(folderRow(f, depth));
      if (f.open) addLevel(f.id, depth + 1);
    }
    const clips = S.proj.clips.filter((c) => (c.folder || null) === parent).sort((a, b) => trackRank(a.track) - trackRank(b.track) || a.start - b.start);
    for (const c of clips) rows.push(layerRow(c, depth));
  };
  addLevel(null, 0);
  box.append(...rows);
  // свободное место внизу = «корень»: сюда бросают слои, чтобы вынуть их из папки
  const tail = el('div', { class: 'ltail', title: 'Перетащите сюда, чтобы вынести из папки' });
  bindDrop(tail, null);
  box.append(tail);
  box.scrollTop = keep;
  const sel = $('#layerSummary');
  if (sel) sel.textContent = `Слоёв: ${total} · папок: ${S.proj.folders.length}`;
  const f = renaming && $('.lname-input', box);
  if (f) { f.focus(); f.select(); }
}

function nameCell(kind, id, text) {
  if (renaming && renaming.kind === kind && renaming.id === id) {
    const inp = el('input', { type: 'text', class: 'lname-input', value: text, maxlength: 80 });
    inp.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') commitRename(inp.value); else if (e.key === 'Escape') { renaming = null; renderLayers(); } });
    inp.addEventListener('blur', () => commitRename(inp.value));
    inp.addEventListener('mousedown', (e) => e.stopPropagation());
    inp.addEventListener('dblclick', (e) => e.stopPropagation());
    return inp;
  }
  return el('span', { class: 'lname' }, text);
}

function bindDrop(node, folderId) {
  const ok = () => dragItem && !(dragItem.kind === 'folder' && (dragItem.id === folderId || (folderId && isInside(folderId, dragItem.id))));
  node.addEventListener('dragover', (e) => { if (!ok()) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'move'; node.classList.add('drop'); });
  node.addEventListener('dragleave', () => node.classList.remove('drop'));
  node.addEventListener('drop', (e) => {
    node.classList.remove('drop');
    if (!ok()) return;
    e.preventDefault(); e.stopPropagation();
    const d = dragItem; dragItem = null;
    if (d.kind === 'clip') moveClip(d.id, folderId); else moveFolder(d.id, folderId);
  });
}
function bindDrag(node, kind, id) {
  node.draggable = true;
  node.addEventListener('dragstart', (e) => { dragItem = { kind, id }; e.dataTransfer.setData('application/x-ff-layer', id); e.dataTransfer.effectAllowed = 'move'; node.classList.add('dragging'); });
  node.addEventListener('dragend', () => { dragItem = null; node.classList.remove('dragging'); $$('.lrow.drop, .ltail.drop').forEach((n) => n.classList.remove('drop')); });
}

function folderRow(f, depth) {
  const n = clipsInFolder(f.id).length, hidden = folderHidden(f.id);
  const row = el('div', {
    class: 'lrow lfolder' + (S.selFolder === f.id ? ' sel' : '') + (hidden ? ' off' : ''), 'data-fid': f.id, style: { paddingLeft: 6 + depth * 14 + 'px' }, title: 'Папка «' + f.name + '». Двойной клик — переименовать',
    onclick: () => { S.selFolder = f.id; S.sel = null; renderTimeline(); renderInspector(); renderLayers(); updateAnimToolbar(); Pre.draw(); },
    ondblclick: (e) => { if (!e.target.closest('button')) startRename('folder', f.id); },
    oncontextmenu: (e) => folderMenu(e, f),
  },
  el('button', { class: 'lchev', title: f.open ? 'Свернуть' : 'Развернуть', onclick: (e) => { e.stopPropagation(); f.open = !f.open; renderLayers(); } }, icon(f.open ? 'chevD' : 'chevR')),
  el('span', { class: 'lico', style: { color: f.color } }, icon('folder')),
  nameCell('folder', f.id, f.name),
  el('span', { class: 'lcount' }, String(n)),
  el('button', { class: 'leye', title: f.off ? 'Показать папку' : 'Скрыть папку (слои не видны и не попадут в видео)', onclick: (e) => { e.stopPropagation(); f.off = !f.off; commit(); } }, icon(f.off ? 'eyeOff' : 'eye')));
  bindDrag(row, 'folder', f.id);
  bindDrop(row, f.id);
  return row;
}

function layerRow(c, depth) {
  const hidden = clipHidden(c), name = layerName(c), fcol = c.folder && getFolder(c.folder) ? getFolder(c.folder).color : null;
  const row = el('div', {
    class: 'llayer lrow' + (S.sel === c.id ? ' sel' : '') + (hidden ? ' off' : ''), 'data-cid': c.id, style: { paddingLeft: 6 + depth * 14 + 18 + 'px' }, title: `${name}\n${c.track} · ${tc(c.start)} · ${fmtDur(c.dur)} с\nДвойной клик — перейти к клипу; перетащите на папку, чтобы переместить`,
    onclick: () => selectClip(c.id),
    ondblclick: (e) => { if (e.target.closest('button')) return; Pre.seek(c.start); selectClip(c.id); },
    oncontextmenu: (e) => layerMenu(e, c),
  },
  el('span', { class: 'lico t-' + c.type }, icon(TYPE_ICON[c.type] || 'film')),
  nameCell('clip', c.id, name),
  el('span', { class: 'ltrack' }, c.track),
  el('button', { class: 'leye', title: c.hidden ? 'Показать слой' : 'Скрыть слой', onclick: (e) => { e.stopPropagation(); c.hidden = !c.hidden; commit(); } }, icon(c.type === 'audio' ? (hidden ? 'volumeOff' : 'volume') : (hidden ? 'eyeOff' : 'eye'))));
  if (fcol) row.style.setProperty('--fc', fcol);
  bindDrag(row, 'clip', c.id);
  bindDrop(row, c.folder || null); // бросили на слой — попадает в ту же папку
  return row;
}

function folderMenu(e, f) {
  e.preventDefault(); e.stopPropagation();
  S.selFolder = f.id; S.sel = null; renderLayers(); renderInspector();
  ctxMenu(e.clientX, e.clientY, [
    { label: 'Переименовать', onClick: () => startRename('folder', f.id) },
    { label: 'Новая папка внутри', onClick: () => newFolder(f.id) },
    { label: f.off ? 'Показать' : 'Скрыть', onClick: () => { f.off = !f.off; commit(); } },
    { head: 'Цвет' },
    { row: FOLDER_COLORS.map((c) => ({ label: f.color === c ? '●' : '○', title: c, checked: f.color === c, onClick: () => { f.color = c; commit(); } })) },
    ...moveMenuItems((pid) => moveFolder(f.id, pid), f.parent || null, folderTree(f.id)),
    { sep: true },
    { label: 'Удалить…', danger: true, onClick: () => deleteFolder(f.id) },
  ]);
}
function layerMenu(e, c) {
  e.preventDefault(); e.stopPropagation();
  selectClip(c.id, { reveal: false });
  ctxMenu(e.clientX, e.clientY, [
    { label: 'Переименовать', onClick: () => startRename('clip', c.id) },
    { label: c.hidden ? 'Показать слой' : 'Скрыть слой', onClick: () => { c.hidden = !c.hidden; commit(); } },
    { label: 'Дублировать', onClick: duplicateSel },
    { sep: true }, ...moveMenuItems((fid) => moveClip(c.id, fid), c.folder || null),
    { sep: true },
    { label: 'Удалить слой', danger: true, onClick: () => deleteSel(false) },
  ]);
}

/** Раздел «Слой» в инспекторе: имя, папка, видимость. */
function layerSection(c) {
  const opts = [['', '— без папки —']];
  const walk = (parent, depth) => { for (const f of S.proj.folders.filter((x) => (x.parent || null) === parent)) { opts.push([f.id, '\u2003'.repeat(depth) + f.name]); walk(f.id, depth + 1); } };
  walk(null, 0);
  const name = el('input', { type: 'text', value: layerName(c), maxlength: 80, onchange: (e) => { const v = e.target.value.trim(); if (v) { cur().name = v; cur().userName = true; commit(); } } });
  return section('layer', 'Слой', [
    el('div', { class: 'row two' }, el('label', {}, 'Название'), name),
    ctlSelect('Папка', opts, () => c.folder || '', (v) => { cur().folder = v || null; }),
    ctlCheck('Скрыть слой', () => c.hidden, (v) => { cur().hidden = v; }),
    el('div', { class: 'hint' }, 'Папками удобно группировать слои. Скрытый слой не виден в окне просмотра и не попадает в готовое видео.'),
  ], false);
}

function bindLayersUI() {
  $('#layerTree').addEventListener('dragover', (e) => { if (dragItem) e.preventDefault(); });
  $('#layerTree').addEventListener('click', (e) => { if (e.target.id === 'layerTree' || e.target.classList.contains('ltail')) { S.selFolder = null; renderLayers(); renderTimeline(); } });
}
function renameSelection() {
  if (S.selFolder && getFolder(S.selFolder)) startRename('folder', S.selFolder);
  else if (curClip()) startRename('clip', S.sel);
}
function deleteLayerSelection() {
  if (S.selFolder && !S.sel && getFolder(S.selFolder)) { deleteFolder(S.selFolder); return true; }
  return false;
}
