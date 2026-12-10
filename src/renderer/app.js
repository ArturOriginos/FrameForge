'use strict';
/* ====== проект: новый / открыть / сохранить ====== */
function loadProject(p, file) {
  if (S.playing) Pre.pause();
  S.proj = Object.assign(newProject(), p);
  S.proj.clips.forEach(fixClip);
  ensureTracks(S.proj);
  if (!Array.isArray(S.proj.folders)) S.proj.folders = [];
  fixFolders();
  S.file = file || null;
  S.sel = null; S.selFolder = null; S.kfSel = null; S.t = 0;
  Pre.resize();
  histReset();
  setDirty(false);
  renderMedia();
  refreshAll();
}
async function confirmDiscard() {
  if (!S.dirty) return true;
  return confirmBox('Несохранённые изменения', 'В текущем проекте есть изменения, которые не сохранены. Продолжить без сохранения?', 'Продолжить', 'danger');
}
async function cmdNew() { if (await confirmDiscard()) { try { localStorage.removeItem('ff.autosave'); } catch (e) { /* ignore */ } loadProject(newProject(), null); } }
async function cmdOpen() {
  if (!(await confirmDiscard())) return;
  const r = await window.ff.openProject();
  if (!r) return;
  try {
    const d = JSON.parse(r.json);
    if (!d.proj || !Array.isArray(d.proj.clips)) throw new Error('bad');
    loadProject(d.proj, r.filePath);
    toast('Проект открыт.', 'ok', 2500);
  } catch (e) { toast('Не удалось открыть проект: файл повреждён или создан не в FrameForge.', 'err', 7000); }
}
async function cmdSave(saveAs) {
  const path = await window.ff.saveProject(JSON.stringify({ v: 1, proj: S.proj }), S.file, !!saveAs);
  if (!path) return;
  S.file = path;
  setDirty(false);
  toast('Проект сохранён.', 'ok', 2000);
}
async function cmdImport() {
  const paths = await window.ff.pickMedia();
  if (paths.length) await importPaths(paths);
}

/* ====== команды ====== */
const stepFrame = (n) => Pre.seek(Math.round(S.t * S.proj.fps + n) / S.proj.fps);
const CMD = {
  new: cmdNew, open: cmdOpen, save: () => cmdSave(false), saveAs: () => cmdSave(true), import: cmdImport,
  undo, redo, help: showHelp, export: showExport,
  split: () => splitAt(S.t), del: () => deleteSel(false), ripple: () => deleteSel(true), dup: duplicateSel, text: () => addTextClip(null),
  snap: () => { S.snap = !S.snap; $('#btnSnap').classList.toggle('on', S.snap); },
  play: () => Pre.toggle(), toStart: () => Pre.seek(0), toEnd: () => Pre.seek(projEnd()),
  stepBack: () => stepFrame(-1), stepFwd: () => stepFrame(1),
  kfToggle: kfToggleHere, kfPrev: () => kfNav(-1), kfNext: () => kfNav(1), autoKey: () => { S.autoKey = !S.autoKey; updateAnimToolbar(); if (S.mode === 'anim') renderTimeline(); toast(S.autoKey ? 'Автоключ включён: изменения значений создают ключи.' : 'Автоключ выключен.', 'info', 2200); },
  modeEdit: () => setMode('edit'), modeAnim: () => setMode('anim'), animCopy: copyAnim, animPaste: pasteAnim, animClear: clearAnim, animSave: savePreset,
  newFolder: () => newFolder(S.selFolder && getFolder(S.selFolder) ? S.selFolder : null), renameSel: renameSelection,
  delFolder: () => { if (S.selFolder && getFolder(S.selFolder)) deleteFolder(S.selFolder); else toast('Сначала выберите папку в списке слоёв.', 'info'); },
  foldersToggle: toggleOpenAll,
  trans: () => applyTransition('fade', 1),
  addVTrack: () => addTrack('video'), addATrack: () => addTrack('audio'),
  zoomIn: () => setZoom(S.zoom * 1.35), zoomOut: () => setZoom(S.zoom / 1.35),
  zoomFit: () => { const w = $('#tlScroll').clientWidth - HEAD - 40; setZoom(clamp(w / Math.max(10, projEnd()), 6, 500)); $('#tlScroll').scrollLeft = 0; },
};

function bindUI() {
  hydrateIcons();
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-cmd]'); if (b && CMD[b.dataset.cmd]) CMD[b.dataset.cmd](); });
  // вкладки слева
  $$('.tab').forEach((t) => t.addEventListener('click', () => {
    $$('.tab').forEach((x) => x.classList.toggle('on', x === t));
    for (const id of ['media', 'lib', 'layers', 'player']) $('#tab-' + id).hidden = t.dataset.tab !== id;
    if (t.dataset.tab === 'layers') renderLayers();
  }));
  $('#animClipSel').addEventListener('change', (e) => { if (e.target.value) selectClip(e.target.value); });
  bindLayersUI();
  // линейка, масштаб, громкость
  $('#tlRuler').addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.closest('.corner')) scrub(e); });
  $('#zoomRange').addEventListener('input', (e) => setZoom(sliderToZoom(+e.target.value)));
  $('#masterVol').addEventListener('input', (e) => { Pre.vol = e.target.value / 100; Pre.syncPlayback(S.playing); });
  $('#tlScroll').addEventListener('wheel', (e) => {
    if (e.ctrlKey) { e.preventDefault(); setZoom(S.zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX); }
    else if (!e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX) && $('#tlScroll').scrollHeight <= $('#tlScroll').clientHeight + 2) { $('#tlScroll').scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  // высота таймлайна
  $('#split').addEventListener('mousedown', (e) => {
    e.preventDefault();
    const y0 = e.clientY, h0 = $('#timeline').getBoundingClientRect().height;
    const mv = (ev) => document.documentElement.style.setProperty('--tlh', clamp(h0 - (ev.clientY - y0), 190, window.innerHeight - 320) + 'px');
    const up = () => { document.removeEventListener('mousemove', mv); document.removeEventListener('mouseup', up); };
    document.addEventListener('mousemove', mv); document.addEventListener('mouseup', up);
  });
  // файлы, брошенные в окно
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    if (e.dataTransfer.files && e.dataTransfer.files.length) await importPaths([...e.dataTransfer.files].map((f) => window.ff.pathForFile(f)));
  });
  window.ff.onProgress((d) => { if (Export.onProgress) Export.onProgress(d); });
  // клавиатура
  window.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    const typing = tag === 'textarea' || (tag === 'input' && !['range', 'checkbox', 'color'].includes(e.target.type)) || tag === 'select';
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && !e.altKey) {
      const k = e.key.toLowerCase();
      const map = { s: e.shiftKey ? 'saveAs' : 'save', o: 'open', i: 'import', e: 'export', z: e.shiftKey ? 'redo' : (typing ? null : 'undo'), y: typing ? null : 'redo', d: 'dup' };
      if (map[k]) { e.preventDefault(); CMD[map[k]](); }
      return;
    }
    if (typing || $('#modalRoot').children.length) return;
    const k = e.key;
    if (tag === 'input' && e.target.type === 'range' && k.startsWith('Arrow')) return;
    if (e.altKey && (k === 'ArrowLeft' || k === 'ArrowRight')) { e.preventDefault(); kfNav(k === 'ArrowLeft' ? -1 : 1); return; }
    if (k === 'F2') { e.preventDefault(); renameSelection(); return; }
    if (k === 'k' || k === 'K' || k === 'л' || k === 'Л') { e.preventDefault(); kfToggleHere(); return; }
    const keyMap = { ' ': 'play', s: 'split', S: 'split', n: 'snap', N: 'snap', Home: 'toStart', End: 'toEnd', '+': 'zoomIn', '=': 'zoomIn', '-': 'zoomOut', F1: 'help' };
    if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); if (kfDeleteSel() || deleteLayerSelection()) return; CMD[e.shiftKey ? 'ripple' : 'del'](); }
    else if (k === 'ArrowLeft' || k === 'ArrowRight') { e.preventDefault(); const dir = k === 'ArrowLeft' ? -1 : 1; if (e.shiftKey) Pre.seek(S.t + dir); else stepFrame(dir); }
    else if (keyMap[k]) { e.preventDefault(); CMD[keyMap[k]](); }
    if (k === ' ' && document.activeElement && document.activeElement.tagName === 'BUTTON') document.activeElement.blur();
  });
}

async function tryRestore() {
  let d;
  try { d = JSON.parse(localStorage.getItem('ff.autosave') || 'null'); } catch (e) { d = null; }
  if (!d || !d.proj || !d.proj.clips || !d.proj.clips.length) return;
  const ok = await confirmBox('Восстановить прошлую сессию?', `Найден автосохранённый проект «${d.proj.name}» (клипов: ${d.proj.clips.length}). Восстановить его?`, 'Восстановить');
  if (ok) { loadProject(d.proj, d.file); setDirty(true); toast('Сессия восстановлена.', 'ok', 2500); }
  else { try { localStorage.removeItem('ff.autosave'); } catch (e) { /* ignore */ } }
}

window.addEventListener('DOMContentLoaded', async () => {
  bindUI();
  Pre.init();
  updateTransportUI();
  $('#zoomRange').value = zoomToSlider(S.zoom);
  const [info, assets] = await Promise.all([window.ff.init(), window.ff.assets()]);
  S.caps = info.caps; S.assets = assets;
  renderLibrary();
  renderMedia();
  histReset();
  refreshAll();
  Player.init();
  Upd.init();
  tryRestore();
});
