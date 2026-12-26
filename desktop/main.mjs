import crypto from 'node:crypto';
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
  net,
  shell,
  utilityProcess,
} from 'electron';
import { normalizeManifestUrl, validateSafeHttpUrl } from './update-archive.mjs';
import { UpdateManager } from './updater.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_APP_ROOT = path.resolve(__dirname, '..');
const DEFAULT_PRELOAD_PATH = path.join(__dirname, 'preload.cjs');
const DEFAULT_VITE_URL = 'http://127.0.0.1:5173/app.html';
const MAX_STDERR_BYTES = 8 * 1024;
const MAX_SAVE_IMAGE_BYTES = 26 * 1024 * 1024;
const INITIAL_UPDATE_CHECK_DELAY_MS = 4_000;
const PERIODIC_UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

let APP_ROOT = DEFAULT_APP_ROOT;
let BUNDLED_ROOT = DEFAULT_APP_ROOT;
let PRELOAD_PATH = DEFAULT_PRELOAD_PATH;
let ICON_PNG = path.join(DEFAULT_APP_ROOT, 'assets', 'icons', 'icon.png');
let BUNDLED_HTML = path.join(DEFAULT_APP_ROOT, 'dist', 'app.html');
let BUNDLED_SERVER = path.join(DEFAULT_APP_ROOT, 'server', 'desktop-server.mjs');
let runtimeBootCtx = null;
let updateManager = null;
let initialUpdateTimer = null;
let periodicUpdateTimer = null;
let appStarted = false;

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

let mainWindow = null;
let serviceProc = null;
let startingPromise = null;
let syncedWorkspaceDir = null;
let confirmedQuit = false;
let quitCheckInProgress = false;
let closeCheckInProgress = false;
let allowWindowClose = false;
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
let lastDistHtmlMtimeMs = null;

function isEnvOverride() {
  return Boolean(process.env.MEON_DEV_URL?.trim() || process.env.MEON_DEV_DIR?.trim());
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function isDirectorySafe(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  try {
    return fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

function syncSleepMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback
    }
  }
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
        syncSleepMs(25 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  try {
    fs.rmSync(tmpPath, { force: true });
  } catch {
    // ignore cleanup error
  }
  throw lastErr;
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

function readWorkspacePointer() {
  const pointer = readJsonSafe(getPointerFilePath());
  const candidate = typeof pointer?.workspaceDir === 'string' ? pointer.workspaceDir.trim() : '';
  if (!candidate) return null;
  const resolved = path.resolve(candidate);
  return isDirectorySafe(resolved) ? resolved : null;
}

function resolveWorkspaceDir() {
  const envHome = process.env.MEON_CANVAS_HOME?.trim();
  if (envHome) return path.resolve(envHome);
  if (syncedWorkspaceDir && isDirectorySafe(syncedWorkspaceDir)) {
    return syncedWorkspaceDir;
  }
  const pointed = readWorkspacePointer();
  if (pointed) return pointed;
  return path.join(app.getPath('documents'), 'MeonCanvas');
}

function getWorkspaceConfigPath() {
  return path.join(resolveWorkspaceDir(), 'config.json');
}

function resolveUpdateSourceInput() {
  const envUrl = process.env.MEON_UPDATE_MANIFEST_URL?.trim();
  if (envUrl) return envUrl;
  const cfg = readJsonSafe(getWorkspaceConfigPath());
  const cfgUrl = typeof cfg?.updateManifestUrl === 'string' ? cfg.updateManifestUrl.trim() : '';
  if (cfgUrl) return cfgUrl;
  if (runtimeBootCtx?.defaultGithubRepo) return runtimeBootCtx.defaultGithubRepo;
  if (runtimeBootCtx?.defaultManifestUrl) return runtimeBootCtx.defaultManifestUrl;
  return '';
}

function resolveEffectiveManifestUrl() {
  return normalizeManifestUrl(resolveUpdateSourceInput());
}

function saveUpdateSourceToConfig(rawValue) {
  const cfgPath = getWorkspaceConfigPath();
  const existing = readJsonSafe(cfgPath) || { version: 1, workspaceDir: resolveWorkspaceDir() };
  const cleaned = typeof rawValue === 'string' && rawValue.trim() ? rawValue.trim() : null;
  atomicWriteJson(cfgPath, {
    ...existing,
    updateManifestUrl: cleaned,
  });
}

function clearUpdateTimers() {
  if (initialUpdateTimer) {
    clearTimeout(initialUpdateTimer);
    initialUpdateTimer = null;
  }
  if (periodicUpdateTimer) {
    clearInterval(periodicUpdateTimer);
    periodicUpdateTimer = null;
  }
}

function ensureUpdateManager() {
  if (updateManager) return updateManager;
  const updatesDir = runtimeBootCtx?.updatesDir || path.join(app.getPath('userData'), 'updates');
  const currentVersion = runtimeBootCtx?.activeVersion || app.getVersion() || '1.0.0';
  const bundledVersion = runtimeBootCtx?.bundledVersion || app.getVersion() || '1.0.0';
  const shellVersion = runtimeBootCtx?.shellVersion || '1.0.0';

  const electronFetch = (url, init) => {
    if (net && typeof net.fetch === 'function') {
      return net.fetch(url, init);
    }
    return globalThis.fetch(url, init);
  };

  updateManager = new UpdateManager({
    updatesDir,
    currentVersion,
    bundledVersion,
    shellVersion,
    isHotUpdated: Boolean(runtimeBootCtx?.isHotUpdated),
    rolledBackFrom: runtimeBootCtx?.rolledBackFrom || null,
    getSourceInput: resolveUpdateSourceInput,
    getManifestUrl: resolveEffectiveManifestUrl,
    saveSourceConfig: saveUpdateSourceToConfig,
    fetchImpl: electronFetch,
  });

  updateManager.on('state-changed', (state) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('meon:update-state', state);
    }
  });
  return updateManager;
}

function scheduleBackgroundUpdateChecks() {
  clearUpdateTimers();
  if (process.env.MEON_DISABLE_AUTO_UPDATE === '1') return;
  const mgr = ensureUpdateManager();
  initialUpdateTimer = setTimeout(() => {
    initialUpdateTimer = null;
    void mgr.checkForUpdates({ manual: false });
  }, INITIAL_UPDATE_CHECK_DELAY_MS);
  initialUpdateTimer.unref?.();

  periodicUpdateTimer = setInterval(() => {
    void mgr.checkForUpdates({ manual: false });
  }, PERIODIC_UPDATE_CHECK_MS);
  periodicUpdateTimer.unref?.();
}

function isValidDevSourceDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const resolved = path.resolve(dirPath.trim());
  if (!isDirectorySafe(resolved)) return false;
  const serverEntry = path.join(resolved, 'server', 'desktop-server.mjs');
  try {
    return fs.existsSync(serverEntry) && fs.statSync(serverEntry).isFile();
  } catch {
    return false;
  }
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

function getDevRuntimeInfoPayload() {
  return {
    ...activeDevState,
    appRoot: APP_ROOT,
    isPackaged: app.isPackaged,
    serverSource: serviceState.serverSource,
    envOverride: isEnvOverride(),
  };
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

function getMtimeMsSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.statSync(filePath).mtimeMs : null;
  } catch {
    return null;
  }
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
  if (!devDir || !isDirectorySafe(devDir)) return;

  const distHtml = path.join(devDir, 'dist', 'app.html');
  lastDistHtmlMtimeMs = getMtimeMsSafe(distHtml);

  // Watch devDir (parent of dist/) so `emptyOutDir: true` recreating dist/ does not orphan the watcher
  if (activeDevState.frontendMode === 'local-dist') {
    try {
      htmlWatcher = fs.watch(devDir, { recursive: false }, (_event, filename) => {
        const name = filename ? String(filename) : '';
        if (name && name !== 'dist' && name !== 'app.html') return;
        if (htmlReloadTimer) clearTimeout(htmlReloadTimer);
        htmlReloadTimer = setTimeout(() => {
          const nextMtime = getMtimeMsSafe(distHtml);
          if (nextMtime === null || nextMtime === lastDistHtmlMtimeMs) return;
          lastDistHtmlMtimeMs = nextMtime;
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('meon:live-reload', {
              source: 'local-dist',
              path: distHtml,
            });
            mainWindow.webContents.reloadIgnoringCache();
          }
        }, 320);
      });
      htmlWatcher.on('error', () => {
        try {
          htmlWatcher?.close();
        } catch {
          // ignore
        }
        htmlWatcher = null;
      });
    } catch {
      // ignore watch failure on restricted filesystems
    }
  }

  const serverDir = path.join(devDir, 'server');
  if (isDirectorySafe(serverDir)) {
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
      serverWatcher.on('error', () => {
        try {
          serverWatcher?.close();
        } catch {
          // ignore
        }
        serverWatcher = null;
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
    startingPromise = null;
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
  if (startingPromise) {
    return startingPromise;
  }

  const devDir = resolveEffectiveDevDir();
  const useLocalServer = Boolean(devDir && isValidDevSourceDir(devDir));
  const serverEntry = useLocalServer
    ? path.join(devDir, 'server', 'desktop-server.mjs')
    : BUNDLED_SERVER;
  const htmlForServer =
    useLocalServer && fs.existsSync(path.join(devDir, 'dist', 'app.html'))
      ? path.join(devDir, 'dist', 'app.html')
      : BUNDLED_HTML;
  const workspaceDir = resolveWorkspaceDir();
  const activeVersion = runtimeBootCtx?.activeVersion || app.getVersion() || '1.0.0';
  const isExternalHotBundle = Boolean(runtimeBootCtx?.isHotUpdated && isDirectorySafe(APP_ROOT));
  // Never pass app.asar (a file) as cwd to utilityProcess.fork
  const serviceCwd = useLocalServer
    ? devDir
    : isExternalHotBundle
      ? APP_ROOT
      : app.isPackaged
        ? process.resourcesPath
        : APP_ROOT;

  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  childEnv.MEON_CANVAS_HTML = htmlForServer;

  const promise = new Promise((resolve, reject) => {
    let proc;
    try {
      proc = utilityProcess.fork(
        serverEntry,
        [
          '--port=0',
          `--workspace=${workspaceDir}`,
          `--html=${htmlForServer}`,
          `--version=${activeVersion}`,
        ],
        {
          cwd: serviceCwd,
          stdio: 'pipe',
          serviceName: 'meon-canvas-local-server',
          env: childEnv,
        }
      );
    } catch (err) {
      reject(new Error(`无法启动本地服务进程（cwd=${serviceCwd}）: ${err instanceof Error ? err.message : String(err)}`));
      return;
    }

    serviceProc = proc;
    let settled = false;
    let spawned = false;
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
      const tail = stderrBuf.trim().slice(-400);
      fail(
        new Error(
          `本地服务启动超时（spawned=${spawned}, pid=${proc.pid ?? 'none'}, cwd=${serviceCwd}）${tail ? `: ${tail}` : ''}`
        )
      );
    }, 12_000);

    proc.on('spawn', () => {
      spawned = true;
    });

    proc.on('error', (err) => {
      const tail = stderrBuf.trim().slice(-300);
      fail(
        new Error(
          `本地服务进程错误（cwd=${serviceCwd}）: ${err instanceof Error ? err.message : String(err)}${tail ? ` | ${tail}` : ''}`
        )
      );
    });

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
      if (stderrBuf.length > MAX_STDERR_BYTES) {
        stderrBuf = stderrBuf.slice(-MAX_STDERR_BYTES);
      }
    });

    proc.once('exit', (code) => {
      if (serviceProc === proc) {
        serviceProc = null;
        serviceState = { ...serviceState, running: false, httpOrigin: null, token: null, port: null };
      }
      if (!settled) {
        const tail = stderrBuf.trim().slice(-400);
        fail(new Error(`本地服务异常退出 (code=${code}, cwd=${serviceCwd})${tail ? `: ${tail}` : ''}`));
      }
    });
  });

  startingPromise = promise.finally(() => {
    if (startingPromise === promise) {
      startingPromise = null;
    }
  });
  return startingPromise;
}

function isAllowedNavigation(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (activeDevState.frontendMode === 'vite') {
      const target = new URL(activeDevState.frontendTarget);
      if (parsed.origin !== target.origin) return false;
      return (
        parsed.pathname === target.pathname ||
        parsed.pathname === '/' ||
        parsed.pathname === '/app.html'
      );
    }
    if (parsed.protocol !== 'file:') return false;
    const navPath = path.resolve(fileURLToPath(parsed));
    const entryPath = path.resolve(activeDevState.frontendTarget);
    if (process.platform === 'win32') {
      return navPath.toLowerCase() === entryPath.toLowerCase();
    }
    return navPath === entryPath;
  } catch {
    return false;
  }
}

function sanitizeDownloadName(name, fallback = 'meon-image.png') {
  const base = path.basename(String(name || '')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim();
  if (!base || base === '.' || base === '..') return fallback;
  return base.slice(0, 120);
}

function downloadLocalAssetToFile(assetUrl, destPath, token) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(assetUrl);
    const req = http.get(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port,
        path: `${parsed.pathname}${parsed.search}`,
        headers: token ? { 'X-Canvas-Token': token } : undefined,
      },
      (res) => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          res.resume();
          reject(new Error(`读取图片失败 (HTTP ${res.statusCode || '?'})`));
          return;
        }
        const chunks = [];
        let total = 0;
        res.on('data', (chunk) => {
          total += chunk.length;
          if (total > MAX_SAVE_IMAGE_BYTES) {
            req.destroy();
            reject(new Error('图片体积超过保存上限（26MB）'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const contentType = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
            const ext = path.extname(destPath);
            let finalPath = destPath;
            if (!ext && MIME_TO_EXT[contentType]) {
              finalPath = `${destPath}.${MIME_TO_EXT[contentType]}`;
            }
            fs.writeFileSync(finalPath, Buffer.concat(chunks));
            resolve(finalPath);
          } catch (err) {
            reject(err);
          }
        });
        res.on('error', reject);
      }
    );
    req.on('error', reject);
    req.setTimeout(15_000, () => {
      req.destroy(new Error('读取图片超时'));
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
  const cfg = readJsonSafe(getWorkspaceConfigPath());
  const bg = cfg?.theme === 'light' ? '#fafafa' : '#0a0a0a';

  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    title: 'Meon Canvas',
    backgroundColor: bg,
    show: false,
    icon: fs.existsSync(ICON_PNG) ? ICON_PNG : undefined,
    autoHideMenuBar: !isMac,
    titleBarStyle: isMac ? 'hiddenInset' : 'default',
    trafficLightPosition: isMac ? { x: 14, y: 12 } : undefined,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => {
    win.show();
    // Fallback healthy mark in case did-finish-load already fired or is delayed
    const t = setTimeout(() => runtimeBootCtx?.markBootHealthy?.(), 3000);
    t.unref?.();
  });

  win.webContents.once('did-finish-load', () => {
    runtimeBootCtx?.markBootHealthy?.();
    if (updateManager && !win.isDestroyed()) {
      win.webContents.send('meon:update-state', updateManager.getState());
    }
  });

  win.on('enter-full-screen', () => {
    win.webContents.send('meon:fullscreen-changed', true);
  });
  win.on('leave-full-screen', () => {
    win.webContents.send('meon:fullscreen-changed', false);
  });

  // Only allow fullscreen toggle (F11 / Ctrl+Cmd+F) and dev reload (Cmd+R / F5 when live dev)
  win.webContents.on('before-input-event', (event, input) => {
    if (input.isComposing) return;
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

  // Never open local loopback or token-bearing URLs in the external browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const parsed = new URL(url);
      const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
      const isLoopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname.toLowerCase());
      const hasToken = parsed.searchParams.has('token');
      if (isHttp && !isLoopback && !hasToken) {
        void shell.openExternal(url);
      }
    } catch {
      // ignore invalid URLs
    }
    return { action: 'deny' };
  });

  // Restrict navigation strictly to the current frontend entry URL / file path
  win.webContents.on('will-navigate', (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });

  win.on('close', (event) => {
    if (confirmedQuit || allowWindowClose) return;
    event.preventDefault();
    if (process.platform !== 'darwin') {
      void handleQuitRequest();
      return;
    }
    void handleMacWindowClose(win);
  });

  win.on('closed', () => {
    allowWindowClose = false;
    clearWatchers();
    if (mainWindow === win) mainWindow = null;
  });

  mainWindow = win;
  void loadFrontendIntoWindow(win);
  return win;
}

function queryBackendActivity(timeoutMs = 1500) {
  if (!serviceState.running || !serviceState.httpOrigin || !serviceState.token) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    const done = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    try {
      const target = new URL('/api/activity', serviceState.httpOrigin);
      const req = http.get(
        {
          hostname: target.hostname,
          port: target.port,
          path: target.pathname,
          headers: { 'X-Canvas-Token': serviceState.token },
        },
        (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            if (res.statusCode !== 200) {
              done(null);
              return;
            }
            try {
              done(JSON.parse(Buffer.concat(chunks).toString('utf8')));
            } catch {
              done(null);
            }
          });
        }
      );
      req.setTimeout(timeoutMs, () => {
        req.destroy();
        done(null);
      });
      req.on('error', () => done(null));
    } catch {
      done(null);
    }
  });
}

function requestRendererPrepareClose(win, timeoutMs = 3000) {
  if (!win || win.isDestroyed() || !win.webContents || win.webContents.isDestroyed()) {
    return Promise.resolve(null);
  }
  const reqId = crypto.randomUUID();
  return new Promise((resolve) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ipcMain.removeListener('meon:window:prepare-close-reply', onReply);
      resolve(null);
    }, timeoutMs);

    const onReply = (_event, replyId, payload) => {
      if (replyId !== reqId) return;
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      ipcMain.removeListener('meon:window:prepare-close-reply', onReply);
      resolve(payload || null);
    };

    ipcMain.on('meon:window:prepare-close-reply', onReply);
    try {
      win.webContents.send('meon:window:prepare-close', reqId);
    } catch {
      clearTimeout(timer);
      ipcMain.removeListener('meon:window:prepare-close-reply', onReply);
      resolve(null);
    }
  });
}

async function inspectShutdownWork(win) {
  // Always flush pending edits in renderer FIRST while the local HTTP server is still alive
  const [rendererReport, backendActivity] = await Promise.all([
    requestRendererPrepareClose(win),
    queryBackendActivity(),
  ]);

  const runningJobs = Math.max(
    Number(rendererReport?.activeJobs || 0),
    Number(backendActivity?.runningJobs || 0)
  );
  const runningAnalyses = Math.max(
    Number(rendererReport?.activeAnalyses || 0),
    Number(backendActivity?.runningAnalyses || 0)
  );
  const chatStreaming = Boolean(rendererReport?.chatStreaming || backendActivity?.chatStreaming);
  const totalActive = runningJobs + runningAnalyses + (chatStreaming ? 1 : 0);
  const saveError =
    typeof rendererReport?.saveError === 'string' && rendererReport.saveError.trim()
      ? rendererReport.saveError.trim()
      : null;

  const lines = [];
  if (runningJobs > 0) lines.push(`• ${runningJobs} 个生图任务正在执行`);
  if (runningAnalyses > 0) lines.push(`• ${runningAnalyses} 个画面分析正在进行`);
  if (chatStreaming) lines.push('• 1 轮 Agent 对话正在生成回复');
  if (saveError) lines.push(`• 画板自动保存失败：${saveError}`);

  return {
    runningJobs,
    runningAnalyses,
    chatStreaming,
    totalActive,
    saveError,
    lines,
  };
}

async function confirmStopActiveService(win) {
  const status = await inspectShutdownWork(win);
  if (status.totalActive === 0 && !status.saveError) return true;
  const detailParts = [
    ...status.lines,
    '',
    '停止本地服务会立即中断上述未完成的任务，尚未产出的图片、分析结果或未完成的回复会丢失；此前已完成保存的画板节点与图片均已落盘，不会丢失。',
  ];
  const res = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
    type: 'warning',
    title: '确认停止本地服务',
    message: '当前仍有任务正在运行，确定要停止本地服务吗？',
    detail: detailParts.join('\n'),
    buttons: ['取消', '停止并中断任务'],
    defaultId: 0,
    cancelId: 0,
  });
  return res.response === 1;
}

async function handleMacWindowClose(win) {
  if (closeCheckInProgress) return;
  closeCheckInProgress = true;
  try {
    const status = await inspectShutdownWork(win);
    if (status.saveError) {
      const res = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
        type: 'warning',
        title: '画板尚未保存',
        message: '最近一次画板修改自动保存失败，确定关闭窗口吗？',
        detail: `${status.lines.join('\n')}\n\n直接关闭窗口可能导致最后一段编辑未写入 canvas.json 而丢失。`,
        buttons: ['留在此页面', '仍然关闭'],
        defaultId: 0,
        cancelId: 0,
      });
      if (res.response !== 1) return;
    } else if (status.totalActive > 0) {
      const res = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
        type: 'info',
        title: '当前有任务正在运行',
        message: '关闭窗口后，后台本地服务将继续执行当前任务',
        detail: `${status.lines.join('\n')}\n\n• 已修改的画板节点已自动保存到本地文件夹。\n• 点击程序坞 Meon Canvas 图标可随时回到窗口查看产出结果。\n• 若选择完全退出软件（⌘Q），未完成的任务将被中断。`,
        buttons: ['保持窗口打开', '关闭窗口（后台继续运行）'],
        defaultId: 0,
        cancelId: 0,
      });
      if (res.response !== 1) return;
    }

    if (win && !win.isDestroyed()) {
      allowWindowClose = true;
      win.close();
    }
  } finally {
    closeCheckInProgress = false;
  }
}

async function handleQuitRequest() {
  if (confirmedQuit || quitCheckInProgress) return;
  quitCheckInProgress = true;
  try {
    const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
    const status = await inspectShutdownWork(win);

    if (status.saveError || status.totalActive > 0) {
      const consequences = [];
      if (status.saveError) {
        consequences.push('• 最后一次未成功落盘的画板编辑将丢失。');
      }
      if (status.totalActive > 0) {
        consequences.push('• 正在进行的生图、画面分析或 Agent 对话会被立即中断，尚未产出的图片和未完成的回复将丢失。');
      }
      consequences.push('• 此前已完成保存的画板、提示词与已生成图片均已自动落盘到本地文件夹，不会受影响。');

      const res = await dialog.showMessageBox(win || undefined, {
        type: 'warning',
        title: '确认退出 Meon Canvas',
        message:
          status.totalActive > 0
            ? '当前仍有任务正在执行，退出软件将中断任务'
            : '当前画板存在未保存的修改，确定退出吗？',
        detail: `${status.lines.join('\n')}\n\n关闭软件后：\n${consequences.join('\n')}`,
        buttons: ['取消退出', '仍要退出'],
        defaultId: 0,
        cancelId: 0,
      });
      if (res.response !== 1) return;
    }

    confirmedQuit = true;
    clearWatchers();
    clearUpdateTimers();
    await stopLocalService();
    app.quit();
  } finally {
    quitCheckInProgress = false;
  }
}

async function performSafeUpdateRestart({ autoIfIdle = false } = {}) {
  const win = mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
  const status = await inspectShutdownWork(win);

  if (autoIfIdle) {
    if (status.totalActive > 0 || status.saveError) {
      return {
        restarted: false,
        deferred: true,
        reason: status.lines.join('；'),
      };
    }
  } else if (status.totalActive > 0 || status.saveError) {
    const detailParts = [
      ...status.lines,
      '',
      '立即重启更新会中断上述未完成的任务；此前已保存的画板和图片均已落盘，不会丢失。',
    ];
    const res = await dialog.showMessageBox(win || undefined, {
      type: 'warning',
      title: '确认重启以应用更新',
      message: '当前仍有任务正在运行，确定立即重启应用更新吗？',
      detail: detailParts.join('\n'),
      buttons: ['稍后重启', '立即重启更新'],
      defaultId: 0,
      cancelId: 0,
    });
    if (res.response !== 1) {
      return { restarted: false, canceled: true };
    }
  }

  confirmedQuit = true;
  clearWatchers();
  clearUpdateTimers();
  await stopLocalService();
  // Release single-instance lock BEFORE relaunch so Windows/macOS child grabs it immediately
  app.releaseSingleInstanceLock();
  app.relaunch();
  app.exit(0);
  return { restarted: true };
}

function registerIpcHandlers() {
  ipcMain.handle('meon:service:status', () => ({ ...serviceState }));
  ipcMain.handle('meon:service:start', () => startLocalService());
  ipcMain.handle('meon:service:stop', async () => {
    const ok = await confirmStopActiveService(mainWindow);
    if (!ok) return { ...serviceState, canceled: true };
    return stopLocalService();
  });
  ipcMain.handle('meon:service:restart', async () => {
    const ok = await confirmStopActiveService(mainWindow);
    if (!ok) return { ...serviceState, canceled: true };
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
    return getDevRuntimeInfoPayload();
  });

  ipcMain.handle('meon:dev:info', () => getDevRuntimeInfoPayload());

  ipcMain.handle('meon:dev:set-source-dir', async (_event, dirPath) => {
    const cleaned = typeof dirPath === 'string' && dirPath.trim() ? path.resolve(dirPath.trim()) : null;
    if (cleaned && !isValidDevSourceDir(cleaned)) {
      throw new Error('所选目录缺少 server/desktop-server.mjs，请选择有效的 Meon Canvas 源码根目录');
    }
    const cfgPath = getWorkspaceConfigPath();
    const existing = readJsonSafe(cfgPath) || { version: 1, workspaceDir: resolveWorkspaceDir() };
    const nextCfg = { ...existing, devSourceDir: cleaned };
    atomicWriteJson(cfgPath, nextCfg);

    const envOverride = isEnvOverride();
    if (!envOverride && mainWindow && !mainWindow.isDestroyed()) {
      await loadFrontendIntoWindow(mainWindow);
    }
    return { ...getDevRuntimeInfoPayload(), envOverride };
  });

  ipcMain.handle('meon:dev:sync-workspace', async (_event, dirPath) => {
    const raw = typeof dirPath === 'string' ? dirPath.trim() : '';
    if (!raw) {
      throw new Error('工作目录路径不能为空');
    }
    const resolved = path.resolve(raw);
    if (!isDirectorySafe(resolved)) {
      throw new Error(`工作目录不存在或不可访问: ${resolved}`);
    }
    syncedWorkspaceDir = resolved;
    if (!process.env.MEON_CANVAS_HOME?.trim()) {
      try {
        atomicWriteJson(getPointerFilePath(), {
          workspaceDir: resolved,
          updatedAt: new Date().toISOString(),
        });
      } catch {
        // Keep in-memory workspace dir synced even if pointer write fails
      }
    }
    const nextDevDir = resolveEffectiveDevDir();
    activeDevState = {
      ...activeDevState,
      devSourceDir: nextDevDir,
    };
    if (mainWindow && !mainWindow.isDestroyed()) {
      setupLiveWatchers(nextDevDir);
    }
    return getDevRuntimeInfoPayload();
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

  ipcMain.handle('meon:shell:save-image', async (_event, url, suggestedName) => {
    if (!url || typeof url !== 'string') {
      return { saved: false, error: '图片地址无效' };
    }
    if (!serviceState.running || !serviceState.httpOrigin) {
      return { saved: false, error: '本地服务尚未启动' };
    }
    let parsed;
    try {
      parsed = new URL(url);
    } catch {
      return { saved: false, error: '图片地址格式错误' };
    }
    if (
      parsed.protocol !== 'http:' ||
      parsed.hostname !== '127.0.0.1' ||
      parsed.origin !== serviceState.httpOrigin
    ) {
      return { saved: false, error: '仅允许保存当前本地服务提供的图片' };
    }

    const safeName = sanitizeDownloadName(suggestedName, 'meon-image.png');
    const defaultDir = app.getPath('downloads');
    const saveRes = await dialog.showSaveDialog(mainWindow || undefined, {
      title: '保存图片',
      defaultPath: path.join(defaultDir, safeName),
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }],
    });
    if (saveRes.canceled || !saveRes.filePath) {
      return { saved: false, canceled: true };
    }

    try {
      const filePath = await downloadLocalAssetToFile(url, saveRes.filePath, serviceState.token);
      return { saved: true, filePath };
    } catch (err) {
      return { saved: false, error: err instanceof Error ? err.message : String(err) };
    }
  });

  // ---- Auto-Update IPC ----
  ipcMain.handle('meon:update:get-state', () => ensureUpdateManager().getState());

  ipcMain.handle('meon:update:check', async (_event, options = {}) => {
    const mgr = ensureUpdateManager();
    return mgr.checkForUpdates({ manual: Boolean(options?.manual) });
  });

  ipcMain.handle('meon:update:download-install', async (_event, options = {}) => {
    const mgr = ensureUpdateManager();
    const state = await mgr.downloadAndInstall();
    const shouldAutoRestart = options?.autoRestart !== false;
    if (state.status === 'ready-to-restart' && shouldAutoRestart) {
      // Brief pause so user sees "更新包已安装，正在重启…" before relaunch
      await new Promise((r) => setTimeout(r, 450));
      const restartRes = await performSafeUpdateRestart({ autoIfIdle: true });
      return { state: mgr.getState(), ...restartRes };
    }
    return { state, restarted: false, deferred: state.status === 'ready-to-restart' };
  });

  ipcMain.handle('meon:update:cancel', () => ensureUpdateManager().cancelDownload());

  ipcMain.handle('meon:update:restart-now', async () => {
    return performSafeUpdateRestart({ autoIfIdle: false });
  });

  ipcMain.handle('meon:update:set-source', async (_event, rawSource) => {
    const mgr = ensureUpdateManager();
    return mgr.setSource(rawSource);
  });

  ipcMain.handle('meon:update:open-release', async (_event, targetUrl) => {
    const mgr = ensureUpdateManager();
    const candidate = targetUrl || mgr.getState().releasePageUrl;
    const safeUrl = validateSafeHttpUrl(candidate);
    if (!safeUrl) {
      throw new Error('无效的发布页链接');
    }
    await shell.openExternal(safeUrl);
    return { opened: true, url: safeUrl };
  });
}

function readLocalPackageDefaults() {
  try {
    const pkg = readJsonSafe(path.join(DEFAULT_APP_ROOT, 'package.json')) || {};
    const updateCfg = pkg?.meonUpdate && typeof pkg.meonUpdate === 'object' ? pkg.meonUpdate : {};
    const defaultGithubRepo =
      typeof updateCfg.githubRepo === 'string' ? updateCfg.githubRepo.trim() : '';
    const defaultManifestRaw =
      (typeof updateCfg.manifestUrl === 'string' && updateCfg.manifestUrl.trim()) ||
      defaultGithubRepo;
    return {
      activeVersion: String(pkg?.version || app.getVersion() || '1.0.0').trim(),
      bundledVersion: String(pkg?.version || app.getVersion() || '1.0.0').trim(),
      shellVersion: String(updateCfg.shellVersion || '1.0.0').trim(),
      defaultGithubRepo,
      defaultManifestUrl: normalizeManifestUrl(defaultManifestRaw),
    };
  } catch {
    return {
      activeVersion: app.getVersion() || '1.0.0',
      bundledVersion: app.getVersion() || '1.0.0',
      shellVersion: '1.0.0',
      defaultGithubRepo: '',
      defaultManifestUrl: null,
    };
  }
}

export async function startDesktopApp(bootCtx = null) {
  if (appStarted) return;
  appStarted = true;

  const defaults = readLocalPackageDefaults();
  runtimeBootCtx = bootCtx || {
    lockAcquired: false,
    bundledRoot: DEFAULT_APP_ROOT,
    bundleRoot: DEFAULT_APP_ROOT,
    preloadPath: DEFAULT_PRELOAD_PATH,
    isHotUpdated: false,
    rolledBackFrom: null,
    updatesDir: path.join(app.getPath('userData'), 'updates'),
    markBootHealthy: () => {},
    ...defaults,
  };

  BUNDLED_ROOT = path.resolve(runtimeBootCtx.bundledRoot || DEFAULT_APP_ROOT);
  APP_ROOT = path.resolve(runtimeBootCtx.bundleRoot || DEFAULT_APP_ROOT);
  PRELOAD_PATH = runtimeBootCtx.preloadPath || DEFAULT_PRELOAD_PATH;
  ICON_PNG = path.join(APP_ROOT, 'assets', 'icons', 'icon.png');
  if (!fs.existsSync(ICON_PNG)) {
    ICON_PNG = path.join(BUNDLED_ROOT, 'assets', 'icons', 'icon.png');
  }
  BUNDLED_HTML = path.join(APP_ROOT, 'dist', 'app.html');
  BUNDLED_SERVER = path.join(APP_ROOT, 'server', 'desktop-server.mjs');
  serviceState.serverEntry = BUNDLED_SERVER;
  activeDevState.frontendTarget = BUNDLED_HTML;

  // Acquire single-instance lock if not already acquired by desktop/boot.mjs
  if (!runtimeBootCtx.lockAcquired) {
    const gotLock = app.requestSingleInstanceLock();
    if (!gotLock) {
      app.quit();
      return;
    }
  }

  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    } else {
      createMainWindow();
    }
  });

  app.whenReady().then(() => {
    ensureUpdateManager();
    setupMinimalMenu();
    registerIpcHandlers();
    createMainWindow();
    scheduleBackgroundUpdateChecks();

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

  app.on('before-quit', (event) => {
    if (confirmedQuit) return;
    event.preventDefault();
    void handleQuitRequest();
  });
}

// Allow direct execution (`electron desktop/main.mjs`) as well as booting via `desktop/boot.mjs`
const currentScriptPath = path.resolve(fileURLToPath(import.meta.url));
const invokedPath = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedPath === currentScriptPath) {
  void startDesktopApp();
}
