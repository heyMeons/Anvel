import crypto from 'node:crypto';
import EventEmitter from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import {
  compareSemver,
  deriveReleasePageUrl,
  extractTarGzToDir,
  normalizeManifestUrl,
  parseSemver,
  sha256Buffer,
  validateSafeHttpUrl,
} from './update-archive.mjs';

export const REQUIRED_BUNDLE_FILES = [
  'dist/app.html',
  'server/desktop-server.mjs',
  'server/canvas-bridge-cli.mjs',
  'desktop/main.mjs',
];

const ACTIVE_STATE_FILENAME = 'active.json';
const MAX_DOWNLOAD_BYTES = 32 * 1024 * 1024;
const PROGRESS_THROTTLE_MS = 80;

function syncSleepMs(ms) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // fallback wait
    }
  }
}

function readJsonSafe(filePath) {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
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
    // ignore
  }
  throw lastErr;
}

function safeRenameDir(srcDir, destDir) {
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(srcDir, destDir);
      return;
    } catch (err) {
      lastErr = err;
      if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') && attempt < 4) {
        syncSleepMs(35 * (attempt + 1));
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

export function validateBundleDir(dirPath) {
  if (!dirPath || typeof dirPath !== 'string') return false;
  const resolved = path.resolve(dirPath);
  try {
    if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) return false;
    for (const rel of REQUIRED_BUNDLE_FILES) {
      const full = path.join(resolved, rel);
      if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function getActiveStatePath(updatesDir) {
  return path.join(path.resolve(updatesDir), ACTIVE_STATE_FILENAME);
}

export function readActiveState(updatesDir) {
  return readJsonSafe(getActiveStatePath(updatesDir));
}

export function writeActiveState(updatesDir, state) {
  atomicWriteJson(getActiveStatePath(updatesDir), state);
}

function normalizeFailedVersions(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    const clean = String(item || '').trim().replace(/^v/i, '');
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out.slice(-20);
}

export function pruneOldBundles(updatesDir, keepDirs = []) {
  const root = path.resolve(updatesDir);
  if (!fs.existsSync(root)) return;
  const keepSet = new Set(
    keepDirs
      .filter((d) => typeof d === 'string' && d.trim())
      .map((d) => (process.platform === 'win32' ? path.resolve(d).toLowerCase() : path.resolve(d)))
  );

  let entries = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!entry.name.startsWith('v') && !entry.name.startsWith('.tmp-')) continue;
    const fullPath = path.join(root, entry.name);
    const key = process.platform === 'win32' ? fullPath.toLowerCase() : fullPath;
    if (keepSet.has(key)) continue;
    try {
      fs.rmSync(fullPath, { recursive: true, force: true });
    } catch {
      // Ignore locked directories on Windows; next boot will clean them up
    }
  }
}

function buildRollbackResult({ updatesDir, state, brokenVersion, bundledRoot, bundledVersion, shellVersion }) {
  const failed = normalizeFailedVersions([...(state?.failedVersions || []), brokenVersion]);
  const prevDir = typeof state?.previousDir === 'string' ? state.previousDir : null;
  const prevVer = typeof state?.previousVersion === 'string' ? state.previousVersion : null;

  const canUsePrevious =
    Boolean(prevDir && prevVer) &&
    prevVer !== brokenVersion &&
    !failed.includes(prevVer) &&
    compareSemver(prevVer, bundledVersion) > 0 &&
    validateBundleDir(prevDir);

  if (canUsePrevious) {
    writeActiveState(updatesDir, {
      version: prevVer,
      shellVersion,
      activeDir: prevDir,
      previousVersion: null,
      previousDir: null,
      pendingVerification: false,
      bootAttempts: 0,
      rolledBackFrom: brokenVersion,
      updatedAt: new Date().toISOString(),
      failedVersions: failed,
    });
    return {
      bundleRoot: prevDir,
      activeVersion: prevVer,
      isHotUpdated: true,
      rolledBackFrom: brokenVersion,
    };
  }

  writeActiveState(updatesDir, {
    version: bundledVersion,
    shellVersion,
    activeDir: null,
    previousVersion: null,
    previousDir: null,
    pendingVerification: false,
    bootAttempts: 0,
    rolledBackFrom: brokenVersion,
    updatedAt: new Date().toISOString(),
    failedVersions: failed,
  });
  return {
    bundleRoot: bundledRoot,
    activeVersion: bundledVersion,
    isHotUpdated: false,
    rolledBackFrom: brokenVersion,
  };
}

/**
 * Determine which bundle directory desktop/boot.mjs should load.
 * Implements two-stage boot verification + automatic rollback on crash.
 */
export function resolveActiveBundle({
  updatesDir,
  bundledRoot,
  bundledVersion,
  shellVersion = '1.0.0',
}) {
  const resolvedBundled = path.resolve(bundledRoot);
  const state = readActiveState(updatesDir);
  if (!state || !state.activeDir || !state.version) {
    return {
      bundleRoot: resolvedBundled,
      activeVersion: bundledVersion,
      isHotUpdated: false,
      rolledBackFrom: state?.rolledBackFrom || null,
    };
  }

  const failedVersions = normalizeFailedVersions(state.failedVersions);

  // If the full app shell was updated or a newer full installer was installed, bundled takes over cleanly
  if (
    state.shellVersion !== shellVersion ||
    compareSemver(state.version, bundledVersion) <= 0
  ) {
    try {
      writeActiveState(updatesDir, {
        version: bundledVersion,
        shellVersion,
        activeDir: null,
        previousVersion: null,
        previousDir: null,
        pendingVerification: false,
        bootAttempts: 0,
        updatedAt: new Date().toISOString(),
        failedVersions,
      });
      pruneOldBundles(updatesDir, []);
    } catch {
      // ignore cleanup error
    }
    return {
      bundleRoot: resolvedBundled,
      activeVersion: bundledVersion,
      isHotUpdated: false,
      rolledBackFrom: null,
    };
  }

  // Missing/corrupted directory or blacklisted version -> rollback immediately
  if (failedVersions.includes(state.version) || !validateBundleDir(state.activeDir)) {
    return buildRollbackResult({
      updatesDir,
      state,
      brokenVersion: state.version,
      bundledRoot: resolvedBundled,
      bundledVersion,
      shellVersion,
    });
  }

  // Two-stage boot verification: if previous launch with this pending version never reached markBootHealthy()
  if (state.pendingVerification) {
    const attempts = Number(state.bootAttempts || 0);
    if (attempts >= 1) {
      return buildRollbackResult({
        updatesDir,
        state,
        brokenVersion: state.version,
        bundledRoot: resolvedBundled,
        bundledVersion,
        shellVersion,
      });
    }
    // Mark attempt = 1 BEFORE executing external bundle code
    try {
      writeActiveState(updatesDir, {
        ...state,
        bootAttempts: attempts + 1,
        lastBootAttemptAt: new Date().toISOString(),
      });
    } catch {
      // If we cannot persist boot attempt state, stay safe on bundled baseline
      return {
        bundleRoot: resolvedBundled,
        activeVersion: bundledVersion,
        isHotUpdated: false,
        rolledBackFrom: null,
      };
    }
  }

  return {
    bundleRoot: path.resolve(state.activeDir),
    activeVersion: state.version,
    isHotUpdated: true,
    rolledBackFrom: state.rolledBackFrom || null,
  };
}

/**
 * Mark an external hot-updated bundle as healthy after main window finishes initial load.
 */
export function markBootHealthy(updatesDir, activeVersion) {
  const state = readActiveState(updatesDir);
  if (!state || !state.activeDir) return false;
  if (state.version !== activeVersion) return false;

  const keepDirs = [state.activeDir];
  if (state.previousDir) keepDirs.push(state.previousDir);

  if (state.pendingVerification || state.bootAttempts > 0 || state.rolledBackFrom) {
    writeActiveState(updatesDir, {
      ...state,
      pendingVerification: false,
      bootAttempts: 0,
      rolledBackFrom: null,
      verifiedAt: new Date().toISOString(),
    });
  }
  pruneOldBundles(updatesDir, keepDirs);
  return true;
}

/**
 * Called by desktop/boot.mjs catch block if importing/starting an external bundle throws.
 */
export function recordFailedBoot(
  updatesDir,
  brokenVersion,
  { bundledRoot, bundledVersion, shellVersion = '1.0.0' }
) {
  const state = readActiveState(updatesDir) || {};
  return buildRollbackResult({
    updatesDir,
    state,
    brokenVersion,
    bundledRoot: path.resolve(bundledRoot),
    bundledVersion,
    shellVersion,
  });
}

function normalizeNotes(rawNotes) {
  if (Array.isArray(rawNotes)) {
    return rawNotes
      .map((item) => String(item || '').trim())
      .filter(Boolean)
      .slice(0, 8);
  }
  if (typeof rawNotes === 'string' && rawNotes.trim()) {
    return rawNotes
      .split(/\r?\n/)
      .map((line) => line.replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean)
      .slice(0, 8);
  }
  return [];
}

function normalizeReleaseHistory(rawHistory) {
  if (!Array.isArray(rawHistory)) return [];
  const out = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const version = String(item.version || '').trim().replace(/^v/i, '');
    if (!version) continue;
    out.push({
      version,
      date: typeof item.date === 'string' ? item.date.trim() : '',
      title: typeof item.title === 'string' ? item.title.trim() : '',
      summary: typeof item.summary === 'string' ? item.summary.trim() : '',
      highlights: normalizeNotes(item.highlights),
    });
    if (out.length >= 12) break;
  }
  return out;
}

function parseManifestPayload(raw, manifestUrl) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('更新清单格式错误（非 JSON 对象）');
  }
  const versionParsed = parseSemver(raw.version);
  if (!versionParsed) {
    throw new Error(`更新清单版本号无效: ${String(raw.version || '')}`);
  }
  const minShellRaw = raw.minShellVersion || '1.0.0';
  const minShellParsed = parseSemver(minShellRaw);
  if (!minShellParsed) {
    throw new Error(`更新清单 minShellVersion 无效: ${String(minShellRaw)}`);
  }

  const bundle = raw.bundle && typeof raw.bundle === 'object' ? raw.bundle : null;
  const bundleUrl = bundle?.url ? validateSafeHttpUrl(bundle.url) : null;
  const bundleSha256 =
    typeof bundle?.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(bundle.sha256.trim())
      ? bundle.sha256.trim().toLowerCase()
      : null;
  const bundleSize =
    typeof bundle?.size === 'number' && Number.isFinite(bundle.size) && bundle.size > 0
      ? Math.floor(bundle.size)
      : null;

  const releasePageUrl =
    validateSafeHttpUrl(raw.releasePageUrl) || deriveReleasePageUrl(manifestUrl);

  return {
    version: versionParsed.raw,
    minShellVersion: minShellParsed.raw,
    publishedAt: typeof raw.publishedAt === 'string' ? raw.publishedAt : null,
    notes: normalizeNotes(raw.notes),
    releaseHistory: normalizeReleaseHistory(raw.releaseHistory),
    releasePageUrl,
    bundle: bundleUrl && bundleSha256
      ? {
          filename: typeof bundle.filename === 'string' ? bundle.filename : `meon-canvas-bundle-${versionParsed.raw}.tar.gz`,
          url: bundleUrl,
          sha256: bundleSha256,
          size: bundleSize,
        }
      : null,
  };
}

function formatFetchError(err, fallback = '网络请求失败') {
  if (!err) return fallback;
  if (err.name === 'AbortError') return '操作已取消或请求超时';
  const msg = err instanceof Error ? err.message : String(err);
  if (/ENOTFOUND|EAI_AGAIN/i.test(msg)) return '无法解析更新服务器域名，请检查网络或代理设置';
  if (/ECONNREFUSED|ECONNRESET|ETIMEDOUT|ERR_CONNECTION|ERR_TIMED_OUT/i.test(msg)) {
    return '连接 GitHub 超时或被拒绝，请检查网络或开启系统代理后重试';
  }
  return msg || fallback;
}

export class UpdateManager extends EventEmitter {
  constructor({
    updatesDir,
    currentVersion,
    bundledVersion,
    shellVersion = '1.0.0',
    isHotUpdated = false,
    rolledBackFrom = null,
    getSourceInput = () => '',
    getManifestUrl = () => null,
    saveSourceConfig = () => {},
    fetchImpl = (...args) => globalThis.fetch(...args),
    checkTimeoutMs = 15_000,
    downloadTimeoutMs = 120_000,
    maxBundleBytes = MAX_DOWNLOAD_BYTES,
  }) {
    super();
    this.updatesDir = path.resolve(updatesDir);
    this.currentVersion = parseSemver(currentVersion)?.raw || String(currentVersion || '1.0.0');
    this.bundledVersion = parseSemver(bundledVersion)?.raw || String(bundledVersion || '1.0.0');
    this.shellVersion = parseSemver(shellVersion)?.raw || '1.0.0';
    this.isHotUpdated = Boolean(isHotUpdated);
    this.getSourceInput = getSourceInput;
    this.getManifestUrl = getManifestUrl;
    this.saveSourceConfig = saveSourceConfig;
    this.fetchImpl = fetchImpl;
    this.checkTimeoutMs = checkTimeoutMs;
    this.downloadTimeoutMs = downloadTimeoutMs;
    this.maxBundleBytes = maxBundleBytes;

    this.latestManifest = null;
    this.activeAbort = null;
    this.checkingPromise = null;
    this.downloadPromise = null;

    const initialManifestUrl = this._resolveManifestUrl();
    this.state = {
      status: 'idle',
      currentVersion: this.currentVersion,
      bundledVersion: this.bundledVersion,
      shellVersion: this.shellVersion,
      isHotUpdated: this.isHotUpdated,
      configured: Boolean(initialManifestUrl),
      sourceInput: this._resolveSourceInput(),
      manifestUrl: initialManifestUrl,
      latestVersion: null,
      publishedAt: null,
      notes: [],
      releaseHistory: [],
      releasePageUrl: deriveReleasePageUrl(initialManifestUrl),
      bundleSize: null,
      downloadedBytes: 0,
      totalBytes: 0,
      percent: 0,
      error: null,
      errorOrigin: null,
      lastCheckedAt: null,
      stagedVersion: null,
      rolledBackFrom: rolledBackFrom || null,
    };
  }

  _resolveSourceInput() {
    try {
      return String(this.getSourceInput() || '').trim();
    } catch {
      return '';
    }
  }

  _resolveManifestUrl() {
    try {
      const url = this.getManifestUrl();
      return url ? normalizeManifestUrl(url) : null;
    } catch {
      return null;
    }
  }

  _setState(patch) {
    this.state = {
      ...this.state,
      ...patch,
    };
    this.emit('state-changed', this.getState());
    return this.getState();
  }

  getState() {
    const manifestUrl = this._resolveManifestUrl();
    const sourceInput = this._resolveSourceInput();
    return {
      ...this.state,
      configured: Boolean(manifestUrl),
      sourceInput,
      manifestUrl,
      notes: [...this.state.notes],
      releaseHistory: Array.isArray(this.state.releaseHistory)
        ? this.state.releaseHistory.map((item) => ({
            ...item,
            highlights: [...(item.highlights || [])],
          }))
        : [],
    };
  }

  setSource(rawInput) {
    const trimmed = String(rawInput || '').trim();
    if (trimmed) {
      const normalized = normalizeManifestUrl(trimmed);
      if (!normalized) {
        throw new Error('更新源格式无效，请输入 GitHub 仓库（如 owner/repo）或 HTTPS latest.json 链接');
      }
      this.saveSourceConfig(trimmed);
      this.latestManifest = null;
      return this._setState({
        status: this.state.stagedVersion ? 'ready-to-restart' : 'idle',
        configured: true,
        sourceInput: trimmed,
        manifestUrl: normalized,
        releasePageUrl: deriveReleasePageUrl(normalized),
        error: null,
        errorOrigin: null,
      });
    }
    this.saveSourceConfig(null);
    this.latestManifest = null;
    const nextManifestUrl = this._resolveManifestUrl();
    return this._setState({
      status: this.state.stagedVersion ? 'ready-to-restart' : 'idle',
      configured: Boolean(nextManifestUrl),
      sourceInput: this._resolveSourceInput(),
      manifestUrl: nextManifestUrl,
      releasePageUrl: deriveReleasePageUrl(nextManifestUrl),
      error: null,
      errorOrigin: null,
    });
  }

  async checkForUpdates({ manual = false } = {}) {
    if (
      this.state.status === 'downloading' ||
      this.state.status === 'installing'
    ) {
      return this.getState();
    }
    if (this.checkingPromise) {
      return this.checkingPromise;
    }

    const manifestUrl = this._resolveManifestUrl();
    const sourceInput = this._resolveSourceInput();
    if (!manifestUrl) {
      return this._setState({
        status: manual ? 'error' : 'idle',
        configured: false,
        sourceInput,
        manifestUrl: null,
        error: manual ? '尚未配置 GitHub 更新源，请先在设置中填写仓库（owner/repo）或清单地址' : null,
        errorOrigin: manual ? 'manual' : null,
      });
    }

    const run = (async () => {
      const prevStatus = this.state.status;
      this._setState({
        status: 'checking',
        configured: true,
        sourceInput,
        manifestUrl,
        error: null,
        errorOrigin: null,
      });

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.checkTimeoutMs);
      timer.unref?.();

      try {
        const res = await this.fetchImpl(manifestUrl, {
          method: 'GET',
          redirect: 'follow',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': `MeonCanvas-Updater/${this.currentVersion}`,
          },
        });
        clearTimeout(timer);

        if (!res.ok) {
          if (res.status === 404) {
            throw new Error('远端仓库尚未发布更新清单（latest.json 不存在）');
          }
          throw new Error(`检查更新失败（HTTP ${res.status}）`);
        }

        const rawJson = await res.json();
        const manifest = parseManifestPayload(rawJson, manifestUrl);
        this.latestManifest = manifest;
        const checkedAt = new Date().toISOString();

        // Already downloaded and staged this exact version
        if (this.state.stagedVersion && compareSemver(this.state.stagedVersion, manifest.version) >= 0) {
          return this._setState({
            status: 'ready-to-restart',
            latestVersion: manifest.version,
            publishedAt: manifest.publishedAt,
            notes: manifest.notes,
            releaseHistory: manifest.releaseHistory,
            releasePageUrl: manifest.releasePageUrl,
            bundleSize: manifest.bundle?.size || null,
            lastCheckedAt: checkedAt,
            error: null,
            errorOrigin: null,
          });
        }

        if (compareSemver(manifest.version, this.currentVersion) <= 0) {
          return this._setState({
            status: 'up-to-date',
            latestVersion: manifest.version,
            publishedAt: manifest.publishedAt,
            notes: manifest.notes,
            releaseHistory: manifest.releaseHistory,
            releasePageUrl: manifest.releasePageUrl,
            bundleSize: manifest.bundle?.size || null,
            lastCheckedAt: checkedAt,
            error: null,
            errorOrigin: null,
          });
        }

        // Silent check skips versions that previously crashed on boot
        const activeState = readActiveState(this.updatesDir);
        const failedVersions = normalizeFailedVersions(activeState?.failedVersions);
        if (!manual && failedVersions.includes(manifest.version)) {
          return this._setState({
            status: 'idle',
            latestVersion: manifest.version,
            publishedAt: manifest.publishedAt,
            notes: manifest.notes,
            releaseHistory: manifest.releaseHistory,
            releasePageUrl: manifest.releasePageUrl,
            bundleSize: manifest.bundle?.size || null,
            lastCheckedAt: checkedAt,
            error: null,
            errorOrigin: null,
          });
        }

        // Shell compatibility check (e.g. Electron or preload changed)
        if (compareSemver(manifest.minShellVersion, this.shellVersion) > 0 || !manifest.bundle) {
          return this._setState({
            status: 'shell-upgrade-required',
            latestVersion: manifest.version,
            publishedAt: manifest.publishedAt,
            notes: manifest.notes,
            releaseHistory: manifest.releaseHistory,
            releasePageUrl: manifest.releasePageUrl,
            bundleSize: manifest.bundle?.size || null,
            lastCheckedAt: checkedAt,
            error: null,
            errorOrigin: null,
          });
        }

        return this._setState({
          status: 'available',
          latestVersion: manifest.version,
          publishedAt: manifest.publishedAt,
          notes: manifest.notes,
          releaseHistory: manifest.releaseHistory,
          releasePageUrl: manifest.releasePageUrl,
          bundleSize: manifest.bundle.size,
          downloadedBytes: 0,
          totalBytes: manifest.bundle.size || 0,
          percent: 0,
          lastCheckedAt: checkedAt,
          error: null,
          errorOrigin: null,
        });
      } catch (err) {
        clearTimeout(timer);
        const message = formatFetchError(err, '检查更新失败');
        if (!manual) {
          // Silent background checks should never disrupt the user with an error toast
          return this._setState({
            status: prevStatus === 'available' || prevStatus === 'ready-to-restart' ? prevStatus : 'idle',
            error: message,
            errorOrigin: 'silent',
            lastCheckedAt: new Date().toISOString(),
          });
        }
        return this._setState({
          status: 'error',
          error: message,
          errorOrigin: 'manual',
          lastCheckedAt: new Date().toISOString(),
        });
      }
    })();

    const tracked = run.finally(() => {
      if (this.checkingPromise === tracked) {
        this.checkingPromise = null;
      }
    });
    this.checkingPromise = tracked;
    return tracked;
  }

  async downloadAndInstall() {
    if (this.downloadPromise) {
      return this.downloadPromise;
    }
    if (this.state.status === 'ready-to-restart' && this.state.stagedVersion) {
      return this.getState();
    }
    if (!this.latestManifest || !this.latestManifest.bundle) {
      await this.checkForUpdates({ manual: true });
    }
    if (
      !this.latestManifest ||
      !this.latestManifest.bundle ||
      (this.state.status !== 'available' && this.state.status !== 'error')
    ) {
      return this.getState();
    }

    const manifest = this.latestManifest;
    const bundle = manifest.bundle;
    const targetVersion = manifest.version;

    const run = (async () => {
      const controller = new AbortController();
      this.activeAbort = controller;
      const timer = setTimeout(() => controller.abort(), this.downloadTimeoutMs);
      timer.unref?.();

      const expectedTotal = bundle.size || 0;
      this._setState({
        status: 'downloading',
        downloadedBytes: 0,
        totalBytes: expectedTotal,
        percent: 0,
        error: null,
        errorOrigin: null,
      });

      let tempDir = null;
      try {
        const res = await this.fetchImpl(bundle.url, {
          method: 'GET',
          redirect: 'follow',
          cache: 'no-store',
          signal: controller.signal,
          headers: {
            Accept: 'application/octet-stream',
            'User-Agent': `MeonCanvas-Updater/${this.currentVersion}`,
          },
        });
        if (!res.ok) {
          throw new Error(`下载更新包失败（HTTP ${res.status}）`);
        }

        const headerLen = Number(res.headers.get('content-length') || 0);
        const totalBytes = headerLen > 0 ? headerLen : expectedTotal;
        if (totalBytes > this.maxBundleBytes) {
          throw new Error(`更新包体积超出限制（最大 ${Math.round(this.maxBundleBytes / 1024 / 1024)}MB）`);
        }

        const chunks = [];
        let downloadedBytes = 0;
        let lastEmitAt = 0;
        let lastEmitPct = -1;

        if (res.body && typeof res.body.getReader === 'function') {
          const reader = res.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (!value || value.byteLength === 0) continue;
            downloadedBytes += value.byteLength;
            if (downloadedBytes > this.maxBundleBytes) {
              controller.abort();
              throw new Error('更新包体积超出安全上限，已中止下载');
            }
            chunks.push(Buffer.from(value));
            const now = Date.now();
            const pct = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : 0;
            if (now - lastEmitAt >= PROGRESS_THROTTLE_MS || pct - lastEmitPct >= 3) {
              lastEmitAt = now;
              lastEmitPct = pct;
              this._setState({
                status: 'downloading',
                downloadedBytes,
                totalBytes,
                percent: pct,
              });
            }
          }
        } else {
          const ab = await res.arrayBuffer();
          const buf = Buffer.from(ab);
          downloadedBytes = buf.length;
          if (downloadedBytes > this.maxBundleBytes) {
            throw new Error('更新包体积超出安全上限，已中止下载');
          }
          chunks.push(buf);
        }

        clearTimeout(timer);
        const archiveBuffer = Buffer.concat(chunks);
        const actualBytes = archiveBuffer.length;

        this._setState({
          status: 'installing',
          downloadedBytes: actualBytes,
          totalBytes: Math.max(totalBytes, actualBytes),
          percent: 100,
        });

        // 1. Verify exact SHA-256 checksum
        const actualSha = sha256Buffer(archiveBuffer);
        if (actualSha !== bundle.sha256) {
          throw new Error('更新包 SHA-256 校验失败，文件可能已损坏或被篡改');
        }

        // 2. Extract to isolated temporary directory
        fs.mkdirSync(this.updatesDir, { recursive: true });
        tempDir = path.join(
          this.updatesDir,
          `.tmp-v${targetVersion}-${crypto.randomUUID().slice(0, 8)}`
        );
        extractTarGzToDir(archiveBuffer, tempDir);

        // 3. Validate extracted directory has all required runtime files
        if (!validateBundleDir(tempDir)) {
          throw new Error('更新包缺少核心运行文件，已拒绝安装');
        }

        // 4. Atomically move into updates/v<targetVersion>
        const finalDir = path.join(this.updatesDir, `v${targetVersion}`);
        if (fs.existsSync(finalDir)) {
          fs.rmSync(finalDir, { recursive: true, force: true });
        }
        safeRenameDir(tempDir, finalDir);
        tempDir = null;

        // 5. Atomically update active.json with two-stage boot verification
        const prevState = readActiveState(this.updatesDir);
        const prevFailed = normalizeFailedVersions(prevState?.failedVersions).filter(
          (v) => v !== targetVersion
        );
        const currentValidHotDir =
          prevState?.activeDir &&
          prevState.activeDir !== finalDir &&
          validateBundleDir(prevState.activeDir)
            ? prevState.activeDir
            : null;
        const currentValidHotVer = currentValidHotDir ? prevState.version : null;

        writeActiveState(this.updatesDir, {
          version: targetVersion,
          shellVersion: this.shellVersion,
          activeDir: finalDir,
          previousVersion: currentValidHotVer,
          previousDir: currentValidHotDir,
          pendingVerification: true,
          bootAttempts: 0,
          installedAt: new Date().toISOString(),
          failedVersions: prevFailed,
        });

        return this._setState({
          status: 'ready-to-restart',
          stagedVersion: targetVersion,
          downloadedBytes: actualBytes,
          totalBytes: Math.max(totalBytes, actualBytes),
          percent: 100,
          error: null,
          errorOrigin: null,
        });
      } catch (err) {
        clearTimeout(timer);
        if (tempDir && fs.existsSync(tempDir)) {
          try {
            fs.rmSync(tempDir, { recursive: true, force: true });
          } catch {
            // ignore cleanup error
          }
        }
        if (controller.signal.aborted && this.activeAbort !== controller) {
          // User explicitly clicked cancel
          return this._setState({
            status: 'available',
            downloadedBytes: 0,
            percent: 0,
            error: null,
            errorOrigin: null,
          });
        }
        return this._setState({
          status: 'error',
          error: formatFetchError(err, '更新安装失败'),
          errorOrigin: 'download',
        });
      } finally {
        if (this.activeAbort === controller) {
          this.activeAbort = null;
        }
      }
    })();

    const tracked = run.finally(() => {
      if (this.downloadPromise === tracked) {
        this.downloadPromise = null;
      }
    });
    this.downloadPromise = tracked;
    return tracked;
  }

  cancelDownload() {
    if (this.activeAbort) {
      const ctrl = this.activeAbort;
      this.activeAbort = null;
      ctrl.abort();
      return this._setState({
        status: this.latestManifest ? 'available' : 'idle',
        downloadedBytes: 0,
        percent: 0,
        error: null,
        errorOrigin: null,
      });
    }
    return this.getState();
  }
}
