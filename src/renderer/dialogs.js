'use strict';
/* ====== экспорт ====== */
const EXPORT_DEFAULTS = { format: 'mp4', codec: 'h264', quality: 'high', res: 'project', fps: 'project', preset: 'medium', audioBitrate: 192, gpu: false };
const QUALITIES = [['low', 'Черновик'], ['medium', 'Хорошее'], ['high', 'Высокое'], ['max', 'Максимум']];
const QUALITY_HINTS = {
  low: 'Маленький файл, заметно сжатие — для быстрой проверки.',
  medium: 'Хороший баланс размера и качества — для соцсетей и мессенджеров.',
  high: 'Почти без потерь на глаз — рекомендуется для большинства задач.',
  max: 'Практически без потерь, файл самый большой — для архива и дальнейшего монтажа.',
};
const RES_OPTIONS = [['project', 'Как в проекте'], [2160, '4K (2160p)'], [1440, '2K (1440p)'], [1080, 'Full HD (1080p)'], [720, 'HD (720p)'], [480, 'SD (480p)'], [360, '360p']];

const even = (v) => Math.max(2, Math.round(v / 2) * 2);
function outSize(res) {
  const p = S.proj;
  if (res === 'project') return [even(p.width), even(p.height)];
  const k = +res / Math.min(p.width, p.height);
  return [even(p.width * k), even(p.height * k)];
}
function outFps(o) {
  if (o.format === 'gif') return o.fps === 'project' ? Math.min(S.proj.fps, 15) : Math.min(+o.fps, 30);
  return o.fps === 'project' ? S.proj.fps : +o.fps;
}
function estimateMB(o) {
  const dur = projEnd(), [w, h] = outSize(o.res), fps = outFps(o);
  if (o.format === 'mp3') return (o.audioBitrate / 1000) * dur / 8;
  if (o.format === 'gif') return (w * h * fps * dur * 0.1) / 1e6;
  const q = ['low', 'medium', 'high', 'max'].indexOf(o.quality);
  let v = [2.5, 5, 10, 20][q] * ((w * h) / (1920 * 1080)) * (0.55 + 0.45 * (fps / 30));
  if (o.format === 'webm') v *= 0.75;
  if (o.format === 'mp4' && o.codec === 'h265') v *= 0.6;
  if (o.gpu) v *= 1.3;
  return ((v + o.audioBitrate / 1000) * dur) / 8;
}
const fmtMB = (mb) => (mb >= 1000 ? (mb / 1000).toFixed(1) + ' ГБ' : mb >= 10 ? Math.round(mb) + ' МБ' : mb.toFixed(1) + ' МБ');
const fmtETA = (s) => (s == null ? '' : s >= 60 ? `~${Math.floor(s / 60)} мин ${Math.round(s % 60)} с` : `~${Math.max(1, Math.round(s))} с`);

function showExport() {
  if (!S.proj.clips.length) { toast('Добавьте клипы на таймлайн — экспортировать пока нечего.', 'info'); return; }
  if (S.playing) Pre.pause();
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem('ff.export') || '{}'); } catch (e) { /* ignore */ }
  const o = { ...EXPORT_DEFAULTS, ...saved };
  const caps = S.caps;
  if (o.format === 'webm' && !caps.vp9) o.format = 'mp4';
  if (o.format === 'mp3' && !caps.mp3) o.format = 'mp4';
  if (o.codec === 'h265' && !caps.h265) o.codec = 'h264';

  const wrap = el('div', { style: { display: 'grid', gap: '12px' } });
  const frow = (label, ctl, hint) => el('div', { class: 'frow' }, el('label', {}, label), el('div', { style: { display: 'grid', gap: '4px' } }, ctl, hint && el('div', { class: 'hint' }, hint)));
  const seg = (opts, key, onSet) => el('div', { class: 'seg' }, opts.map(([v, t, dis]) => el('button', { class: o[key] === v ? 'on' : '', disabled: dis, title: dis ? 'Недоступно в этой сборке ffmpeg' : '', onclick: () => { o[key] = v; if (onSet) onSet(); draw(); } }, t)));
  const sel = (opts, key, cast = (x) => x) => el('select', { value: String(o[key]), onchange: (e) => { o[key] = cast(e.target.value); draw(); } }, opts.map(([v, t]) => el('option', { value: String(v) }, t)));

  function draw() {
    wrap.innerHTML = '';
    if (o.format === 'gif' && o.res !== 'project' && +o.res > 720) o.res = 480;
    if (o.format === 'gif' && o.res === 'project' && Math.min(S.proj.width, S.proj.height) > 720) o.res = 480;
    const rows = [];
    rows.push(frow('Формат', seg([['mp4', 'MP4'], ['webm', 'WebM', !caps.vp9], ['gif', 'GIF'], ['mp3', 'Только звук (MP3)', !caps.mp3]], 'format'),
      { mp4: 'Универсальный формат: YouTube, соцсети, телефоны, Windows.', webm: 'Для веб-сайтов и браузеров.', gif: 'Короткая анимация без звука.', mp3: 'Сохраняется только звуковая дорожка.' }[o.format]));
    if (o.format === 'mp4') rows.push(frow('Кодек', seg([['h264', 'H.264 — везде'], ['h265', 'H.265 — файл меньше', !caps.h265]], 'codec')));
    if (o.format !== 'mp3') {
      const resOpts = RES_OPTIONS.filter(([v]) => o.format !== 'gif' || v === 'project' || +v <= 720).map(([v, n]) => { const [w, h] = outSize(v); return [v, `${n} — ${w}×${h}`]; });
      rows.push(frow('Разрешение', sel(resOpts, 'res', (v) => (v === 'project' ? v : +v))));
      const fpsOpts = [['project', `Как в проекте (${S.proj.fps} к/с)`], ...(o.format === 'gif' ? [10, 15, 20, 24] : [24, 25, 30, 50, 60]).map((f) => [f, f + ' к/с'])];
      rows.push(frow('Частота кадров', sel(fpsOpts, 'fps', (v) => (v === 'project' ? v : +v)), o.format === 'gif' && o.fps === 'project' ? `Для GIF будет использовано ${outFps(o)} к/с.` : null));
    }
    if (o.format === 'mp4' || o.format === 'webm') {
      rows.push(frow('Качество', seg(QUALITIES, 'quality'), QUALITY_HINTS[o.quality]));
      rows.push(frow('Скорость рендера', sel([['fast', 'Быстро — файл чуть больше'], ['medium', 'Баланс'], ['slow', 'Медленно — файл чуть меньше']], 'preset')));
    }
    if (o.format !== 'gif') rows.push(frow('Звук', sel([[96, '96 кбит/с'], [128, '128 кбит/с'], [192, '192 кбит/с — рекомендуется'], [256, '256 кбит/с'], [320, '320 кбит/с — максимум']], 'audioBitrate', Number)));
    if (o.format === 'mp4') {
      const ok = o.codec === 'h265' ? caps.nvencHevc : caps.nvenc;
      rows.push(frow('Видеокарта', el('label', { style: { display: 'flex', gap: '8px', alignItems: 'center', color: ok ? 'inherit' : 'var(--dim)' } },
        el('input', { type: 'checkbox', checked: ok && o.gpu, disabled: !ok, onchange: (e) => { o.gpu = e.target.checked; draw(); } }), 'Ускорить на NVIDIA (NVENC)'),
        ok ? 'Быстрее, но при том же качестве файл немного больше.' : 'Видеокарта NVIDIA с поддержкой NVENC не найдена.'));
    }
    const [w, h] = outSize(o.res);
    rows.push(el('div', { class: 'est', html: `Длительность: <b>${fmtDur(projEnd())}</b>` + (o.format !== 'mp3' ? ` · Кадр: <b>${w}×${h}</b> · <b>${outFps(o)}</b> к/с` : '') + ` · Примерный размер: <b>≈ ${fmtMB(estimateMB(o))}</b>` }));
    wrap.append(...rows);
  }
  draw();
  modal({
    title: 'Экспорт видео', wide: true, body: wrap,
    buttons: [{ text: 'Отмена' }, { text: 'Выбрать файл и рендерить', cls: 'accent', onClick: () => { startExport(o); } }],
  });
}

const Export = { onProgress: null };
async function startExport(o) {
  const P = S.proj;
  const out = await window.ff.pickOutput({ defaultName: P.name.replace(/[\\/:*?"<>|]/g, '_'), format: o.format });
  if (!out) return;
  try { localStorage.setItem('ff.export', JSON.stringify(o)); } catch (e) { /* ignore */ }
  const [w, h] = outSize(o.res);
  const settings = { format: o.format, codec: o.codec, quality: o.quality, preset: o.preset, gpu: !!o.gpu && (o.codec === 'h265' ? S.caps.nvencHevc : S.caps.nvenc), width: w, height: h, fps: outFps(o), audioBitrate: +o.audioBitrate };
  const textImages = {};
  for (const c of P.clips) if (c.type === 'text' && !isOff(c)) textImages[c.id] = renderTextCanvas(c.text, w, h).toDataURL('image/png');
  const project = { width: P.width, height: P.height, bg: P.bg, tracks: P.tracks, clips: P.clips, media: P.media.map(({ thumb, peaks, ...m }) => m) };

  const bar = el('div', { class: 'bar' }, el('div'));
  const status = el('div', { class: 'info' }, 'Подготовка…');
  const pm = modal({
    title: 'Идёт рендер…', body: [bar, status, el('div', { class: 'hint' }, 'Не закрывайте программу до завершения. Пока идёт рендер, проект можно не трогать.')],
    buttons: [{ text: 'Отменить рендер', cls: 'danger', onClick: async () => { status.textContent = 'Останавливаю…'; await window.ff.cancelRender(); return false; } }],
  });
  Export.onProgress = (d) => {
    $('div', bar).style.width = (d.percent * 100).toFixed(1) + '%';
    status.innerHTML = (d.stage && d.stage !== 'Рендер' ? `${d.stage} ` : '') + `<b>${Math.round(d.percent * 100)}%</b>` + (d.eta != null ? ` · осталось ${fmtETA(d.eta)}` : '') + (d.speed ? ` · скорость ${d.speed.toFixed(1)}×` : '');
  };
  const res = await window.ff.render({ project, settings, textImages, out });
  Export.onProgress = null;
  pm.close();
  if (res.ok) {
    modal({
      title: 'Готово!', body: [el('p', { style: { margin: 0 } }, 'Видео сохранено:'), el('div', { class: 'est', style: { wordBreak: 'break-all' } }, out)],
      buttons: [{ text: 'Закрыть' }, { text: 'Показать в папке', onClick: () => { window.ff.showInFolder(out); } }, { text: 'Открыть файл', cls: 'accent', onClick: () => { window.ff.openFile(out); } }],
    });
  } else if (res.cancelled) toast('Рендер отменён.', 'info');
  else modal({ title: 'Не удалось отрендерить', body: [el('p', { style: { margin: 0 } }, 'ffmpeg сообщил об ошибке. Проверьте, что исходные файлы на месте и папка для сохранения доступна для записи.'), el('pre', { class: 'err' }, res.error || 'Неизвестная ошибка')], buttons: [{ text: 'Закрыть', cls: 'accent' }] });
}

/* ====== справка ====== */
function showHelp() {
  const keys = [
    ['Пробел', 'Пуск / пауза'], ['S', 'Разрезать клип по красному указателю'], ['Delete', 'Удалить выбранный клип'], ['Shift + Delete', 'Удалить и сдвинуть соседние клипы'],
    ['Ctrl + D', 'Дублировать клип'], ['Ctrl + Z / Ctrl + Y', 'Отменить / повторить'], ['← / →', 'Кадр назад / вперёд (с Shift — на секунду)'], ['Home / End', 'В начало / в конец'],
    ['+ / −', 'Масштаб таймлайна (также Ctrl + колесо мыши)'], ['N', 'Включить / выключить «магнит»'], ['Alt при перетаскивании', 'Временно отключить магнит'],
    ['Ctrl + S / O / I / E', 'Сохранить / открыть проект / импорт / экспорт'],
  ];
  const body = el('div', { class: 'help' },
    el('h3', {}, 'Быстрый старт'),
    el('ol', {},
      el('li', {}, el('b', {}, 'Импорт. '), 'Нажмите «Импорт» или перетащите видео, музыку и картинки в окно программы. Первое видео задаст размер и частоту кадров проекта.'),
      el('li', {}, el('b', {}, 'Монтаж. '), 'Перетащите файл из «Мои файлы» на дорожку (или дважды кликните по нему). Края клипа тянутся мышкой — это обрезка. Сам клип можно двигать, в том числе на другую дорожку.'),
      el('li', {}, el('b', {}, 'Резка. '), 'Поставьте красный указатель (кликните по линейке сверху) и нажмите S или «Разрезать».'),
      el('li', {}, el('b', {}, 'Свойства. '), 'Кликните по клипу — справа появятся скорость, громкость, масштаб, поворот, прозрачность, цвет и эффекты, плавное появление и исчезновение.'),
      el('li', {}, el('b', {}, 'Переходы. '), 'Поставьте два клипа вплотную на одной дорожке, наведите мышь на стык и нажмите «+» (или выберите клип и откройте Библиотека → Переходы). Тип и длительность меняются справа.'),
      el('li', {}, el('b', {}, 'Анимация. '), 'В «Положение и размер» нажмите секундомер рядом со свойством, передвиньте указатель и измените значение — ключевые кадры (жёлтые ромбики на клипе) создаются сами.'),
      el('li', {}, el('b', {}, 'Хромакей и стабилизация. '), 'Выберите клип и включите нужный раздел справа. Для хромакея клип кладут на дорожку выше фона; цвет можно взять «Пипеткой» прямо из кадра.'),
      el('li', {}, el('b', {}, 'Библиотека. '), 'Во вкладке «Библиотека» — заголовки, фоны, оверлеи, стикеры и звуки. Перетащите на таймлайн или нажмите «+».'),
      el('li', {}, el('b', {}, 'Экспорт. '), 'Кнопка «Экспорт»: выберите формат, разрешение (360p–4K), качество, частоту кадров и сохраните файл.')),
    el('h3', {}, 'Дорожки'),
    el('p', { style: { margin: 0 } }, 'V1–V3 — видео, картинки и текст: чем выше дорожка, тем выше слой в кадре (V3 поверх V1). A1–A2 — звук. Звук видео-клипов играет сам, отдельно его выделять не нужно. Глазок/динамик слева — скрыть дорожку или выключить звук.'),
    el('h3', {}, 'Сочетания клавиш'),
    el('table', {}, keys.map(([k, d]) => el('tr', {}, el('td', {}, k.split(' / ').map((x, i) => [i ? ' / ' : '', el('kbd', {}, x)])), el('td', {}, d)))),
    el('h3', {}, 'Полезно знать'),
    el('ul', {},
      el('li', {}, 'Проект сохраняется в файл .ffproj. Исходные видео копироваться не будут — не переносите и не удаляйте их.'),
      el('li', {}, 'Незавершённая работа автоматически запоминается: при следующем запуске программа предложит её восстановить.'),
      el('li', {}, 'Если предпросмотр не показывает какой-то файл (редкий кодек), экспорт всё равно его обработает.')));
  modal({ title: 'Инструкция', body, wide: true, buttons: [{ text: 'Понятно', cls: 'accent' }] });
}
