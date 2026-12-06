'use strict';
/* ====== Обновления через GitHub ======
   Программа спрашивает у GitHub последний релиз репозитория, сравнивает версии, скачивает установщик
   (с проверкой размера и контрольной суммы) и запускает установку. Репозиторий прописывается в сборку
   автоматически (GitHub Actions), но его можно изменить в окне «Обновления». */
const Upd = (() => {
  let cfg = null, avail = null, busy = false;
  const fmtSize = (b) => (b >= 1e6 ? (b / 1e6).toFixed(1) + ' МБ' : Math.max(1, Math.round(b / 1e3)) + ' КБ');
  const MODE = { installer: 'установленная версия — обновится автоматически', portable: 'portable-версия — файл заменится сам', dev: 'запуск из исходников — установка вручную' };

  function badge() {
    const b = $('#btnUpdate');
    if (!b) return;
    b.classList.toggle('has', !!avail);
    b.title = avail ? `Доступна версия ${avail.version} — нажмите, чтобы обновить` : 'Проверить обновления';
  }

  /** Тихая проверка при запуске (не чаще раза в 6 часов). */
  async function autoCheck() {
    try {
      cfg = await window.ff.updConfig();
      if (!cfg.autoCheck || !cfg.repo || Date.now() - cfg.lastCheck < 6 * 3600e3) return;
      const r = await window.ff.updCheck();
      if (r.ok && r.available && r.latest.version !== cfg.skip) {
        avail = r.latest; badge();
        toast(`Доступна новая версия ${r.latest.version}. Нажмите «Обновления» сверху, чтобы установить.`, 'ok', 9000);
      }
    } catch (e) { /* без интернета — молчим */ }
  }

  async function show() {
    cfg = await window.ff.updConfig();
    const body = el('div', { class: 'upd' });
    const modalApi = modal({ title: 'Обновления', body, wide: true, buttons: [{ text: 'Закрыть' }] });
    const draw = (result) => {
      body.innerHTML = '';
      const repoInp = el('input', { type: 'text', value: cfg.repo, placeholder: 'владелец/репозиторий, например ivan/frameforge', spellcheck: 'false' });
      const saveRepo = async () => {
        const r = await window.ff.updSetConfig({ repo: repoInp.value.trim() });
        if (!r.ok) { toast(r.error, 'err', 6000); return false; }
        cfg = r.config; toast('Репозиторий сохранён.', 'ok', 1800); return true;
      };
      body.append(
        el('div', { class: 'upd-top' }, el('div', {}, el('div', { class: 'upd-ver' }, 'Версия ', el('b', {}, cfg.version)), el('div', { class: 'hint' }, MODE[cfg.mode])),
          el('button', { class: 'btn accent', disabled: busy, onclick: () => check() }, icon('refresh'), 'Проверить сейчас')),
        el('div', { class: 'frow' }, el('label', {}, 'Репозиторий GitHub'), el('div', { style: { display: 'grid', gap: '4px' } },
          el('div', { style: { display: 'flex', gap: '6px' } }, repoInp, el('button', { class: 'btn', onclick: async () => { if (await saveRepo()) check(); } }, 'Сохранить')),
          el('div', { class: 'hint' }, cfg.repoFromBuild ? 'Адрес прописан в сборке автоматически (из GitHub Actions). Можно оставить как есть.' : 'Откуда брать новые версии. Подойдёт и ссылка на репозиторий. Релизы должны быть публичными.'))),
        el('label', { class: 'upd-auto' }, el('input', { type: 'checkbox', checked: cfg.autoCheck, onchange: (e) => window.ff.updSetConfig({ autoCheck: e.target.checked }) }), 'Проверять обновления при запуске программы'));
      if (result) body.append(resultBlock(result));
    };
    const resultBlock = (r) => {
      if (!r.ok) return el('div', { class: 'upd-res err' }, r.error);
      const L = r.latest;
      if (!r.available) return el('div', { class: 'upd-res ok' }, icon('diamondFill'), `У вас последняя версия (${r.current}). Новейшая в репозитории — ${L.version}.`);
      const bar = el('div', { class: 'bar', hidden: true }, el('div'));
      const status = el('div', { class: 'info' });
      const go = el('button', { class: 'btn accent', disabled: !L.asset && r.mode !== 'dev', onclick: () => run(go, bar, status) }, icon('download'), r.mode === 'dev' ? 'Скачать файл' : 'Скачать и установить');
      return el('div', { class: 'upd-res new' },
        el('div', { class: 'upd-new' }, el('b', {}, `Доступна версия ${L.version}`), L.asset ? ` · ${L.asset.name} (${fmtSize(L.asset.size)})` : ''),
        !L.asset && el('div', { class: 'hint' }, 'В этом релизе нет файла для вашего типа программы (Setup или Portable) — откройте страницу релиза.'),
        L.notes && el('pre', { class: 'upd-notes' }, L.notes.slice(0, 2500)),
        bar, status,
        el('div', { class: 'btnrow' }, go,
          el('button', { class: 'btn', onclick: () => window.ff.updOpenPage(L.url) }, 'Страница релиза'),
          el('button', { class: 'btn', title: 'Не напоминать об этой версии при запуске', onclick: async () => { await window.ff.updSetConfig({ skip: L.version }); avail = null; badge(); toast('Хорошо, об этой версии напоминать не будем.', 'info', 2500); } }, 'Пропустить версию')));
    };
    const check = async () => {
      if (busy) return;
      busy = true; draw(null);
      body.append(el('div', { class: 'upd-res' }, 'Проверяю…'));
      const r = await window.ff.updCheck();
      busy = false;
      cfg = await window.ff.updConfig();
      avail = r.ok && r.available ? r.latest : null; badge();
      draw(r);
    };
    const run = async (btn, bar, status) => {
      if (busy) return;
      busy = true; btn.disabled = true; bar.hidden = false;
      window.ff.onUpdProgress((d) => { $('div', bar).style.width = (d.percent * 100).toFixed(1) + '%'; status.textContent = `Загрузка: ${Math.round(d.percent * 100)}% (${fmtSize(d.got)} из ${fmtSize(d.total)})`; });
      status.textContent = 'Загрузка…';
      const r = await window.ff.updDownload();
      busy = false;
      if (!r.ok) { btn.disabled = false; bar.hidden = true; status.textContent = ''; toast(r.error, 'err', 8000); return; }
      status.textContent = r.verified ? 'Файл скачан, контрольная сумма совпала.' : 'Файл скачан.';
      await install(modalApi);
    };
    draw(null);
    // сразу проверяем, если репозиторий известен
    if (cfg.repo) check(); else body.append(el('div', { class: 'upd-res' }, 'Укажите репозиторий GitHub, чтобы проверять обновления.'));
  }

  async function install(parent) {
    let choice = 'go';
    if (S.dirty) {
      choice = await new Promise((res) => modal({
        title: 'Установить обновление?', body: el('p', { style: { margin: 0 } }, 'Для установки программа закроется. В проекте есть несохранённые изменения.'),
        buttons: [{ text: 'Отмена', onClick: () => res(null) }, { text: 'Без сохранения', onClick: () => res('go') }, { text: 'Сохранить и установить', cls: 'accent', onClick: () => res('save') }],
      }));
      if (!choice) return;
      if (choice === 'save') { await cmdSave(false); if (S.dirty) return; }
      else setDirty(false); // автосохранение останется — при запуске программа предложит восстановить сессию
    }
    const r = await window.ff.updInstall();
    if (!r.ok) { toast(r.error, 'err', 8000); return; }
    if (r.manual) { toast('Файл скачан и показан в папке. Запустите его вручную — в режиме запуска из исходников автоустановка отключена.', 'info', 9000); return; }
    toast('Устанавливаю обновление, программа сейчас закроется и запустится заново…', 'ok', 12000);
    if (parent) parent.close();
  }

  function init() {
    const b = $('#btnUpdate');
    if (b) b.addEventListener('click', show);
    setTimeout(autoCheck, 5000);
  }
  return { init, show, autoCheck };
})();
