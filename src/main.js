'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ff = require('./ffmpeg');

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
      { name: 'Видео, аудио и изображения', extensions: ['mp4', 'mov', 'mkv', 'avi', 'webm', 'm4v', 'wmv', 'flv', 'mts', 'mp3', 'wav', 'aac', 'm4a', 'flac', 'ogg', 'opus', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] },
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
  try {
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
  }
});

ipcMain.handle('media:frame', (_e, { file, t }) => ff.frame(file, t));

ipcMain.handle('render:cancel', () => { if (job) job.cancel(); return true; });
ipcMain.handle('shell:show', (_e, p) => { shell.showItemInFolder(p); return true; });
ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));
