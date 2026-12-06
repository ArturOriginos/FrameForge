'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ff = require('./ffmpeg');
const upd = require('./updater');
const pkg = require('../package.json');

const DEV = process.argv.includes('--dev');
let win = null;
let dirty = false;
let job = null;

// путь к ffmpeg (если приложение вдруг упаковано в asar — берём распакованную копию)
let ffmpegPath = 'ffmpeg';
try { ffmpegPath = require('ffmpeg-static').replace('app.asar', 'app.asar.unpacked'); } catch (e) { /* используем ffmpeg из PATH */ }
ff.setBinary(process.env.FFMPEG || ffmpegPath);

function createWindow() {
  win = new BrowserWindow({
    width: 1500, height: 920, minWidth: 1120, minHeight: 700,
    backgroundColor: '#12151c', title: 'FrameForge', autoHideMenuBar: true,
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  if (!DEV) Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (DEV) win.webContents.openDevTools({ mode: 'detach' });
  win.on('close', (e) => {
    if (dirty && dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Выйти без сохранения', 'Отмена'], defaultId: 1, cancelId: 1,
      title: 'FrameForge', message: 'В проекте есть несохранённые изменения.', detail: 'Если выйти сейчас, они будут потеряны.',
    }) === 1) e.preventDefault();
  });
  // ссылки наружу — только в браузере
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

/* ----------------------------- IPC ----------------------------- */
ipcMain.on('app:dirty', (_e, v) => { dirty = !!v; });

ipcMain.handle('app:init', async () => ({ caps: await ff.capabilities(), version: app.getVersion(), platform: process.platform }));

ipcMain.handle('assets:manifest', () => {
  const dir = path.join(__dirname, '..', 'assets');
  try {
    const m = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    for (const cat of m.categories) for (const it of cat.items) if (it.file) it.path = path.join(dir, it.file);
    return m;
  } catch (e) { return { categories: [] }; }
});

ipcMain.handle('dialog:import', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Импорт файлов', properties: ['openFile', 'multiSelections'],
    filters: [
      { name: 'Видео, аудио, картинки и 3D-модели', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mts', 'mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'wma', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'glb', 'gltf', 'obj', 'stl'] },
      { name: 'Все файлы', extensions: ['*'] },
    ],
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('media:probe', async (_e, file) => {
  try {
    const info = await ff.probe(file);
    const [thumb, peaks] = await Promise.all([ff.thumb(file, info.kind, info.dur), info.kind === 'audio' ? ff.peaks(file) : null]);
    return { ok: true, media: { path: file, name: path.basename(file), ...info, thumb, peaks } };
  } catch (e) { return { ok: false, error: e.message }; }
});

ipcMain.handle('project:save', async (_e, { json, filePath, saveAs }) => {
  let target = filePath;
  if (!target || saveAs) {
    const r = await dialog.showSaveDialog(win, { title: 'Сохранить проект', defaultPath: filePath || 'Проект.ffproj', filters: [{ name: 'Проект FrameForge', extensions: ['ffproj'] }] });
    if (r.canceled) return null;
    target = r.filePath;
  }
  fs.writeFileSync(target, json, 'utf8');
  return target;
});

ipcMain.handle('project:open', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Открыть проект', properties: ['openFile'], filters: [{ name: 'Проект FrameForge', extensions: ['ffproj'] }] });
  if (r.canceled) return null;
  return { filePath: r.filePaths[0], json: fs.readFileSync(r.filePaths[0], 'utf8') };
});

ipcMain.handle('dialog:saveVideo', async (_e, { defaultName, format }) => {
  const names = { mp4: 'Видео MP4', webm: 'Видео WebM', gif: 'GIF-анимация', mp3: 'Аудио MP3' };
  const r = await dialog.showSaveDialog(win, {
    title: 'Куда сохранить результат', defaultPath: path.join(app.getPath('videos'), `${defaultName}.${format}`),
    filters: [{ name: names[format] || format, extensions: [format] }],
  });
  if (r.canceled || !r.filePath) return null;
  return r.filePath.toLowerCase().endsWith('.' + format) ? r.filePath : r.filePath + '.' + format;
});

ipcMain.handle('render:start', async (e, req) => {
  if (job) return { ok: false, error: 'Рендер уже идёт.' };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'frameforge-'));
  const seqDirs = Object.values(req.sequences || {}).map((q) => q.dir);
  try {
    for (const q of Object.values(req.sequences || {})) if (!isFramesDir(q.dir) || !/^[\w.%-]+$/.test(q.pattern)) throw new Error('Некорректные кадры 3D-модели.');
    const plan = ff.buildRender(req, tmp);
    job = ff.startRender(plan, (p) => { if (!e.sender.isDestroyed()) e.sender.send('render:progress', p); });
    const res = await job.done;
    if (!res.ok) { try { fs.unlinkSync(req.out); } catch (_) { /* файла может не быть */ } }
    return { ...res, out: req.out };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    job = null;
    fs.rm(tmp, { recursive: true, force: true }, () => {});
    for (const d of new Set(seqDirs)) if (isFramesDir(d)) fs.rm(d, { recursive: true, force: true }, () => {});
  }
});

/* ---------- файлы моделей и кадры 3D для экспорта ---------- */
const FRAMES_PREFIX = path.join(os.tmpdir(), 'frameforge-frames-');
const isFramesDir = (d) => typeof d === 'string' && path.resolve(d).startsWith(FRAMES_PREFIX) && !d.includes('..');
ipcMain.handle('file:read', (_e, p) => {
  const st = fs.statSync(p);
  if (!st.isFile() || st.size > 1.5e9) throw new Error('Файл слишком большой или недоступен: ' + path.basename(p));
  return fs.readFileSync(p);
});
ipcMain.handle('frames:begin', () => fs.mkdtempSync(FRAMES_PREFIX));
ipcMain.handle('frames:put', (_e, { dir, name, data }) => {
  if (!isFramesDir(dir) || !/^[\w.-]+$/.test(name)) throw new Error('Недопустимый путь кадра.');
  fs.writeFileSync(path.join(dir, name), Buffer.from(data));
  return true;
});
ipcMain.handle('frames:drop', (_e, dir) => { if (isFramesDir(dir)) fs.rmSync(dir, { recursive: true, force: true }); return true; });

/* ---------- музыкальный плеер ---------- */
ipcMain.handle('dialog:pickAudio', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Добавить музыку', properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Аудио', extensions: ['mp3', 'wav', 'flac', 'ogg', 'opus', 'm4a', 'aac', 'wma', 'aif', 'aiff', 'mka', 'ape'] }, { name: 'Все файлы', extensions: ['*'] }],
  });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('audio:meta', async (_e, file) => { try { return { ok: true, ...(await ff.audioMeta(file)) }; } catch (e) { return { ok: false, error: e.message }; } });
ipcMain.handle('audio:transcode', async (_e, file) => {
  try { return { ok: true, path: await ff.transcodeAudio(file, path.join(os.tmpdir(), 'frameforge-player')) }; } catch (e) { return { ok: false, error: e.message }; }
});

/* ---------- обновления через GitHub ---------- */
const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
function readSettings() { try { return JSON.parse(fs.readFileSync(settingsFile(), 'utf8')); } catch (e) { return {}; } }
function writeSettings(patch) {
  const s = { ...readSettings(), ...patch };
  try { fs.mkdirSync(path.dirname(settingsFile()), { recursive: true }); fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 1)); } catch (e) { /* не критично */ }
  return s;
}
const installMode = () => (process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : app.isPackaged && process.platform === 'win32' ? 'installer' : 'dev');
let updState = { latest: null, asset: null, file: null, cancel: false, busy: false };
function updConfig() {
  const st = readSettings(), fromPkg = upd.parseRepo(pkg.repository), user = upd.parseRepo(st.updateRepo);
  return { version: app.getVersion(), repo: user || fromPkg || '', repoFromBuild: !user && !!fromPkg, autoCheck: st.autoCheck !== false, mode: installMode(), lastCheck: st.lastCheck || 0, skip: st.skipVersion || '' };
}
ipcMain.handle('update:config', () => updConfig());
ipcMain.handle('update:setConfig', (_e, patch) => {
  const upPatch = {};
  if (patch.repo !== undefined) {
    const r = patch.repo === '' ? '' : upd.parseRepo(patch.repo);
    if (patch.repo !== '' && !r) return { ok: false, error: 'Не похоже на репозиторий. Пример: ivan/frameforge или https://github.com/ivan/frameforge' };
    upPatch.updateRepo = r;
  }
  if (patch.autoCheck !== undefined) upPatch.autoCheck = !!patch.autoCheck;
  if (patch.skip !== undefined) upPatch.skipVersion = String(patch.skip);
  writeSettings(upPatch);
  return { ok: true, config: updConfig() };
});
ipcMain.handle('update:check', async () => {
  const cfg = updConfig();
  try {
    const latest = await upd.fetchLatest(cfg.repo);
    writeSettings({ lastCheck: Date.now() });
    const asset = upd.pickAsset(latest.assets, cfg.mode === 'portable' ? 'portable' : 'installer');
    const newer = upd.compareVersions(latest.version, cfg.version) > 0;
    updState = { ...updState, latest, asset, file: null };
    return { ok: true, available: newer, current: cfg.version, latest: { version: latest.version, tag: latest.tag, name: latest.name, notes: latest.notes, url: latest.url, published: latest.published, asset: asset ? { name: asset.name, size: asset.size } : null }, mode: cfg.mode };
  } catch (e) { return { ok: false, code: e.code || 'ERR', error: e.message }; }
});
ipcMain.handle('update:download', async (e) => {
  if (updState.busy) return { ok: false, error: 'Загрузка уже идёт.' };
  if (!updState.asset) return { ok: false, error: 'В релизе нет подходящего файла для вашей версии программы (' + (installMode() === 'portable' ? 'Portable' : 'Setup') + ').' };
  updState.busy = true; updState.cancel = false;
  try {
    const dir = path.join(os.tmpdir(), 'frameforge-update');
    fs.mkdirSync(dir, { recursive: true });
    const dest = path.join(dir, updState.asset.name.replace(/[^\w.-]/g, '_'));
    const r = await upd.download(updState.asset, dest, { onProgress: (p) => { if (!e.sender.isDestroyed()) e.sender.send('update:progress', p); }, shouldCancel: () => updState.cancel });
    updState.file = r.file;
    return { ok: true, verified: r.verified };
  } catch (err) { return { ok: false, code: err.code, error: err.message }; } finally { updState.busy = false; }
});
ipcMain.handle('update:cancel', () => { updState.cancel = true; return true; });
ipcMain.handle('update:install', () => {
  const file = updState.file, mode = installMode();
  if (!file || !fs.existsSync(file)) return { ok: false, error: 'Файл обновления не найден — скачайте его заново.' };
  try {
    if (mode === 'installer') {
      // как у electron-updater: тихая установка поверх и запуск новой версии
      require('child_process').spawn(file, ['--updated', '/S', '--force-run'], { detached: true, stdio: 'ignore' }).unref();
    } else if (mode === 'portable') {
      const old = process.env.PORTABLE_EXECUTABLE_FILE, target = path.join(path.dirname(old), updState.asset.name);
      const cmd = path.join(os.tmpdir(), 'frameforge-update', 'apply-update.cmd');
      fs.writeFileSync(cmd, upd.portableScript(file, old, target), 'utf8');
      require('child_process').spawn('cmd.exe', ['/c', cmd], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else {
      shell.showItemInFolder(file);
      return { ok: true, manual: true };
    }
    dirty = false;
    setTimeout(() => app.quit(), 300);
    return { ok: true };
  } catch (err) { return { ok: false, error: 'Не удалось запустить установку: ' + err.message }; }
});
ipcMain.handle('update:openPage', (_e, url) => { if (/^https:\/\/github\.com\//.test(url)) shell.openExternal(url); return true; });

ipcMain.handle('media:frame', (_e, { file, t }) => ff.frame(file, t));

ipcMain.handle('render:cancel', () => { if (job) job.cancel(); return true; });
ipcMain.handle('shell:show', (_e, p) => { shell.showItemInFolder(p); return true; });
ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
