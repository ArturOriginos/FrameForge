'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('ff', {
  init: () => ipcRenderer.invoke('app:init'),
  assets: () => ipcRenderer.invoke('assets:manifest'),
  pickMedia: () => ipcRenderer.invoke('dialog:import'),
  probe: (file) => ipcRenderer.invoke('media:probe', file),
  frame: (file, t) => ipcRenderer.invoke('media:frame', { file, t }),
  saveProject: (json, filePath, saveAs) => ipcRenderer.invoke('project:save', { json, filePath, saveAs }),
  openProject: () => ipcRenderer.invoke('project:open'),
  pickOutput: (opts) => ipcRenderer.invoke('dialog:saveVideo', opts),
  render: (req) => ipcRenderer.invoke('render:start', req),
  cancelRender: () => ipcRenderer.invoke('render:cancel'),
  onProgress: (cb) => ipcRenderer.on('render:progress', (_e, d) => cb(d)),
  showInFolder: (p) => ipcRenderer.invoke('shell:show', p),
  openFile: (p) => ipcRenderer.invoke('shell:open', p),
  pathForFile: (f) => webUtils.getPathForFile(f),
  setDirty: (v) => ipcRenderer.send('app:dirty', v),
  // 3D-модели и кадры для экспорта
  readFile: (p) => ipcRenderer.invoke('file:read', p),
  framesBegin: () => ipcRenderer.invoke('frames:begin'),
  framesPut: (dir, name, data) => ipcRenderer.invoke('frames:put', { dir, name, data }),
  framesDrop: (dir) => ipcRenderer.invoke('frames:drop', dir),
  // музыкальный плеер
  pickAudio: () => ipcRenderer.invoke('dialog:pickAudio'),
  audioMeta: (file) => ipcRenderer.invoke('audio:meta', file),
  audioTranscode: (file) => ipcRenderer.invoke('audio:transcode', file),
  // обновления
  updConfig: () => ipcRenderer.invoke('update:config'),
  updSetConfig: (patch) => ipcRenderer.invoke('update:setConfig', patch),
  updCheck: () => ipcRenderer.invoke('update:check'),
  updDownload: () => ipcRenderer.invoke('update:download'),
  updCancel: () => ipcRenderer.invoke('update:cancel'),
  updInstall: () => ipcRenderer.invoke('update:install'),
  updOpenPage: (url) => ipcRenderer.invoke('update:openPage', url),
  onUpdProgress: (cb) => ipcRenderer.on('update:progress', (_e, d) => cb(d)),
});
