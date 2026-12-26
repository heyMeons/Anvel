'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('meonDesktop', {
  platform: process.platform,

  getServiceStatus: () => ipcRenderer.invoke('meon:service:status'),
  startService: () => ipcRenderer.invoke('meon:service:start'),
  stopService: () => ipcRenderer.invoke('meon:service:stop'),
  restartService: () => ipcRenderer.invoke('meon:service:restart'),

  getFullscreen: () => ipcRenderer.invoke('meon:window:get-fullscreen'),
  toggleFullscreen: () => ipcRenderer.invoke('meon:window:toggle-fullscreen'),
  onFullscreenChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, isFullscreen) => callback(Boolean(isFullscreen));
    ipcRenderer.on('meon:fullscreen-changed', listener);
    return () => ipcRenderer.removeListener('meon:fullscreen-changed', listener);
  },

  getDevRuntimeInfo: () => ipcRenderer.invoke('meon:dev:info'),
  setDevSourceDir: (dirPath) => ipcRenderer.invoke('meon:dev:set-source-dir', dirPath || null),
  syncWorkspaceDir: (dirPath) => ipcRenderer.invoke('meon:dev:sync-workspace', dirPath),
  reloadWindow: () => ipcRenderer.invoke('meon:window:reload'),
  onLiveReload: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('meon:live-reload', listener);
    return () => ipcRenderer.removeListener('meon:live-reload', listener);
  },
  onServerChanged: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, info) => callback(info);
    ipcRenderer.on('meon:server-source-changed', listener);
    return () => ipcRenderer.removeListener('meon:server-source-changed', listener);
  },
  onPrepareClose: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = async (_event, reqId) => {
      try {
        const result = await callback();
        ipcRenderer.send('meon:window:prepare-close-reply', reqId, result || { ok: true });
      } catch (err) {
        ipcRenderer.send('meon:window:prepare-close-reply', reqId, {
          ok: false,
          saveError: err instanceof Error ? err.message : String(err),
        });
      }
    };
    ipcRenderer.on('meon:window:prepare-close', listener);
    return () => ipcRenderer.removeListener('meon:window:prepare-close', listener);
  },

  pickDirectory: (options) => ipcRenderer.invoke('meon:dialog:pick-directory', options || {}),
  pickFile: (options) => ipcRenderer.invoke('meon:dialog:pick-file', options || {}),
  openPathInOs: (targetPath) => ipcRenderer.invoke('meon:shell:open-path', targetPath),
  saveImage: (url, suggestedName) => ipcRenderer.invoke('meon:shell:save-image', url, suggestedName),

  getUpdateState: () => ipcRenderer.invoke('meon:update:get-state'),
  checkForUpdates: (options) => ipcRenderer.invoke('meon:update:check', options || {}),
  downloadAndInstallUpdate: (options) =>
    ipcRenderer.invoke('meon:update:download-install', options || {}),
  cancelUpdateDownload: () => ipcRenderer.invoke('meon:update:cancel'),
  restartToApplyUpdate: () => ipcRenderer.invoke('meon:update:restart-now'),
  setUpdateSource: (source) => ipcRenderer.invoke('meon:update:set-source', source || null),
  openUpdateReleaseUrl: (url) => ipcRenderer.invoke('meon:update:open-release', url),
  onUpdateState: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, state) => callback(state);
    ipcRenderer.on('meon:update-state', listener);
    return () => ipcRenderer.removeListener('meon:update-state', listener);
  },
});
