import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { getPointerFilePath } from './config-store.mjs';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';

export const REALESRGAN_RUNTIME_ID = 'realesrgan';
export const REALESRGAN_VERSION = '2.0.0';
export const REALESRGAN_LEGACY_VERSION = '0.2.5.0';

const DEFAULT_RUNTIME_REPO = 'heyMeons/meon-canvas';
const DEFAULT_RUNTIME_RELEASE_TAG = 'upscaler-runtime-v2';

export const UPSCALE_MODELS = {
  'realesrgan-x4plus': {
    id: 'realesrgan-x4plus',
    label: '通用写实',
    nativeScales: [4],
  },
  'realesrgan-x4plus-anime': {
    id: 'realesrgan-x4plus-anime',
    label: '插画动漫',
    nativeScales: [4],
  },
  'realesr-animevideov3': {
    id: 'realesr-animevideov3',
    label: '极速轻量',
    nativeScales: [2, 3, 4],
  },
};

export const REALESRGAN_V2_PLATFORM_ASSETS = {
  darwin: {
    filename: 'anvel-realesrgan-v2-darwin.zip',
    binaryName: 'realesrgan-ncnn-vulkan',
    url: `https://github.com/${DEFAULT_RUNTIME_REPO}/releases/download/${DEFAULT_RUNTIME_RELEASE_TAG}/anvel-realesrgan-v2-darwin.zip`,
    checksumsUrl: `https://github.com/${DEFAULT_RUNTIME_REPO}/releases/download/${DEFAULT_RUNTIME_RELEASE_TAG}/checksums.json`,
    sizeMB: 49.0,
  },
  win32: {
    filename: 'anvel-realesrgan-v2-win32.zip',
    binaryName: 'realesrgan-ncnn-vulkan.exe',
    url: `https://github.com/${DEFAULT_RUNTIME_REPO}/releases/download/${DEFAULT_RUNTIME_RELEASE_TAG}/anvel-realesrgan-v2-win32.zip`,
    checksumsUrl: `https://github.com/${DEFAULT_RUNTIME_REPO}/releases/download/${DEFAULT_RUNTIME_RELEASE_TAG}/checksums.json`,
    sizeMB: 44.0,
  },
  linux: {
    filename: 'anvel-realesrgan-v2-linux.zip',
    binaryName: 'realesrgan-ncnn-vulkan',
    url: `https://github.com/${DEFAULT_RUNTIME_REPO}/releases/download/${DEFAULT_RUNTIME_RELEASE_TAG}/anvel-realesrgan-v2-linux.zip`,
    checksumsUrl: `https://github.com/${DEFAULT_RUNTIME_REPO}/releases/download/${DEFAULT_RUNTIME_RELEASE_TAG}/checksums.json`,
    sizeMB: 45.0,
  },
};

export const REALESRGAN_PLATFORM_ASSETS = {
  darwin: {
    filename: 'realesrgan-ncnn-vulkan-20220424-macos.zip',
    binaryName: 'realesrgan-ncnn-vulkan',
    url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-macos.zip',
    sha256: 'e0ad05580abfeb25f8d8fb55aaf7bedf552c375b5b4d9bd3c8d59764d2cc333a',
    sizeMB: 49.4,
  },
  win32: {
    filename: 'realesrgan-ncnn-vulkan-20220424-windows.zip',
    binaryName: 'realesrgan-ncnn-vulkan.exe',
    url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-windows.zip',
    sha256: 'abc02804e17982a3be33675e4d471e91ea374e65b70167abc09e31acb412802d',
    sizeMB: 43.4,
  },
  linux: {
    filename: 'realesrgan-ncnn-vulkan-20220424-ubuntu.zip',
    binaryName: 'realesrgan-ncnn-vulkan',
    url: 'https://github.com/xinntao/Real-ESRGAN/releases/download/v0.2.5.0/realesrgan-ncnn-vulkan-20220424-ubuntu.zip',
    sha256: 'e5aa6eb131234b87c0c51f82b89390f5e3e642b7b70f2b9bbe95b6a285a40c96',
    sizeMB: 44.8,
  },
};

const REQUIRED_MODEL_FILES = [
  'realesrgan-x4plus.bin',
  'realesrgan-x4plus.param',
  'realesrgan-x4plus-anime.bin',
  'realesrgan-x4plus-anime.param',
  'realesr-animevideov3-x2.bin',
  'realesr-animevideov3-x2.param',
  'realesr-animevideov3-x4.bin',
  'realesr-animevideov3-x4.param',
];

const MAX_ZIP_ARCHIVE_BYTES = 120 * 1024 * 1024;
const MAX_ZIP_UNCOMPRESSED_BYTES = 260 * 1024 * 1024;
const MAX_NEURAL_OUT_LONG_EDGE = 6400;

const inflightDownloads = new Map();
const activeDownloadControllers = new Map();
const runtimeListeners = new Set();

let runtimeProgressState = {
  id: REALESRGAN_RUNTIME_ID,
  name: '本地超分引擎',
  skillIds: ['hd-upscale'],
  status: 'idle', // 'idle' | 'downloading' | 'verifying' | 'extracting' | 'ready' | 'error'
  progress: 0,
  loadedMB: 0,
  totalMB: REALESRGAN_V2_PLATFORM_ASSETS[process.platform]?.sizeMB || 45,
  sizeMB: REALESRGAN_V2_PLATFORM_ASSETS[process.platform]?.sizeMB || 45,
  message: '首次使用「高清修复」需下载本地超分引擎，完成后可永久离线使用',
  error: null,
  version: REALESRGAN_VERSION,
  supportsFp32: false,
  supportsCpu: false,
  updatedAt: new Date().toISOString(),
};

function checkAbort(signal) {
  if (signal?.aborted) {
    throw new Error('本地超分任务已取消');
  }
}

function isFileSafe(filePath) {
  try {
    return Boolean(filePath && fs.existsSync(filePath) && fs.statSync(filePath).isFile());
  } catch {
    return false;
  }
}

function readJsonSafe(filePath) {
  try {
    if (!isFileSafe(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return null;
  }
}

function emitRuntimeStates() {
  const snapshot = getLocalRuntimeStates();
  for (const fn of runtimeListeners) {
    try {
      fn(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

function patchRuntimeProgressState(patch) {
  runtimeProgressState = {
    ...runtimeProgressState,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  emitRuntimeStates();
}

export function subscribeRuntimeState(listener) {
  if (typeof listener !== 'function') return () => {};
  runtimeListeners.add(listener);
  return () => {
    runtimeListeners.delete(listener);
  };
}

export function resetRuntimeStateForTests() {
  for (const ctrl of activeDownloadControllers.values()) {
    try {
      ctrl.abort();
    } catch {
      // ignore
    }
  }
  activeDownloadControllers.clear();
  inflightDownloads.clear();
  const defaultSize = REALESRGAN_V2_PLATFORM_ASSETS[process.platform]?.sizeMB || 45;
  runtimeProgressState = {
    id: REALESRGAN_RUNTIME_ID,
    name: '本地超分引擎',
    skillIds: ['hd-upscale'],
    status: 'idle',
    progress: 0,
    loadedMB: 0,
    totalMB: defaultSize,
    sizeMB: defaultSize,
    message: '首次使用「高清修复」需下载本地超分引擎，完成后可永久离线使用',
    error: null,
    version: REALESRGAN_VERSION,
    supportsFp32: false,
    supportsCpu: false,
    updatedAt: new Date().toISOString(),
  };
}

export function getUpscaleRuntimeDir(overrideDir = null) {
  if (overrideDir && typeof overrideDir === 'string') return path.resolve(overrideDir);
  const envDir = process.env.ANVEL_UPSCALE_RUNTIME_DIR?.trim();
  if (envDir) return path.resolve(envDir);
  return path.join(path.dirname(getPointerFilePath()), 'runtimes', `realesrgan-v${REALESRGAN_VERSION}`);
}

export function getPlatformAssetSpec(platform = process.platform) {
  const spec = REALESRGAN_PLATFORM_ASSETS[platform] || null;
  if (!spec) {
    throw new Error(`当前操作系统（${platform}）暂不支持内置 Real-ESRGAN 本地超分引擎`);
  }
  return spec;
}

export function getInstalledRealEsrganRuntime(overrideDir = null, platform = process.platform) {
  const runtimeDir = getUpscaleRuntimeDir(overrideDir);
  const spec = REALESRGAN_PLATFORM_ASSETS[platform];
  if (!spec) {
    return {
      ready: false,
      runtimeDir,
      binPath: null,
      modelsDir: null,
      runtimeVersion: null,
      supportsFp32: false,
      supportsCpu: false,
    };
  }
  const binPath = path.join(runtimeDir, spec.binaryName);
  const modelsDir = path.join(runtimeDir, 'models');
  if (!isFileSafe(binPath)) {
    return {
      ready: false,
      runtimeDir,
      binPath,
      modelsDir,
      runtimeVersion: null,
      supportsFp32: false,
      supportsCpu: false,
    };
  }
  for (const rel of REQUIRED_MODEL_FILES) {
    if (!isFileSafe(path.join(modelsDir, rel))) {
      return {
        ready: false,
        runtimeDir,
        binPath,
        modelsDir,
        runtimeVersion: null,
        supportsFp32: false,
        supportsCpu: false,
      };
    }
  }

  const meta = readJsonSafe(path.join(runtimeDir, 'anvel-runtime.json'));
  const isV2 = Boolean(meta && String(meta.runtimeVersion || '').startsWith('2.'));
  // Legacy v0.2.5.0 Windows build requires bundled vcomp140.dll; static MSVC v2 build does not
  if (platform === 'win32' && !isV2 && !isFileSafe(path.join(runtimeDir, 'vcomp140.dll'))) {
    return {
      ready: false,
      runtimeDir,
      binPath,
      modelsDir,
      runtimeVersion: null,
      supportsFp32: false,
      supportsCpu: false,
    };
  }

  return {
    ready: true,
    runtimeDir,
    binPath,
    modelsDir,
    runtimeVersion: String(meta?.runtimeVersion || REALESRGAN_LEGACY_VERSION),
    supportsFp32: Boolean(meta?.supportsFp32),
    supportsCpu: Boolean(meta?.supportsCpu),
  };
}

export function getUpscalerRuntimeStatus(overrideDir = null) {
  const installed = getInstalledRealEsrganRuntime(overrideDir);
  const isActive =
    runtimeProgressState.status === 'downloading' ||
    runtimeProgressState.status === 'verifying' ||
    runtimeProgressState.status === 'extracting';
  if (isActive) {
    return { ...runtimeProgressState };
  }
  if (installed.ready) {
    return {
      ...runtimeProgressState,
      status: 'ready',
      progress: 100,
      error: null,
      version: installed.runtimeVersion || REALESRGAN_VERSION,
      supportsFp32: installed.supportsFp32,
      supportsCpu: installed.supportsCpu,
      message: '本地超分引擎已就绪（离线可用）',
    };
  }
  if (runtimeProgressState.status === 'error') {
    return { ...runtimeProgressState };
  }
  const sizeMB = REALESRGAN_V2_PLATFORM_ASSETS[process.platform]?.sizeMB || 45;
  return {
    ...runtimeProgressState,
    status: 'idle',
    progress: 0,
    loadedMB: 0,
    totalMB: sizeMB,
    sizeMB,
    error: null,
    supportsFp32: false,
    supportsCpu: false,
    message: `首次使用「高清修复」需下载本地超分引擎（约 ${sizeMB} MB），下载完成后永久离线可用`,
  };
}

export function getLocalRuntimeStates(overrideDir = null) {
  return [getUpscalerRuntimeStatus(overrideDir)];
}

export function startRuntimePreparation(runtimeId = REALESRGAN_RUNTIME_ID, opts = {}) {
  if (runtimeId !== REALESRGAN_RUNTIME_ID) {
    throw new Error(`未知的本地运行环境：${runtimeId}`);
  }
  const current = getUpscalerRuntimeStatus(opts.runtimeDir || null);
  if (current.status === 'ready') {
    return { status: current, started: false };
  }
  if (
    current.status === 'downloading' ||
    current.status === 'verifying' ||
    current.status === 'extracting'
  ) {
    return { status: current, started: false };
  }

  const controller = new AbortController();
  activeDownloadControllers.set(REALESRGAN_RUNTIME_ID, controller);

  void ensureRealEsrganRuntime({
    ...opts,
    signal: controller.signal,
  })
    .catch(() => {
      // error state is already emitted via patchRuntimeProgressState
    })
    .finally(() => {
      if (activeDownloadControllers.get(REALESRGAN_RUNTIME_ID) === controller) {
        activeDownloadControllers.delete(REALESRGAN_RUNTIME_ID);
      }
    });

  return { status: getUpscalerRuntimeStatus(opts.runtimeDir || null), started: true };
}

export function cancelRuntimePreparation(runtimeId = REALESRGAN_RUNTIME_ID) {
  if (runtimeId !== REALESRGAN_RUNTIME_ID) return { cancelled: false, runtimes: getLocalRuntimeStates() };
  const ctrl = activeDownloadControllers.get(REALESRGAN_RUNTIME_ID);
  if (ctrl) {
    try {
      ctrl.abort();
    } catch {
      // ignore
    }
    activeDownloadControllers.delete(REALESRGAN_RUNTIME_ID);
    const sizeMB = REALESRGAN_V2_PLATFORM_ASSETS[process.platform]?.sizeMB || 45;
    patchRuntimeProgressState({
      status: 'idle',
      progress: 0,
      loadedMB: 0,
      totalMB: sizeMB,
      error: null,
      message: '已取消下载，下次使用「高清修复」时可重新开始',
    });
    return { cancelled: true, runtimes: getLocalRuntimeStates() };
  }
  return { cancelled: false, runtimes: getLocalRuntimeStates() };
}

function sanitizeZipEntryPath(rawName) {
  if (typeof rawName !== 'string' || !rawName || rawName.includes('\0')) {
    throw new Error(`压缩包包含非法路径: ${String(rawName)}`);
  }
  const normalized = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalized || /^[a-zA-Z]:/.test(normalized)) {
    throw new Error(`压缩包包含非法绝对路径: ${rawName}`);
  }
  const parts = normalized.split('/').filter((seg) => seg.length > 0);
  if (parts.length === 0) return '';
  for (const seg of parts) {
    if (seg === '.' || seg === '..') {
      throw new Error(`压缩包包含危险越界路径: ${rawName}`);
    }
  }
  return parts.join('/');
}

/**
 * Pure-Node zero-dependency ZIP extractor (Store + Deflate).
 * Strictly rejects path traversal, symlinks, and zip bombs.
 */
export function extractZipBufferToDir(zipBuffer, destDir) {
  const buf = Buffer.isBuffer(zipBuffer) ? zipBuffer : Buffer.from(zipBuffer);
  if (buf.length < 22) {
    throw new Error('超分引擎压缩包数据不完整');
  }

  const minOffset = Math.max(0, buf.length - 65557);
  let eocdOffset = -1;
  for (let pos = buf.length - 22; pos >= minOffset; pos -= 1) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('无效的 ZIP 压缩包：未找到目录尾标记');
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const centralDirSize = buf.readUInt32LE(eocdOffset + 12);
  const centralDirOffset = buf.readUInt32LE(eocdOffset + 16);
  if (centralDirOffset + centralDirSize > buf.length) {
    throw new Error('无效的 ZIP 压缩包：中央目录越界');
  }

  const resolvedDest = path.resolve(destDir);
  fs.mkdirSync(resolvedDest, { recursive: true });

  let cursor = centralDirOffset;
  let totalWritten = 0;
  const extractedFiles = [];

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error('无效的 ZIP 压缩包：中央目录记录损坏');
    }
    const versionMadeBy = buf.readUInt16LE(cursor + 4);
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const externalAttrs = buf.readUInt32LE(cursor + 38);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);

    const rawName = buf.toString('utf8', cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    const unixMode = (externalAttrs >>> 16) & 0xffff;
    const isUnix = (versionMadeBy >>> 8) === 3;
    if (isUnix && (unixMode & 0o170000) === 0o120000) {
      throw new Error(`压缩包包含不安全的符号链接条目: ${rawName}`);
    }

    const isDirEntry = rawName.endsWith('/') || rawName.endsWith('\\');
    const safeRel = sanitizeZipEntryPath(rawName);
    if (!safeRel) continue;

    const targetPath = path.resolve(resolvedDest, safeRel);
    const relCheck = path.relative(resolvedDest, targetPath);
    if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
      throw new Error(`压缩包解压路径越界: ${rawName}`);
    }

    if (isDirEntry) {
      fs.mkdirSync(targetPath, { recursive: true });
      continue;
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`无效的 ZIP 本地文件头: ${safeRel}`);
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) {
      throw new Error(`ZIP 条目数据截断: ${safeRel}`);
    }

    totalWritten += uncompressedSize;
    if (totalWritten > MAX_ZIP_UNCOMPRESSED_BYTES) {
      throw new Error('压缩包解压体积超过安全上限');
    }

    const compressedSlice = buf.subarray(dataStart, dataEnd);
    let content;
    if (method === 0) {
      content = compressedSlice;
    } else if (method === 8) {
      content = zlib.inflateRawSync(compressedSlice);
    } else {
      throw new Error(`不支持的 ZIP 压缩算法 (${method}): ${safeRel}`);
    }

    if (content.length !== uncompressedSize) {
      throw new Error(`ZIP 条目解压长度校验失败: ${safeRel}`);
    }

    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, content);

    if (process.platform !== 'win32') {
      const hasExecBit = isUnix && Boolean(unixMode & 0o111);
      const isMainBin = path.basename(targetPath) === 'realesrgan-ncnn-vulkan';
      if (hasExecBit || isMainBin) {
        fs.chmodSync(targetPath, 0o755);
      }
    }
    extractedFiles.push(safeRel);
  }

  return extractedFiles;
}

function safeMoveDir(srcDir, destDir) {
  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      if (fs.existsSync(destDir)) {
        fs.rmSync(destDir, { recursive: true, force: true });
      }
      fs.renameSync(srcDir, destDir);
      return;
    } catch (err) {
      lastErr = err;
      if (attempt < 4 && (err?.code === 'EPERM' || err?.code === 'EBUSY' || err?.code === 'EACCES')) {
        const end = Date.now() + 50 * (attempt + 1);
        while (Date.now() < end) {
          // brief Windows AV lock retry
        }
        continue;
      }
      break;
    }
  }
  throw lastErr;
}

async function downloadBufferWithProgress(url, { signal, onDownloadProgress }) {
  const response = await fetch(url, {
    redirect: 'follow',
    signal,
    headers: {
      'User-Agent': 'Anvel-LocalUpscaler/2.0',
    },
  });
  if (!response.ok) {
    const err = new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
    err.httpStatus = response.status;
    throw err;
  }

  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > MAX_ZIP_ARCHIVE_BYTES) {
    throw new Error('远端超分引擎包体积异常');
  }

  if (!response.body || typeof response.body.getReader !== 'function') {
    const ab = await response.arrayBuffer();
    const buf = Buffer.from(ab);
    onDownloadProgress?.(buf.length, buf.length);
    return buf;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  let lastReportMs = 0;

  while (true) {
    checkAbort(signal);
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;
    loaded += value.byteLength;
    if (loaded > MAX_ZIP_ARCHIVE_BYTES) {
      try {
        await reader.cancel();
      } catch {
        // ignore
      }
      throw new Error('下载超分引擎体积超过安全上限');
    }
    chunks.push(Buffer.from(value));
    const now = Date.now();
    if (now - lastReportMs >= 140) {
      lastReportMs = now;
      onDownloadProgress?.(loaded, contentLength);
    }
  }

  onDownloadProgress?.(loaded, contentLength || loaded);
  return Buffer.concat(chunks, loaded);
}

async function fetchV2ExpectedSha256(checksumsUrl, filename, signal) {
  try {
    const res = await fetch(checksumsUrl, {
      redirect: 'follow',
      signal,
      headers: { 'User-Agent': 'Anvel-LocalUpscaler/2.0' },
    });
    if (!res.ok) return null;
    const json = await res.json();
    const sha = json?.assets?.[filename]?.sha256;
    return typeof sha === 'string' && /^[a-f0-9]{64}$/i.test(sha) ? sha.toLowerCase() : null;
  } catch {
    return null;
  }
}

/**
 * Ensure the MIT-licensed Real-ESRGAN NCNN Vulkan binary & models are cached locally.
 * Prefers Anvel v2 (2026 ncnn + FP32 + multi-core CPU fallback), seamlessly falling back
 * to official xinntao v0.2.5.0 if the v2 runtime release is unavailable.
 */
export async function ensureRealEsrganRuntime({
  runtimeDir = null,
  platform = process.platform,
  downloadUrl = null,
  skipShaVerify = false,
  signal = null,
  onProgress = null,
} = {}) {
  const existing = getInstalledRealEsrganRuntime(runtimeDir, platform);
  if (existing.ready) {
    return { ...existing, downloaded: false };
  }

  const legacySpec = getPlatformAssetSpec(platform);
  const v2Spec = REALESRGAN_V2_PLATFORM_ASSETS[platform] || null;
  const targetDir = existing.runtimeDir;

  const customUrl =
    (typeof downloadUrl === 'string' && downloadUrl.trim()) ||
    process.env.ANVEL_UPSCALE_DOWNLOAD_URL?.trim() ||
    null;

  const inflightKey = `${platform}::${targetDir}`;
  if (inflightDownloads.has(inflightKey)) {
    onProgress?.('正在等待本地超分引擎下载完成…');
    return inflightDownloads.get(inflightKey);
  }

  const promise = (async () => {
    checkAbort(signal);
    const parentDir = path.dirname(targetDir);
    fs.mkdirSync(parentDir, { recursive: true });
    const stagingDir = path.join(parentDir, `.realesrgan-stage-${process.pid}-${crypto.randomUUID()}`);

    const estMB = v2Spec?.sizeMB || legacySpec.sizeMB;
    patchRuntimeProgressState({
      status: 'downloading',
      progress: 0,
      loadedMB: 0,
      totalMB: estMB,
      sizeMB: estMB,
      error: null,
      message: '正在下载本地超分引擎，下载完成后即可使用「高清修复」',
    });

    try {
      const reportChunk = (loaded, total) => {
        const loadedMB = Number((loaded / (1024 * 1024)).toFixed(1));
        const totalMB = total > 0 ? Number((total / (1024 * 1024)).toFixed(1)) : estMB;
        const pct = total > 0 ? Math.min(99, Math.round((loaded / total) * 100)) : 0;
        patchRuntimeProgressState({
          status: 'downloading',
          progress: pct,
          loadedMB,
          totalMB,
          error: null,
          message: `正在下载本地超分引擎（${loadedMB}/${totalMB} MB），请等待完成后使用`,
        });
        onProgress?.(`首次使用：正在下载本地超分模型（${loadedMB}/${totalMB} MB · ${pct}%）…`);
      };

      let zipBuf = null;
      let expectedSha = null;
      let usedV2 = false;

      if (customUrl) {
        onProgress?.(`正在下载本地超分模型（约 ${estMB} MB）…`);
        zipBuf = await downloadBufferWithProgress(customUrl, {
          signal,
          onDownloadProgress: reportChunk,
        });
        expectedSha = !skipShaVerify && customUrl === legacySpec.url ? legacySpec.sha256 : null;
      } else {
        // Try Anvel v2 (2026 ncnn + FP32 + CPU fallback) first
        if (v2Spec) {
          try {
            const v2Sha = skipShaVerify
              ? null
              : await fetchV2ExpectedSha256(v2Spec.checksumsUrl, v2Spec.filename, signal);
            zipBuf = await downloadBufferWithProgress(v2Spec.url, {
              signal,
              onDownloadProgress: reportChunk,
            });
            expectedSha = v2Sha;
            usedV2 = true;
          } catch (err) {
            if (signal?.aborted) throw new Error('本地超分任务已取消');
            // Fall back to official upstream release when v2 tag is not yet published (404)
            if (err?.httpStatus !== 404) {
              // Network failure on v2 — still attempt upstream fallback once
            }
          }
        }

        if (!zipBuf) {
          zipBuf = await downloadBufferWithProgress(legacySpec.url, {
            signal,
            onDownloadProgress: reportChunk,
          });
          expectedSha = skipShaVerify ? null : legacySpec.sha256;
          usedV2 = false;
        }
      }

      checkAbort(signal);

      if (expectedSha) {
        patchRuntimeProgressState({
          status: 'verifying',
          progress: 99,
          message: '正在校验超分模型完整性（SHA-256）…',
        });
        onProgress?.('正在校验本地超分模型完整性（SHA-256）…');
        const actualSha = crypto.createHash('sha256').update(zipBuf).digest('hex');
        if (actualSha !== expectedSha) {
          throw new Error(
            `本地超分引擎 SHA-256 校验失败（期望 ${expectedSha.slice(0, 12)}…，实得 ${actualSha.slice(0, 12)}…），请稍后重试`
          );
        }
      }

      patchRuntimeProgressState({
        status: 'extracting',
        progress: 99,
        message: '正在解压并初始化本地超分引擎…',
      });
      onProgress?.('正在解压并初始化本地超分引擎…');
      extractZipBufferToDir(zipBuf, stagingDir);

      // Flatten if archive wrapped files inside a single top-level folder
      let sourceDir = stagingDir;
      if (!isFileSafe(path.join(stagingDir, legacySpec.binaryName))) {
        const children = fs.readdirSync(stagingDir, { withFileTypes: true }).filter((d) => d.isDirectory());
        if (children.length === 1 && isFileSafe(path.join(stagingDir, children[0].name, legacySpec.binaryName))) {
          sourceDir = path.join(stagingDir, children[0].name);
        }
      }

      if (platform !== 'win32') {
        const stagedBin = path.join(sourceDir, legacySpec.binaryName);
        if (isFileSafe(stagedBin)) {
          fs.chmodSync(stagedBin, 0o755);
        }
      }

      // Write runtime metadata marker if absent
      const metaPath = path.join(sourceDir, 'anvel-runtime.json');
      if (!isFileSafe(metaPath)) {
        fs.writeFileSync(
          metaPath,
          JSON.stringify(
            {
              engine: 'realesrgan-ncnn-vulkan',
              runtimeVersion: usedV2 ? REALESRGAN_VERSION : REALESRGAN_LEGACY_VERSION,
              supportsFp32: usedV2,
              supportsCpu: usedV2,
              license: 'MIT',
            },
            null,
            2
          ),
          'utf8'
        );
      }

      safeMoveDir(sourceDir, targetDir);
      if (sourceDir !== stagingDir) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }

      const installed = getInstalledRealEsrganRuntime(targetDir, platform);
      if (!installed.ready) {
        throw new Error('本地超分引擎解压后缺少必需的可执行文件或模型权重');
      }

      patchRuntimeProgressState({
        status: 'ready',
        progress: 100,
        error: null,
        version: installed.runtimeVersion || REALESRGAN_VERSION,
        supportsFp32: installed.supportsFp32,
        supportsCpu: installed.supportsCpu,
        message: '本地超分引擎已就绪，现在可以使用「高清修复」',
      });
      return { ...installed, downloaded: true };
    } catch (err) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup
      }
      if (signal?.aborted) {
        patchRuntimeProgressState({
          status: 'idle',
          progress: 0,
          loadedMB: 0,
          error: null,
          message: '已取消下载',
        });
        throw new Error('本地超分任务已取消');
      }
      const errMsg =
        err instanceof Error
          ? err.message
          : String(err);
      const wrappedMsg = errMsg.includes('首次下载') || errMsg.includes('SHA-256') || errMsg.includes('解压')
        ? errMsg
        : `首次下载本地超分引擎失败（${errMsg}），请检查网络或代理后重试`;
      patchRuntimeProgressState({
        status: 'error',
        error: wrappedMsg,
        message: wrappedMsg,
      });
      throw new Error(wrappedMsg);
    } finally {
      inflightDownloads.delete(inflightKey);
    }
  })();

  inflightDownloads.set(inflightKey, promise);
  return promise;
}

/**
 * Sample up to ~16K evenly distributed pixels (< 2ms on 4K) to measure luminance & alpha signal.
 */
export function analyzeImageSignal(rgba, width, height) {
  const totalPixels = Math.max(1, width * height);
  const step = Math.max(1, Math.floor(totalPixels / 16384));
  let sampled = 0;
  let sumLuma = 0;
  let maxLuma = 0;
  let nonZeroRgb = 0;
  let opaqueCount = 0;

  for (let p = 0; p < totalPixels; p += step) {
    const i = p * 4;
    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const a = rgba[i + 3];
    const luma = 0.299 * r + 0.587 * g + 0.114 * b;
    sumLuma += luma;
    if (luma > maxLuma) maxLuma = luma;
    if (r > 3 || g > 3 || b > 3) nonZeroRgb += 1;
    if (a > 8) opaqueCount += 1;
    sampled += 1;
  }

  return {
    sampled,
    meanLuma: sampled > 0 ? sumLuma / sampled : 0,
    maxLuma,
    nonZeroRatio: sampled > 0 ? nonZeroRgb / sampled : 0,
    opaqueRatio: sampled > 0 ? opaqueCount / sampled : 0,
  };
}

/**
 * Detect silent GPU Vulkan failures where realesrgan-ncnn-vulkan exits 0 but writes an
 * all-black or all-transparent image when the source image had visible content.
 */
export function detectBlackOrCollapsedOutput(srcSignal, outSignal) {
  const srcHasVisibleContent = srcSignal.meanLuma > 6 && srcSignal.nonZeroRatio > 0.03;
  if (!srcHasVisibleContent) {
    return { invalid: false, reason: null };
  }
  if (srcSignal.opaqueRatio > 0.05 && outSignal.opaqueRatio < 0.01) {
    return { invalid: true, reason: '输出画面全透明（GPU Vulkan 管线异常）' };
  }
  if (outSignal.meanLuma < 1.5 || outSignal.nonZeroRatio < 0.01) {
    return { invalid: true, reason: '输出画面全黑（GPU Vulkan 着色器计算异常）' };
  }
  if (srcSignal.maxLuma > 32 && outSignal.maxLuma < 6) {
    return { invalid: true, reason: '输出像素异常坍缩为纯黑' };
  }
  return { invalid: false, reason: null };
}

/**
 * Parse unique Vulkan devices printed by ncnn (e.g. "[0 Intel(R) Arc(TM) Graphics]").
 */
export function parseVulkanDevices(logText) {
  const devices = new Map();
  const lines = String(logText || '').split(/[\r\n]+/);
  for (const raw of lines) {
    const m = raw.trim().match(/^\[(\d+)\s+([^\]]+)\]/);
    if (!m) continue;
    const id = Number.parseInt(m[1], 10);
    const name = m[2].trim();
    if (Number.isFinite(id) && name && !devices.has(id)) {
      devices.set(id, { id, name });
    }
  }
  return Array.from(devices.values());
}

/**
 * Rank Vulkan devices: discrete/Apple GPUs first, integrated GPUs next, skip software renderers.
 */
export function rankVulkanDevices(devices) {
  const scoreDevice = (name) => {
    const low = String(name || '').toLowerCase();
    if (/llvmpipe|swiftshader|microsoft basic render|warp|lavapipe/.test(low)) return -100;
    if (/nvidia|geforce|rtx|gtx|quadro|tesla|apple\s+m\d|radeon\s+rx|radeon\s+pro|radeon\s+vii/.test(low)) {
      return 100;
    }
    if (/intel|arc|uhd|iris|radeon\(tm\)\s+graphics|vega/.test(low)) return 20;
    return 50;
  };

  return [...devices]
    .map((d) => ({ ...d, score: scoreDevice(d.name) }))
    .filter((d) => d.score >= 0)
    .sort((a, b) => b.score - a.score || a.id - b.id);
}

/**
 * Compute exact neural upscale plan for 2K (2048px long edge) or 4K (4096px long edge),
 * preserving exact aspect ratio and protecting memory on giant inputs.
 */
export function computeUpscalePlan({
  srcWidth,
  srcHeight,
  targetRes = '2K',
  model = 'realesrgan-x4plus',
}) {
  const w = Math.max(1, Math.round(Number(srcWidth) || 1));
  const h = Math.max(1, Math.round(Number(srcHeight) || 1));
  const safeTarget = String(targetRes || '2K').toUpperCase() === '4K' ? '4K' : '2K';
  const safeModel = UPSCALE_MODELS[model] ? model : 'realesrgan-x4plus';
  const modelMeta = UPSCALE_MODELS[safeModel];

  const srcLong = Math.max(w, h);
  const targetLong = safeTarget === '4K' ? 4096 : 2048;
  const desiredLong = Math.max(srcLong, targetLong);

  const dstWidth = Math.max(1, Math.round((w * desiredLong) / srcLong));
  const dstHeight = Math.max(1, Math.round((h * desiredLong) / srcLong));

  const neededRatio = desiredLong / srcLong;
  let ncnnScale = 4;
  if (modelMeta.nativeScales.includes(2) && neededRatio <= 2.05) {
    ncnnScale = 2;
  } else if (modelMeta.nativeScales.includes(3) && neededRatio <= 3.05) {
    ncnnScale = 3;
  } else {
    ncnnScale = modelMeta.nativeScales[modelMeta.nativeScales.length - 1] || 4;
  }

  let preWidth = w;
  let preHeight = h;
  const maxSafeInputLong = Math.floor(MAX_NEURAL_OUT_LONG_EDGE / ncnnScale);
  if (srcLong > maxSafeInputLong) {
    const ratio = maxSafeInputLong / srcLong;
    preWidth = Math.max(1, Math.round(w * ratio));
    preHeight = Math.max(1, Math.round(h * ratio));
  }

  return {
    targetRes: safeTarget,
    model: safeModel,
    modelLabel: modelMeta.label,
    srcWidth: w,
    srcHeight: h,
    preWidth,
    preHeight,
    needsPreResize: preWidth !== w || preHeight !== h,
    ncnnScale,
    expectedRawWidth: preWidth * ncnnScale,
    expectedRawHeight: preHeight * ncnnScale,
    dstWidth,
    dstHeight,
  };
}

function lanczosKernel(x, a = 3) {
  const ax = Math.abs(x);
  if (ax === 0) return 1;
  if (ax >= a) return 0;
  const px = Math.PI * ax;
  const pxa = px / a;
  return (Math.sin(px) / px) * (Math.sin(pxa) / pxa);
}

function buildLanczosTable(srcLen, dstLen, a = 3) {
  const scale = srcLen / dstLen;
  const filterScale = Math.max(1, scale);
  const radius = a * filterScale;
  const maxTaps = Math.ceil(radius * 2) + 2;

  const offsets = new Int32Array(dstLen);
  const counts = new Int32Array(dstLen);
  const weights = new Float32Array(dstLen * maxTaps);

  for (let dst = 0; dst < dstLen; dst += 1) {
    const center = (dst + 0.5) * scale - 0.5;
    const left = Math.max(0, Math.floor(center - radius));
    const right = Math.min(srcLen - 1, Math.ceil(center + radius));
    offsets[dst] = left;
    let sum = 0;
    let count = 0;
    const base = dst * maxTaps;
    for (let src = left; src <= right; src += 1) {
      const w = lanczosKernel((src - center) / filterScale, a);
      weights[base + count] = w;
      sum += w;
      count += 1;
    }
    counts[dst] = count;
    if (sum !== 0) {
      const inv = 1 / sum;
      for (let k = 0; k < count; k += 1) {
        weights[base + k] *= inv;
      }
    }
  }

  return { offsets, counts, weights, maxTaps };
}

function clampByte(v) {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Pure-JS high-precision separable 2-pass Lanczos-3 RGBA resampler.
 */
export function resizeRgbaLanczos3(srcData, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8Array(srcData);
  }
  const hTable = buildLanczosTable(srcW, dstW, 3);
  const vTable = buildLanczosTable(srcH, dstH, 3);

  const tmp = new Float32Array(dstW * srcH * 4);
  const { offsets: hOff, counts: hCnt, weights: hW, maxTaps: hMax } = hTable;

  for (let y = 0; y < srcH; y += 1) {
    const srcRowBase = y * srcW * 4;
    const tmpRowBase = y * dstW * 4;
    for (let x = 0; x < dstW; x += 1) {
      const left = hOff[x];
      const count = hCnt[x];
      const wBase = x * hMax;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let srcIdx = srcRowBase + left * 4;
      for (let k = 0; k < count; k += 1) {
        const w = hW[wBase + k];
        r += srcData[srcIdx] * w;
        g += srcData[srcIdx + 1] * w;
        b += srcData[srcIdx + 2] * w;
        a += srcData[srcIdx + 3] * w;
        srcIdx += 4;
      }
      const dstIdx = tmpRowBase + x * 4;
      tmp[dstIdx] = r;
      tmp[dstIdx + 1] = g;
      tmp[dstIdx + 2] = b;
      tmp[dstIdx + 3] = a;
    }
  }

  const out = new Uint8Array(dstW * dstH * 4);
  const { offsets: vOff, counts: vCnt, weights: vW, maxTaps: vMax } = vTable;
  const rowStride = dstW * 4;

  for (let y = 0; y < dstH; y += 1) {
    const top = vOff[y];
    const count = vCnt[y];
    const wBase = y * vMax;
    const outRowBase = y * rowStride;
    for (let x = 0; x < dstW; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let tmpIdx = top * rowStride + x * 4;
      for (let k = 0; k < count; k += 1) {
        const w = vW[wBase + k];
        r += tmp[tmpIdx] * w;
        g += tmp[tmpIdx + 1] * w;
        b += tmp[tmpIdx + 2] * w;
        a += tmp[tmpIdx + 3] * w;
        tmpIdx += rowStride;
      }
      const outIdx = outRowBase + x * 4;
      out[outIdx] = clampByte(r);
      out[outIdx + 1] = clampByte(g);
      out[outIdx + 2] = clampByte(b);
      out[outIdx + 3] = clampByte(a);
    }
  }

  return out;
}

function spawnRealEsrganProcess({
  binPath,
  runtimeDir,
  inputPath,
  outputPath,
  model,
  scale,
  gpuId = null,
  tileSize = null,
  fp32Mode = false,
  signal,
  onPercent,
  onGpuDetected,
}) {
  return new Promise((resolve, reject) => {
    checkAbort(signal);
    const args = [
      '-i',
      inputPath,
      '-o',
      outputPath,
      '-m',
      'models',
      '-n',
      model,
      '-s',
      String(scale),
      '-f',
      'png',
    ];
    if (gpuId !== null && gpuId !== undefined) {
      args.push('-g', String(gpuId));
    }
    if (tileSize !== null && tileSize !== undefined && Number(tileSize) >= 0) {
      args.push('-t', String(tileSize));
    }
    if (fp32Mode) {
      args.push('-p');
    }

    const child = spawn(binPath, args, {
      cwd: runtimeDir,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    let stderrBuf = '';
    let stdoutBuf = '';
    let gpuName = null;
    let lastPct = -1;
    let settled = false;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      if (err) reject(err);
      else resolve(val);
    };

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
      setTimeout(() => {
        try {
          if (!child.killed) child.kill('SIGKILL');
        } catch {
          // ignore
        }
      }, 300);
      finish(new Error('本地超分任务已取消'));
    };

    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener('abort', onAbort, { once: true });
    }

    const handleChunk = (chunk, isErr) => {
      const text = chunk.toString('utf8');
      if (isErr) stderrBuf += text;
      else stdoutBuf += text;

      const lines = text.split(/[\r\n]+/);
      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line) continue;
        if (!gpuName) {
          const gpuMatch = line.match(/^\[(\d+)\s+([^\]]+)\]/);
          if (gpuMatch && (gpuId === null || Number(gpuMatch[1]) === Number(gpuId))) {
            gpuName = gpuMatch[2].trim();
            onGpuDetected?.(gpuName);
          }
        }
        const pctMatch = line.match(/^(\d{1,3}(?:\.\d+)?)%$/);
        if (pctMatch) {
          const pct = Math.min(99, Math.max(0, Math.round(Number(pctMatch[1]))));
          if (pct !== lastPct) {
            lastPct = pct;
            onPercent?.(pct);
          }
        }
      }
    };

    child.stdout?.on('data', (d) => handleChunk(d, false));
    child.stderr?.on('data', (d) => handleChunk(d, true));

    child.on('error', (err) => {
      finish(new Error(`启动本地超分引擎失败：${err.message}`));
    });

    child.on('close', (code) => {
      const devices = parseVulkanDevices(`${stderrBuf}\n${stdoutBuf}`);
      if (code !== 0) {
        const snippet = (stderrBuf || stdoutBuf)
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(-4)
          .join(' | ');
        const err = new Error(`本地超分推理退出异常（exit ${code}）${snippet ? `：${snippet}` : ''}`);
        err.exitCode = code;
        err.devices = devices;
        err.stderr = stderrBuf;
        finish(err);
        return;
      }
      finish(null, { gpuName, devices, stdout: stdoutBuf, stderr: stderrBuf });
    });
  });
}

/**
 * Run local neural super-resolution via MIT-licensed Real-ESRGAN NCNN Vulkan with
 * 4-stage black-frame & GPU-failure self-healing:
 *   1. Fast GPU (-t 200)
 *   2. Pixel-level black/collapse frame verification (< 2ms)
 *   3. Safe FP32 GPU (-p -t 128) + alternate discrete/secondary GPU retry
 *   4. Multi-core CPU fallback (-g -1 -t 200) when supported by runtime v2
 */
export async function runLocalSuperResolution({
  inputPath,
  outPath,
  targetRes = '2K',
  model = 'realesrgan-x4plus',
  runtimeDir = null,
  downloadUrl = null,
  skipShaVerify = false,
  signal = null,
  onProgress = null,
}) {
  const t0 = Date.now();
  checkAbort(signal);

  if (!isFileSafe(inputPath)) {
    throw new Error('缺少待放大的原图文件，请先上传或生成一张图片');
  }

  const runtime = await ensureRealEsrganRuntime({
    runtimeDir,
    downloadUrl,
    skipShaVerify,
    signal,
    onProgress,
  });
  checkAbort(signal);

  onProgress?.('正在解析原图尺寸并规划超分参数…');
  const srcImg = decodeImageFile(inputPath);
  checkAbort(signal);

  const srcSignal = analyzeImageSignal(srcImg.data, srcImg.width, srcImg.height);
  const plan = computeUpscalePlan({
    srcWidth: srcImg.width,
    srcHeight: srcImg.height,
    targetRes,
    model,
  });

  // ASCII-safe staging dir prevents non-ASCII Windows user/project paths from breaking native C++ I/O
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anvel-sr-'));
  const stageIn = path.join(stageDir, 'in.png');

  try {
    if (plan.needsPreResize) {
      const preRgba = resizeRgbaLanczos3(
        srcImg.data,
        srcImg.width,
        srcImg.height,
        plan.preWidth,
        plan.preHeight
      );
      encodeImageFile(stageIn, {
        data: preRgba,
        width: plan.preWidth,
        height: plan.preHeight,
        format: 'png',
      });
    } else if (srcImg.format === 'png') {
      fs.copyFileSync(inputPath, stageIn);
    } else {
      encodeImageFile(stageIn, {
        data: srcImg.data,
        width: srcImg.width,
        height: srcImg.height,
        format: 'png',
      });
    }
    checkAbort(signal);

    const discoveredDevices = new Map();
    const recordDevices = (list) => {
      for (const d of list || []) {
        if (!discoveredDevices.has(d.id)) discoveredDevices.set(d.id, d);
      }
    };

    const runValidatedAttempt = async ({ label, gpuId, tileSize, fp32Mode, attemptTag }) => {
      const stageOut = path.join(stageDir, `out-${attemptTag}.png`);
      try {
        fs.rmSync(stageOut, { force: true });
      } catch {
        // ignore
      }
      onProgress?.(`${label}… 0%`);
      let detectedGpu = gpuId === -1 ? 'CPU 多核模式' : null;
      const procRes = await spawnRealEsrganProcess({
        binPath: runtime.binPath,
        runtimeDir: runtime.runtimeDir,
        inputPath: stageIn,
        outputPath: stageOut,
        model: plan.model,
        scale: plan.ncnnScale,
        gpuId,
        tileSize,
        fp32Mode,
        signal,
        onGpuDetected: (g) => {
          if (gpuId !== -1) detectedGpu = g;
        },
        onPercent: (pct) => {
          onProgress?.(`${label}… ${pct}%`);
        },
      });
      recordDevices(procRes.devices);
      detectedGpu = gpuId === -1 ? 'CPU 多核模式' : procRes.gpuName || detectedGpu;
      checkAbort(signal);

      if (!isFileSafe(stageOut)) {
        return { ok: false, reason: '未生成输出图片', gpuName: detectedGpu, stageOut };
      }

      const rawOut = decodeImageFile(stageOut);
      checkAbort(signal);
      const outSignal = analyzeImageSignal(rawOut.data, rawOut.width, rawOut.height);
      const blackCheck = detectBlackOrCollapsedOutput(srcSignal, outSignal);
      if (blackCheck.invalid) {
        return {
          ok: false,
          reason: blackCheck.reason,
          blackFrame: true,
          gpuName: detectedGpu,
          stageOut,
        };
      }

      return {
        ok: true,
        stageOut,
        rawOut,
        gpuName: detectedGpu,
        backend: gpuId === -1 ? 'cpu' : fp32Mode ? 'vulkan-fp32' : 'vulkan-fp16',
      };
    };

    const triedKeys = new Set();
    const failureNotes = [];
    let winner = null;

    const tryAttempt = async (spec) => {
      if (winner) return;
      const key = `${spec.gpuId ?? 'auto'}|${spec.tileSize ?? 0}|${spec.fp32Mode ? 'fp32' : 'fp16'}`;
      if (triedKeys.has(key)) return;
      triedKeys.add(key);
      try {
        const res = await runValidatedAttempt(spec);
        if (res.ok) {
          winner = res;
        } else {
          failureNotes.push(`${spec.shortName}: ${res.reason}`);
        }
      } catch (err) {
        if (signal?.aborted) throw err;
        recordDevices(err?.devices);
        failureNotes.push(`${spec.shortName}: ${err instanceof Error ? err.message : String(err)}`);
      }
    };

    // Stage 1: Primary GPU (safe tile 200 prevents low-VRAM OOM on 4-6GB Windows GPUs)
    await tryAttempt({
      attemptTag: 'gpu-fast',
      shortName: '默认 GPU',
      label: `本地超分推理中（${plan.modelLabel} · 目标 ${plan.targetRes}）`,
      gpuId: null,
      tileSize: 200,
      fp32Mode: false,
    });

    // Stage 2: Ranked GPUs with FP32 safe mode (fixes Intel Arc / GTX 16xx silent black frames) or smaller tile
    if (!winner) {
      const ranked = rankVulkanDevices(Array.from(discoveredDevices.values()));
      const candidates = ranked.length > 0 ? ranked : [{ id: 0, name: 'GPU 0' }];

      for (let i = 0; i < candidates.length && !winner; i += 1) {
        const dev = candidates[i];
        if (runtime.supportsFp32) {
          await tryAttempt({
            attemptTag: `gpu-${dev.id}-fp32`,
            shortName: `GPU[${dev.id}] FP32`,
            label: `检测到显卡渲染异常，自动切换 FP32 安全模式（${dev.name}）`,
            gpuId: dev.id,
            tileSize: 128,
            fp32Mode: true,
          });
        } else {
          await tryAttempt({
            attemptTag: `gpu-${dev.id}-t64`,
            shortName: `GPU[${dev.id}] 小分块`,
            label: `检测到显卡输出异常，尝试切小分块重试（${dev.name}）`,
            gpuId: dev.id,
            tileSize: 64,
            fp32Mode: false,
          });
        }
      }
    }

    // Stage 3: Bulletproof multi-core CPU fallback (v2 runtime only)
    if (!winner && runtime.supportsCpu) {
      await tryAttempt({
        attemptTag: 'cpu-fallback',
        shortName: 'CPU 多核兜底',
        label: `显卡 Vulkan 异常，已自动切换多核 CPU 稳定超分（${plan.modelLabel} · ${plan.targetRes}）`,
        gpuId: -1,
        tileSize: 200,
        fp32Mode: false,
      });
    }

    if (!winner) {
      const gpuListText =
        discoveredDevices.size > 0
          ? Array.from(discoveredDevices.values())
              .map((d) => `[${d.id} ${d.name}]`)
              .join('、')
          : '未识别到可用 Vulkan 显卡';
      throw new Error(
        `本地超分未通过画质校验（已拦截异常黑图，未覆盖原画布）。检测设备：${gpuListText}；尝试记录：${failureNotes.slice(-3).join('；')}。请升级至最新版 Anvel 超分引擎或更新显卡驱动后重试。`
      );
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const rawOut = winner.rawOut;
    let finalW = rawOut.width;
    let finalH = rawOut.height;

    if (rawOut.width === plan.dstWidth && rawOut.height === plan.dstHeight) {
      fs.copyFileSync(winner.stageOut, outPath);
    } else {
      onProgress?.(`正在执行 Lanczos-3 超采样定标（${plan.dstWidth}×${plan.dstHeight}）…`);
      const fitted = resizeRgbaLanczos3(
        rawOut.data,
        rawOut.width,
        rawOut.height,
        plan.dstWidth,
        plan.dstHeight
      );
      encodeImageFile(outPath, {
        data: fitted,
        width: plan.dstWidth,
        height: plan.dstHeight,
        format: 'png',
      });
      finalW = plan.dstWidth;
      finalH = plan.dstHeight;
    }

    const seconds = Number(((Date.now() - t0) / 1000).toFixed(1));
    const backendLabel =
      winner.backend === 'cpu'
        ? 'CPU 稳定模式'
        : winner.backend === 'vulkan-fp32'
          ? `${winner.gpuName || 'GPU'} · FP32`
          : winner.gpuName || 'GPU';

    return {
      filePath: outPath,
      modelLabel: `本地超分 · ${plan.modelLabel} ${plan.targetRes}`,
      summary: `${plan.srcWidth}×${plan.srcHeight} → ${finalW}×${finalH}（${plan.modelLabel} · ${backendLabel} · ${seconds}s）`,
      metrics: {
        engine: 'realesrgan-ncnn-vulkan',
        runtimeVersion: runtime.runtimeVersion,
        backend: winner.backend,
        model: plan.model,
        modelLabel: plan.modelLabel,
        targetRes: plan.targetRes,
        gpu: winner.gpuName,
        srcWidth: plan.srcWidth,
        srcHeight: plan.srcHeight,
        width: finalW,
        height: finalH,
        ncnnScale: plan.ncnnScale,
        downloadedRuntime: Boolean(runtime.downloaded),
        fallbackCount: failureNotes.length,
        seconds,
      },
    };
  } finally {
    try {
      fs.rmSync(stageDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup
    }
  }
}
