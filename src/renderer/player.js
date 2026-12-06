'use strict';
/* ====== Музыкальный плеер ======
   Слушайте музыку, не выходя из редактора: плейлисты, перемотка, громкость, перемешивание и повтор.
   Форматы, которые не умеет проигрывать окно (WMA, APE и т. п.), автоматически перекодируются через ffmpeg.
   Любой трек одной кнопкой добавляется на звуковую дорожку проекта. */
const Player = (() => {
  const KEY = 'ff.player';
  const st = { lists: [], cur: null, idx: -1, volume: 0.8, muted: false, shuffle: false, repeat: 'off', pauseOnPlay: true, playing: false, time: 0, dur: 0 };
  const audio = new Audio();
  audio.preload = 'metadata';
  let loadedPath = null, history = [], seeking = false, ticker = 0;

  const save = () => {
    try { localStorage.setItem(KEY, JSON.stringify({ lists: st.lists, cur: st.cur, idx: st.idx, volume: st.volume, muted: st.muted, shuffle: st.shuffle, repeat: st.repeat, pauseOnPlay: st.pauseOnPlay })); } catch (e) { /* квота */ }
  };
  const load = () => {
    try {
      const d = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (d && Array.isArray(d.lists)) Object.assign(st, { lists: d.lists, cur: d.cur, idx: d.idx ?? -1, volume: d.volume ?? 0.8, muted: !!d.muted, shuffle: !!d.shuffle, repeat: d.repeat || 'off', pauseOnPlay: d.pauseOnPlay !== false });
    } catch (e) { /* повреждённые данные — начнём с нуля */ }
    if (!st.lists.length) st.lists.push({ id: uid(), name: 'Моя музыка', tracks: [] });
    if (!st.lists.some((l) => l.id === st.cur)) st.cur = st.lists[0].id;
    audio.volume = st.muted ? 0 : st.volume;
  };

  const list = () => st.lists.find((l) => l.id === st.cur);
  const track = () => { const l = list(); return l && l.tracks[st.idx] ? l.tracks[st.idx] : null; };
  const titleOf = (t) => (t.title || t.name.replace(/\.[^.]+$/, ''));
  const fmtT = (s) => { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + pad2(Math.floor(s % 60)); };

  /* ---------- воспроизведение ---------- */
  async function loadTrack(t, tryTranscode = true) {
    const src = t.tcPath || t.path;
    if (loadedPath === src) return true;
    loadedPath = src;
    audio.src = fileURL(src);
    audio._tr = t; audio._tryTc = tryTranscode;
    return true;
  }
  async function playIndex(i, listId) {
    if (listId && listId !== st.cur) { st.cur = listId; }
    const l = list();
    if (!l || !l.tracks[i]) return;
    st.idx = i;
    await loadTrack(l.tracks[i]);
    try { await audio.play(); } catch (e) { /* ошибка обработает событие error */ }
    save(); render();
  }
  function play() {
    if (!track()) { const l = list(); if (l && l.tracks.length) playIndex(st.idx >= 0 ? st.idx : 0); else toast('Добавьте музыку в плейлист.', 'info', 2500); return; }
    if (!audio.src) loadTrack(track());
    audio.play().catch(() => {});
  }
  function pause() { if (!audio.paused) audio.pause(); }
  function toggle() { if (audio.paused) play(); else pause(); }
  function next(auto) {
    const l = list();
    if (!l || !l.tracks.length) return;
    if (auto && st.repeat === 'one') { audio.currentTime = 0; audio.play().catch(() => {}); return; }
    let i;
    if (st.shuffle && l.tracks.length > 1) { do { i = Math.floor(Math.random() * l.tracks.length); } while (i === st.idx); history.push(st.idx); }
    else {
      i = st.idx + 1;
      if (i >= l.tracks.length) { if (st.repeat === 'all' || !auto) i = 0; else { audio.pause(); audio.currentTime = 0; render(); return; } }
    }
    playIndex(i);
  }
  function prev() {
    const l = list();
    if (!l || !l.tracks.length) return;
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    const i = st.shuffle && history.length ? history.pop() : (st.idx - 1 + l.tracks.length) % l.tracks.length;
    playIndex(i);
  }
  function seek(frac) { if (audio.duration) audio.currentTime = clamp(frac, 0, 1) * audio.duration; }
  function setVolume(v) { st.volume = clamp(v, 0, 1); st.muted = false; audio.volume = st.volume; save(); renderControls(); }
  function toggleMute() { st.muted = !st.muted; audio.volume = st.muted ? 0 : st.volume; save(); renderControls(); }

  audio.addEventListener('play', () => { st.playing = true; updateMini(); renderControls(); tickStart(); setSession(); });
  audio.addEventListener('pause', () => { st.playing = false; updateMini(); renderControls(); });
  audio.addEventListener('ended', () => next(true));
  audio.addEventListener('loadedmetadata', () => {
    st.dur = audio.duration || 0;
    const t = audio._tr;
    if (t && Number.isFinite(audio.duration) && !t.dur) { t.dur = audio.duration; save(); render(); }
    updateProgress();
  });
  audio.addEventListener('error', async () => {
    const t = audio._tr;
    if (t && audio._tryTc && !t.tcPath) { // формат не поддерживается окном — перекодируем через ffmpeg
      audio._tryTc = false;
      toast(`«${titleOf(t)}»: формат нужно преобразовать, подождите…`, 'info', 2500);
      const r = await window.ff.audioTranscode(t.path);
      if (r.ok) { t.tcPath = r.path; loadedPath = null; await loadTrack(t, false); audio.play().catch(() => {}); return; }
      toast(r.error, 'err', 7000);
    } else if (t) toast(`Не удалось воспроизвести «${titleOf(t)}»: файл не найден или повреждён.`, 'err', 6000);
    st.playing = false; updateMini(); renderControls();
  });
  function tickStart() {
    clearInterval(ticker);
    ticker = setInterval(() => { if (audio.paused) { clearInterval(ticker); } updateProgress(); }, 200);
  }
  function setSession() {
    if (!('mediaSession' in navigator)) return;
    const t = track();
    try {
      navigator.mediaSession.metadata = new MediaMetadata({ title: t ? titleOf(t) : 'FrameForge', artist: (t && t.artist) || 'FrameForge' });
      navigator.mediaSession.setActionHandler('play', play); navigator.mediaSession.setActionHandler('pause', pause);
      navigator.mediaSession.setActionHandler('nexttrack', () => next(false)); navigator.mediaSession.setActionHandler('previoustrack', prev);
    } catch (e) { /* не везде доступно */ }
  }

  /* ---------- плейлисты ---------- */
  async function addFiles(paths, listId) {
    const l = st.lists.find((x) => x.id === (listId || st.cur));
    if (!l) return;
    let added = 0;
    for (const p of paths.filter(Boolean)) {
      if (l.tracks.some((t) => t.path === p)) continue;
      const r = await window.ff.audioMeta(p);
      if (!r.ok) { toast(r.error, 'err', 5000); continue; }
      l.tracks.push({ id: uid(), path: p, name: p.split(/[\\/]/).pop(), title: r.title || '', artist: r.artist || '', dur: r.dur || 0 });
      added++;
    }
    save(); render();
    if (added) toast(`Добавлено треков: ${added}.`, 'ok', 2000);
  }
  async function pickFiles() { const p = await window.ff.pickAudio(); if (p.length) await addFiles(p); }
  async function newList() {
    const name = await promptBox('Новый плейлист', 'Название плейлиста:', 'Плейлист ' + (st.lists.length + 1), 'Создать');
    if (!name) return;
    const l = { id: uid(), name, tracks: [] };
    st.lists.push(l); st.cur = l.id; st.idx = -1;
    save(); render();
  }
  async function renameList() {
    const l = list();
    const name = l && (await promptBox('Переименовать плейлист', 'Новое название:', l.name));
    if (name) { l.name = name; save(); render(); }
  }
  async function deleteList() {
    const l = list();
    if (!l) return;
    if (st.lists.length === 1 && !l.tracks.length) { toast('Это единственный плейлист.', 'info', 2000); return; }
    if (!(await confirmBox('Удалить плейлист?', `Плейлист «${l.name}» (треков: ${l.tracks.length}) будет удалён. Сами файлы с музыкой останутся на диске.`, 'Удалить', 'danger'))) return;
    const wasPlaying = !audio.paused && st.cur === l.id;
    st.lists = st.lists.filter((x) => x.id !== l.id);
    if (!st.lists.length) st.lists.push({ id: uid(), name: 'Моя музыка', tracks: [] });
    st.cur = st.lists[0].id; st.idx = -1;
    if (wasPlaying) { audio.pause(); audio.removeAttribute('src'); loadedPath = null; }
    save(); render();
  }
  function selectList(id) { if (st.lists.some((l) => l.id === id)) { st.cur = id; st.idx = -1; if (!audio.paused) { /* музыка продолжает играть из прежнего списка */ } save(); render(); } }
  function removeTrack(i) {
    const l = list();
    if (!l || !l.tracks[i]) return;
    const was = i === st.idx;
    l.tracks.splice(i, 1);
    if (was) { audio.pause(); audio.removeAttribute('src'); loadedPath = null; st.idx = -1; } else if (i < st.idx) st.idx--;
    save(); render();
  }
  function moveTrack(from, to) {
    const l = list();
    if (!l || from === to || !l.tracks[from]) return;
    const cur = track(), [t] = l.tracks.splice(from, 1);
    l.tracks.splice(to, 0, t);
    st.idx = cur ? l.tracks.indexOf(cur) : -1;
    save(); render();
  }
  async function toTimeline(t) {
    const m = await ensureMedia(t.path);
    if (m) { addMediaClip(m, { track: 'A1' }); toast(`«${titleOf(t)}» добавлен на звуковую дорожку.`, 'ok', 2200); }
  }
  async function addFromProject() {
    const auds = S.proj.media.filter((m) => m.kind === 'audio');
    if (!auds.length) { toast('В проекте нет звуковых файлов.', 'info', 2500); return; }
    await addFiles(auds.map((m) => m.path));
  }

  /* ---------- интерфейс ---------- */
  let dragIdx = -1;
  function render() {
    const box = $('#playerBody');
    if (!box) return;
    box.innerHTML = '';
    const l = list();
    box.append(
      el('div', { class: 'pl-head' },
        el('select', { class: 'pl-select', title: 'Плейлист', onchange: (e) => selectList(e.target.value) }, st.lists.map((x) => el('option', { value: x.id, selected: x.id === st.cur }, `${x.name} (${x.tracks.length})`))),
        el('button', { class: 'mini2', title: 'Новый плейлист', onclick: newList }, icon('plus')),
        el('button', { class: 'mini2', title: 'Переименовать', onclick: renameList }, icon('edit')),
        el('button', { class: 'mini2', title: 'Удалить плейлист', onclick: deleteList }, icon('trash'))),
      el('div', { class: 'btnrow' },
        el('button', { class: 'btn', onclick: pickFiles }, icon('plus'), 'Добавить музыку'),
        el('button', { class: 'btn', title: 'Добавить в плейлист аудиофайлы, уже импортированные в проект', onclick: addFromProject }, 'Из проекта')),
    );
    const tr = el('div', { class: 'pl-tracks', id: 'plTracks' });
    if (!l.tracks.length) tr.append(el('div', { class: 'empty' }, icon('music'), el('p', {}, 'Плейлист пуст.'), el('p', { class: 'dim' }, 'Нажмите «Добавить музыку» или перетащите сюда MP3, WAV, FLAC, OGG, M4A и другие аудиофайлы.')));
    l.tracks.forEach((t, i) => {
      const row = el('div', { class: 'pl-row' + (i === st.idx ? ' on' : ''), draggable: 'true', title: t.path + '\nДвойной клик — играть',
        ondblclick: () => playIndex(i),
        ondragstart: (e) => { dragIdx = i; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('application/x-ff-track', String(i)); },
        ondragover: (e) => { if (dragIdx >= 0) { e.preventDefault(); row.classList.add('drop'); } },
        ondragleave: () => row.classList.remove('drop'),
        ondrop: (e) => { if (dragIdx >= 0) { e.preventDefault(); e.stopPropagation(); row.classList.remove('drop'); const f = dragIdx; dragIdx = -1; moveTrack(f, i); } },
        ondragend: () => { dragIdx = -1; },
      },
      el('button', { class: 'pl-play', title: i === st.idx && st.playing ? 'Пауза' : 'Играть', onclick: () => (i === st.idx ? toggle() : playIndex(i)) }, icon(i === st.idx && st.playing ? 'pause' : 'play')),
      el('div', { class: 'pl-info' }, el('div', { class: 'pl-title' }, titleOf(t)), el('div', { class: 'pl-sub' }, t.artist || '')),
      el('span', { class: 'pl-dur' }, t.dur ? fmtT(t.dur) : '–:––'),
      el('button', { class: 'mini2', title: 'Добавить на звуковую дорожку проекта', onclick: () => toTimeline(t) }, icon('film')),
      el('button', { class: 'mini2', title: 'Убрать из плейлиста', onclick: () => removeTrack(i) }, icon('x')));
      tr.append(row);
    });
    box.append(tr);
    box.append(el('label', { class: 'pl-opt', title: 'Музыка плеера замолкает, когда вы запускаете просмотр проекта' }, el('input', { type: 'checkbox', checked: st.pauseOnPlay, onchange: (e) => { st.pauseOnPlay = e.target.checked; save(); } }), 'Ставить на паузу при просмотре проекта'));
    renderControls();
    updateMini();
  }

  /** Верхняя «карточка» плеера: название, перемотка, кнопки, громкость. */
  function renderControls() {
    const c = $('#playerCtl');
    if (!c) return;
    const t = track();
    c.innerHTML = '';
    const seekR = el('input', { type: 'range', id: 'plSeek', min: 0, max: 1000, value: 0, title: 'Перемотка' });
    seekR.addEventListener('input', () => { seeking = true; $('#plCur').textContent = fmtT((seekR.value / 1000) * (audio.duration || 0)); });
    seekR.addEventListener('change', () => { seek(seekR.value / 1000); seeking = false; });
    const vol = el('input', { type: 'range', id: 'plVol', min: 0, max: 100, value: Math.round((st.muted ? 0 : st.volume) * 100), title: 'Громкость' });
    vol.addEventListener('input', () => setVolume(vol.value / 100));
    c.append(
      el('div', { class: 'pl-now' }, el('div', { class: 'pl-cover' + (st.playing ? ' spin' : '') }, icon('music')),
        el('div', { class: 'pl-meta' }, el('div', { class: 'pl-nt' }, t ? titleOf(t) : 'Ничего не играет'), el('div', { class: 'pl-na' }, t ? (t.artist || list().name) : 'Выберите трек в списке'))),
      el('div', { class: 'pl-seek' }, el('span', { id: 'plCur', class: 'tc2' }, '0:00'), seekR, el('span', { id: 'plDur', class: 'tc2' }, '0:00')),
      el('div', { class: 'pl-btns' },
        el('button', { class: 'pb' + (st.shuffle ? ' on' : ''), title: 'Перемешать', onclick: () => { st.shuffle = !st.shuffle; save(); renderControls(); } }, icon('shuffle')),
        el('button', { class: 'pb', title: 'Предыдущий', onclick: prev }, icon('skipBack')),
        el('button', { class: 'pb big', title: st.playing ? 'Пауза' : 'Играть', onclick: toggle }, icon(st.playing ? 'pause' : 'play')),
        el('button', { class: 'pb', title: 'Следующий', onclick: () => next(false) }, icon('skipFwd')),
        el('button', { class: 'pb' + (st.repeat !== 'off' ? ' on' : ''), title: { off: 'Повтор выключен', all: 'Повторять плейлист', one: 'Повторять трек' }[st.repeat], onclick: () => { st.repeat = { off: 'all', all: 'one', one: 'off' }[st.repeat]; save(); renderControls(); } }, icon('repeat'), st.repeat === 'one' ? el('span', { class: 'rone' }, '1') : null)),
      el('div', { class: 'pl-vol' }, el('button', { class: 'pb', title: st.muted ? 'Включить звук' : 'Выключить звук', onclick: toggleMute }, icon(st.muted || st.volume === 0 ? 'volumeOff' : 'volume')), vol, el('span', { class: 'tc2' }, Math.round((st.muted ? 0 : st.volume) * 100) + '%')));
    updateProgress();
  }
  function updateProgress() {
    const d = audio.duration, cur = audio.currentTime || 0;
    const s = $('#plSeek');
    if (s && !seeking) { s.value = d ? Math.round((cur / d) * 1000) : 0; const a = $('#plCur'); if (a) a.textContent = fmtT(cur); }
    const e = $('#plDur'); if (e) e.textContent = d && Number.isFinite(d) ? fmtT(d) : '0:00';
    const mb = $('#miniBar');
    if (mb) mb.style.width = (d ? (cur / d) * 100 : 0) + '%';
  }
  function updateMini() {
    const m = $('#miniPlayer');
    if (!m) return;
    const t = track();
    m.classList.toggle('idle', !t);
    $('#miniTitle').textContent = t ? titleOf(t) : 'Плеер: ничего не играет';
    const b = $('#miniPlay'); b.innerHTML = ''; b.append(icon(st.playing ? 'pause' : 'play'));
  }

  function init() {
    load();
    render();
    $('#miniPlay').addEventListener('click', toggle);
    $('#miniPrev').addEventListener('click', prev);
    $('#miniNext').addEventListener('click', () => next(false));
    $('#miniTitle').addEventListener('click', () => { $$('.tab').find((x) => x.dataset.tab === 'player').click(); });
    // файлы, брошенные на панель плеера, попадают в плейлист (а не в проект)
    const pane = $('#tab-player');
    pane.addEventListener('dragover', (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); pane.classList.add('drop'); } });
    pane.addEventListener('dragleave', (e) => { if (!pane.contains(e.relatedTarget)) pane.classList.remove('drop'); });
    pane.addEventListener('drop', (e) => {
      pane.classList.remove('drop');
      if (!e.dataTransfer.files || !e.dataTransfer.files.length) return;
      e.preventDefault(); e.stopPropagation();
      addFiles([...e.dataTransfer.files].map((f) => window.ff.pathForFile(f)));
    });
    window.addEventListener('beforeunload', () => { save(); });
  }

  return { init, play, pause, toggle, next, prev, seek, setVolume, addFiles, pauseOnPlay: () => st.pauseOnPlay, isPlaying: () => st.playing, _st: st, _audio: audio, playIndex };
})();
