import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  ipcMain,
  shell,
  utilityProcess,
} from 'electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ROOT = path.resolve(__dirname, '..');
const PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const ICON_PNG = path.join(APP_ROOT, 'assets', 'icons', 'icon.png');
const BUNDLED_HTML = path.join(APP_ROOT, 'dist', 'app.html');
const BUNDLED_SERVER = path.join(APP_ROOT, 'server', 'desktop-server.mjs');
const DEFAULT_VITE_URL = 'http://127.0.0.1:5173/app.html';

let mainWindow = null;
let serviceProc = null;
let serviceState = {
  running: false,
  httpOrigin: null,
  token: null,
  port: null,
  workspaceDir: null,
  serverSource: 'bundled',
  serverEntry: BUNDLED_SERVER,
};
let activeDevState = {
  frontendMode: 'bundled', // 'vite' | 'local-dist' | 'bundled'
  frontendTarget: BUNDLED_HTML,
  devSourceDir: null,
  serverMode: 'bundled', // 'local-source' | 'bundled'
};
let htmlWatcher = null;
let serverWatcher = null;
let htmlReloadTimer = null;
let serverChangeTimer = null;

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function getPointerFilePath() {
  if (process.platform === 'win32') {
    const base = process.env.APPDATA || path.join(app.getPath('home'), 'AppData', 'Roaming');
    return path.join(base, 'MeonCanvas', 'workspace.json');
  }
  if (process.platform === 'darwin') {
    return path.join(app.getPath('home'), 'Library', 'Application Support', 'MeonCanvas', 'workspace.json');
  }
  const base = process.env.XDG_CONFIG_HOME || path.join(app.getPath('home'), '.config');
  return path.join(base, 'meon-canvas', 'workspace.json');
}

function resolveWorkspaceDir() {
  const envHome = process.env.MEON_CANVAS_HOME?.trim();
  if (envHome) return path.resolve(envHome);
  const pointer = readJsonSafe(getPointerFilePath());
  if (pointer?.workspaceDir && fs.existsSync(pointer.workspaceDir)) {
    return path.resolve(pointer.workspaceDir);
  }
  return path.join(app.getPath('documents'), 'MeonCanvas');
}

function getWorkspaceConfigPath() {
  return path.join(resolveWorkspaceDir(), 'config.json');
}

function isValidDevSourceDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const resolved = path.resolve(dirPath.trim());
  const serverEntry = path.join(resolved, 'server', 'desktop-server.mjs');
  return fs.existsSync(serverEntry);
}

function resolveEffectiveDevDir() {
  const envDir = process.env.MEON_DEV_DIR?.trim();
  if (envDir && isValidDevSourceDir(envDir)) {
    return path.resolve(envDir);
  }
  const cfg = readJsonSafe(getWorkspaceConfigPath());
  if (cfg?.devSourceDir && isValidDevSourceDir(cfg.devSourceDir)) {
    return path.resolve(cfg.devSourceDir);
  }
  return null;
}

function probeUrlOk(url, timeoutMs = 240) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(Boolean(res.statusCode && res.statusCode < 400));
    });
    req.on('error', () => resolve(false));
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function clearWatchers() {
  if (htmlReloadTimer) {
    clearTimeout(htmlReloadTimer);
    htmlReloadTimer = null;
  }
  if (serverChangeTimer) {
    clearTimeout(serverChangeTimer);
    serverChangeTimer = null;
  }
  if (htmlWatcher) {
    try {
      htmlWatcher.close();
    } catch {
      // ignore
    }
    htmlWatcher = null;
  }
  if (serverWatcher) {
    try {
      serverWatcher.close();
    } catch {
      // ignore
    }
    serverWatcher = null;
  }
}

function setupLiveWatchers(devDir) {
  clearWatchers();
  if (!devDir) return;

  const distDir = path.join(devDir, 'dist');
  const distHtml = path.join(distDir, 'app.html');
  if (fs.existsSync(distDir) && activeDevState.frontendMode === 'local-dist') {
    try {
      htmlWatcher = fs.watch(distDir, (_event, filename) => {
        if (filename && filename !== 'app.html') return;
        if (htmlReloadTimer) clearTimeout(htmlReloadTimer);
        htmlReloadTimer = setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed() && fs.existsSync(distHtml)) {
            mainWindow.webContents.send('meon:live-reload', {
              source: 'local-dist',
              path: distHtml,
            });
            mainWindow.webContents.reloadIgnoringCache();
          }
        }, 320);
      });
    } catch {
      // ignore watch failure on restricted filesystems
    }
  }

  const serverDir = path.join(devDir, 'server');
  if (fs.existsSync(serverDir)) {
    try {
      serverWatcher = fs.watch(serverDir, { recursive: true }, (_event, filename) => {
        if (!filename || !/\.(mjs|js|cjs)$/i.test(String(filename))) return;
        if (serverChangeTimer) clearTimeout(serverChangeTimer);
        serverChangeTimer = setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('meon:server-source-changed', {
              file: String(filename),
            });
          }
        }, 450);
      });
    } catch {
      // ignore recursive watch failure on unsupported platforms
    }
  }
}

async function resolveFrontendTarget() {
  const devDir = resolveEffectiveDevDir();
  const explicitUrl = process.env.MEON_DEV_URL?.trim();
  if (explicitUrl) {
    activeDevState = {
      frontendMode: 'vite',
      frontendTarget: explicitUrl,
      devSourceDir: devDir,
      serverMode: devDir ? 'local-source' : 'bundled',
    };
    return { type: 'url', target: explicitUrl, devDir };
  }

  if (devDir) {
    const viteAlive = await probeUrlOk(DEFAULT_VITE_URL, 260);
    if (viteAlive) {
      activeDevState = {
        frontendMode: 'vite',
        frontendTarget: DEFAULT_VITE_URL,
        devSourceDir: devDir,
        serverMode: 'local-source',
      };
      return { type: 'url', target: DEFAULT_VITE_URL, devDir };
    }
    const localHtml = path.join(devDir, 'dist', 'app.html');
    if (fs.existsSync(localHtml)) {
      activeDevState = {
        frontendMode: 'local-dist',
        frontendTarget: localHtml,
        devSourceDir: devDir,
        serverMode: 'local-source',
      };
      return { type: 'file', target: localHtml, devDir };
    }
  }

  activeDevState = {
    frontendMode: 'bundled',
    frontendTarget: BUNDLED_HTML,
    devSourceDir: devDir,
    serverMode: devDir ? 'local-source' : 'bundled',
  };
  return { type: 'file', target: BUNDLED_HTML, devDir };
}

async function loadFrontendIntoWindow(win) {
  const resolved = await resolveFrontendTarget();
  setupLiveWatchers(resolved.devDir);
  if (resolved.type === 'url') {
    await win.loadURL(resolved.target);
  } else {
    await win.loadFile(resolved.target);
  }
}

function stopLocalService() {
  return new Promise((resolve) => {
    const proc = serviceProc;
    serviceProc = null;
    serviceState = {
      running: false,
      httpOrigin: null,
      token: null,
      port: null,
      workspaceDir: null,
      serverSource: 'bundled',
      serverEntry: BUNDLED_SERVER,
    };
    if (!proc) {
      resolve(serviceState);
      return;
    }

    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(serviceState);
    };

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      finish();
    }, 1500);
    timer.unref?.();

    proc.once('exit', () => {
      clearTimeout(timer);
      finish();
    });

    try {
      proc.postMessage({ type: 'shutdown' });
    } catch {
      try {
        proc.kill();
      } catch {
        // ignore
      }
    }
  });
}

function startLocalService() {
  if (serviceState.running && serviceProc) {
    return Promise.resolve(serviceState);
  }

  const devDir = resolveEffectiveDevDir();
  const useLocalServer = Boolean(devDir && fs.existsSync(path.join(devDir, 'server', 'desktop-server.mjs')));
  const serverEntry = useLocalServer
    ? path.join(devDir, 'server', 'desktop-server.mjs')
    : BUNDLED_SERVER;
  const htmlForServer =
    useLocalServer && fs.existsSync(path.join(devDir, 'dist', 'app.html'))
      ? path.join(devDir, 'dist', 'app.html')
      : BUNDLED_HTML;
  const workspaceDir = resolveWorkspaceDir();

  return new Promise((resolve, reject) => {
    const proc = utilityProcess.fork(
      serverEntry,
      [
        '--port=0',
        `--workspace=${workspaceDir}`,
        `--html=${htmlForServer}`,
        `--version=${app.getVersion() || '1.0.0'}`,
      ],
      {
        cwd: useLocalServer ? devDir : APP_ROOT,
        stdio: 'pipe',
        serviceName: 'meon-canvas-local-server',
        env: {
          ...process.env,
          MEON_CANVAS_HTML: htmlForServer,
        },
      }
    );

    serviceProc = proc;
    let settled = false;
    let stdoutBuf = '';
    let stderrBuf = '';

    const fail = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (serviceProc === proc) serviceProc = null;
      serviceState = { ...serviceState, running: false };
      reject(err instanceof Error ? err : new Error(String(err)));
    };

    const succeed = (payload) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      serviceState = {
        running: true,
        httpOrigin: payload.httpOrigin,
        token: payload.token,
        port: payload.port,
        workspaceDir: payload.workspaceDir || workspaceDir,
        serverSource: useLocalServer ? 'local-source' : 'bundled',
        serverEntry,
      };
      activeDevState.serverMode = serviceState.serverSource;
      activeDevState.devSourceDir = devDir;
      resolve(serviceState);
    };

    const timer = setTimeout(() => {
      try {
        proc.kill();
      } catch {
        // ignore
      }
      fail(new Error(`本地服务启动超时${stderrBuf ? `: ${stderrBuf.slice(-300)}` : ''}`));
    }, 12_000);

    proc.on('message', (msg) => {
      if (msg?.type === 'ready' && msg.httpOrigin && msg.token) {
        succeed(msg);
      }
    });

    proc.stdout?.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const lines = stdoutBuf.split(/\r?\n/);
      stdoutBuf = lines.pop() ?? '';
      for (const line of lines) {
        const marker = '__MEON_SERVER_READY__:';
        if (line.startsWith(marker)) {
          try {
            const payload = JSON.parse(line.slice(marker.length));
            if (payload?.httpOrigin && payload?.token) succeed(payload);
          } catch {
            // ignore malformed line
          }
        }
      }
    });

    proc.stderr?.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    proc.once('exit', (code) => {
      if (serviceProc === proc) {
        serviceProc = null;
        serviceState = { ...serviceState, running: false, httpOrigin: null, token: null, port: null };
      }
      if (!settled) {
        fail(new Error(`本地服务异常退出 (code=${code})${stderrBuf ? `: ${stderrBuf.slice(-300)}` : ''}`));
      }
    });
  });
}

function setupMinimalMenu() {
  if (process.platform === 'darwin') {
    const template = [
      {
        label: 'Meon Canvas',
        submenu: [
          { role: 'about', label: '关于 Meon Canvas' },
          { type: 'separator' },
          { role: 'hide', label: '隐藏 Meon Canvas' },
          { role: 'hideOthers', label: '隐藏其他' },
          { role: 'unhide', label: '全部显示' },
          { type: 'separator' },
          { role: 'quit', label: '退出 Meon Canvas' },
        ],
      },
      {
        label: '编辑',
        submenu: [
          { role: 'undo', label: '撤销' },
          { role: 'redo', label: '重做' },
          { type: 'separator' },
          { role: 'cut', label: '剪切' },
          { role: 'copy', label: '复制' },
          { role: 'paste', label: '粘贴' },
          { role: 'selectAll', label: '全选' },
        ],
      },
      {
        label: '窗口',
        submenu: [
          { role: 'togglefullscreen', label: '切换全屏' },
          { role: 'minimize', label: '最小化' },
          { role: 'close', label: '关闭窗口' },
        ],
      },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
  } else {
    Menu.setApplicationMenu(null);
  }
}

function createMainWindow() {
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Meon Canvas',
    backgroundColor: '#0a0b0f',
    show: false,
    icon: fs.existsSync(ICON_PNG) ? ICON_PNG : undefined,
    autoHideMenuBar: !isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 14 } : undefined,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('enter-full-screen', () => {
    win.webContents.send('meon:fullscreen-changed', true);
  });
  win.on('leave-full-screen', () => {
    win.webContents.send('meon:fullscreen-changed', false);
  });

  // Only allow fullscreen toggle (F11 / Ctrl+Cmd+F) and dev reload (Cmd+R / F5 when live dev)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      win.setFullScreen(!win.isFullScreen());
      return;
    }
    if (
      activeDevState.frontendMode !== 'bundled' &&
      (input.key === 'F5' || ((input.meta || input.control) && input.key.toLowerCase() === 'r'))
    ) {
      event.preventDefault();
      win.webContents.reloadIgnoringCache();
      return;
    }
    if (process.env.MEON_DEV === '1' && input.key === 'F12') {
      event.preventDefault();
      win.webContents.toggleDevTools();
    }
  });

  // Prevent browser shell from navigating to external sites or spawning popup windows
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      void shell.openExternal(url);
    }
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    const allowedLocal =
      url.startsWith('file://') ||
      (activeDevState.frontendMode === 'vite' && url.startsWith('http://127.0.0.1:'));
    if (!allowedLocal) {
      event.preventDefault();
    }
  });

  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  void loadFrontendIntoWindow(win);
  return win;
}

function registerIpcHandlers() {
  ipcMain.handle('meon:service:status', () => ({ ...serviceState }));
  ipcMain.handle('meon:service:start', () => startLocalService());
  ipcMain.handle('meon:service:stop', () => stopLocalService());
  ipcMain.handle('meon:service:restart', async () => {
    await stopLocalService();
    return startLocalService();
  });

  ipcMain.handle('meon:window:get-fullscreen', () => Boolean(mainWindow?.isFullScreen()));
  ipcMain.handle('meon:window:toggle-fullscreen', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    const next = !mainWindow.isFullScreen();
    mainWindow.setFullScreen(next);
    return next;
  });
  ipcMain.handle('meon:window:reload', async () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      await loadFrontendIntoWindow(mainWindow);
    }
    return { ...activeDevState };
  });

  ipcMain.handle('meon:dev:info', () => ({
    ...activeDevState,
    appRoot: APP_ROOT,
    isPackaged: app.isPackaged,
    serverSource: serviceState.serverSource,
  }));

  ipcMain.handle('meon:dev:set-source-dir', async (_event, dirPath) => {
    const cleaned = typeof dirPath === 'string' && dirPath.trim() ? path.resolve(dirPath.trim()) : null;
    if (cleaned && !isValidDevSourceDir(cleaned)) {
      throw new Error('所选目录缺少 server/desktop-server.mjs，请选择有效的 Meon Canvas 源码根目录');
    }
    const cfgPath = getWorkspaceConfigPath();
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    const existing = readJsonSafe(cfgPath) || { version: 1, workspaceDir: resolveWorkspaceDir() };
    const nextCfg = { ...existing, devSourceDir: cleaned };
    fs.writeFileSync(cfgPath, JSON.stringify(nextCfg, null, 2), 'utf8');

    if (mainWindow && !mainWindow.isDestroyed()) {
      await loadFrontendIntoWindow(mainWindow);
    }
    return { ...activeDevState };
  });

  ipcMain.handle('meon:dialog:pick-directory', async (_event, options = {}) => {
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: options.title || '选择文件夹',
      defaultPath: options.defaultPath || resolveWorkspaceDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('meon:dialog:pick-file', async (_event, options = {}) => {
    const res = await dialog.showOpenDialog(mainWindow || undefined, {
      title: options.title || '选择可执行文件',
      defaultPath: options.defaultPath || undefined,
      properties: ['openFile'],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('meon:shell:open-path', async (_event, targetPath) => {
    if (!targetPath) return '';
    return shell.openPath(String(targetPath));
  });
}

// Single-instance lock so reopening the app wakes the running window & service
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {
      createMainWindow();
    }
  });

  app.whenReady().then(() => {
    setupMinimalMenu();
    registerIpcHandlers();
    createMainWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    // Keep the awakened local service alive on macOS until user explicitly quits
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });

  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    quitting = true;
    clearWatchers();
    if (serviceProc) {
      event.preventDefault();
      void stopLocalService().finally(() => app.quit());
    }
  });
}
