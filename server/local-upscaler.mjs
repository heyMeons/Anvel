import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { getPointerFilePath } from './config-store.mjs';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';

export const REALESRGAN_VERSION = '0.2.5.0';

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
    return { ready: false, runtimeDir, binPath: null, modelsDir: null };
  }
  const binPath = path.join(runtimeDir, spec.binaryName);
  const modelsDir = path.join(runtimeDir, 'models');
  if (!isFileSafe(binPath)) {
    return { ready: false, runtimeDir, binPath, modelsDir };
  }
  if (platform === 'win32' && !isFileSafe(path.join(runtimeDir, 'vcomp140.dll'))) {
    return { ready: false, runtimeDir, binPath, modelsDir };
  }
  for (const rel of REQUIRED_MODEL_FILES) {
    if (!isFileSafe(path.join(modelsDir, rel))) {
      return { ready: false, runtimeDir, binPath, modelsDir };
    }
  }
  return { ready: true, runtimeDir, binPath, modelsDir };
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

  // Locate End of Central Directory (EOCD: 0x06054b50)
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
      'User-Agent': 'Anvel-LocalUpscaler/1.0',
    },
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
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
    if (now - lastReportMs >= 160) {
      lastReportMs = now;
      onDownloadProgress?.(loaded, contentLength);
    }
  }

  onDownloadProgress?.(loaded, contentLength || loaded);
  return Buffer.concat(chunks, loaded);
}

/**
 * Ensure the MIT-licensed Real-ESRGAN NCNN Vulkan binary & models are cached locally.
 * Downloads once (~43-49 MB) on first use with cryptographic SHA-256 verification, then runs 100% offline.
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

  const spec = getPlatformAssetSpec(platform);
  const targetDir = existing.runtimeDir;
  const resolvedUrl =
    (typeof downloadUrl === 'string' && downloadUrl.trim()) ||
    process.env.ANVEL_UPSCALE_DOWNLOAD_URL?.trim() ||
    spec.url;
  const shouldVerifySha = !skipShaVerify && resolvedUrl === spec.url;

  const inflightKey = `${platform}::${targetDir}`;
  if (inflightDownloads.has(inflightKey)) {
    onProgress?.('正在等待首次超分引擎下载完成…');
    return inflightDownloads.get(inflightKey);
  }

  const promise = (async () => {
    checkAbort(signal);
    const parentDir = path.dirname(targetDir);
    fs.mkdirSync(parentDir, { recursive: true });
    const stagingDir = path.join(parentDir, `.realesrgan-stage-${process.pid}-${crypto.randomUUID()}`);

    try {
      onProgress?.(`首次使用：正在自动下载本地超分模型（约 ${spec.sizeMB} MB，仅下载一次）…`);
      let zipBuf;
      try {
        zipBuf = await downloadBufferWithProgress(resolvedUrl, {
          signal,
          onDownloadProgress: (loaded, total) => {
            const loadedMB = (loaded / (1024 * 1024)).toFixed(1);
            if (total > 0) {
              const totalMB = (total / (1024 * 1024)).toFixed(1);
              const pct = Math.min(99, Math.round((loaded / total) * 100));
              onProgress?.(
                `首次使用：正在下载本地超分模型（${loadedMB}/${totalMB} MB · ${pct}%，仅下载一次）…`
              );
            } else {
              onProgress?.(`首次使用：正在下载本地超分模型（已下载 ${loadedMB} MB）…`);
            }
          },
        });
      } catch (err) {
        if (signal?.aborted) throw new Error('本地超分任务已取消');
        throw new Error(
          `首次下载本地 Real-ESRGAN 超分模型失败（${err instanceof Error ? err.message : String(err)}）。请检查网络或代理后重试；下载一次后即可永久离线使用。`
        );
      }

      checkAbort(signal);

      if (shouldVerifySha) {
        onProgress?.('正在校验本地超分模型完整性（SHA-256）…');
        const actualSha = crypto.createHash('sha256').update(zipBuf).digest('hex');
        if (actualSha !== spec.sha256) {
          throw new Error(
            `本地超分引擎 SHA-256 校验失败（期望 ${spec.sha256.slice(0, 12)}…，实得 ${actualSha.slice(0, 12)}…），请稍后重试`
          );
        }
      }

      onProgress?.('正在解压并初始化本地 GPU 超分引擎…');
      extractZipBufferToDir(zipBuf, stagingDir);

      // Ensure executable bit on POSIX
      if (platform !== 'win32') {
        const stagedBin = path.join(stagingDir, spec.binaryName);
        if (isFileSafe(stagedBin)) {
          fs.chmodSync(stagedBin, 0o755);
        }
      }

      // Flatten if archive ever wrapped files inside a single top-level folder
      let sourceDir = stagingDir;
      if (!isFileSafe(path.join(stagingDir, spec.binaryName))) {
        const children = fs.readdirSync(stagingDir, { withFileTypes: true }).filter((d) => d.isDirectory());
        if (children.length === 1 && isFileSafe(path.join(stagingDir, children[0].name, spec.binaryName))) {
          sourceDir = path.join(stagingDir, children[0].name);
        }
      }

      safeMoveDir(sourceDir, targetDir);
      if (sourceDir !== stagingDir) {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      }

      const installed = getInstalledRealEsrganRuntime(targetDir, platform);
      if (!installed.ready) {
        throw new Error('本地超分引擎解压后缺少必需的可执行文件或模型权重');
      }
      return { ...installed, downloaded: true };
    } catch (err) {
      try {
        fs.rmSync(stagingDir, { recursive: true, force: true });
      } catch {
        // ignore cleanup
      }
      throw err;
    } finally {
      inflightDownloads.delete(inflightKey);
    }
  })();

  inflightDownloads.set(inflightKey, promise);
  return promise;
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
 * Supports crisp supersampled downscaling (e.g. 4096 -> 2048) with zero moire.
 */
export function resizeRgbaLanczos3(srcData, srcW, srcH, dstW, dstH) {
  if (srcW === dstW && srcH === dstH) {
    return new Uint8Array(srcData);
  }
  const hTable = buildLanczosTable(srcW, dstW, 3);
  const vTable = buildLanczosTable(srcH, dstH, 3);

  // Pass 1: Horizontal (srcW x srcH -> dstW x srcH, Float32 RGBA)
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

  // Pass 2: Vertical (dstW x srcH -> dstW x dstH, Uint8 RGBA)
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
          const gpuMatch = line.match(/^\[0\s+([^\]]+)\]/);
          if (gpuMatch) {
            gpuName = gpuMatch[1].trim();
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
      if (code !== 0) {
        const snippet = (stderrBuf || stdoutBuf)
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(-4)
          .join(' | ');
        const hint = /vkCreateInstance|vulkan|gpu/i.test(snippet)
          ? '（当前显卡驱动未启用 Vulkan 或显存不足，请检查显卡驱动后重试）'
          : '';
        finish(
          new Error(`本地超分推理退出异常（exit ${code}）${hint}${snippet ? `：${snippet}` : ''}`)
        );
        return;
      }
      finish(null, { gpuName, stdout: stdoutBuf, stderr: stderrBuf });
    });
  });
}

function readPngDimensions(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const hdr = Buffer.alloc(24);
      const read = fs.readSync(fd, hdr, 0, 24, 0);
      if (
        read === 24 &&
        hdr[0] === 0x89 &&
        hdr[1] === 0x50 &&
        hdr[2] === 0x4e &&
        hdr[3] === 0x47 &&
        hdr.toString('ascii', 12, 16) === 'IHDR'
      ) {
        return { width: hdr.readUInt32BE(16), height: hdr.readUInt32BE(20) };
      }
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    // fall through to full decode
  }
  return null;
}

/**
 * Run local neural super-resolution via MIT-licensed Real-ESRGAN NCNN Vulkan
 * and fit cleanly to exact 2K (2048px) or 4K (4096px) lossless PNG.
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

  // Step 1: Ensure MIT Real-ESRGAN binary & models are cached locally
  const runtime = await ensureRealEsrganRuntime({
    runtimeDir,
    downloadUrl,
    skipShaVerify,
    signal,
    onProgress,
  });
  checkAbort(signal);

  // Step 2: Decode input dimensions and plan exact 2K / 4K geometry
  onProgress?.('正在解析原图尺寸并规划超分参数…');
  const srcImg = decodeImageFile(inputPath);
  checkAbort(signal);

  const plan = computeUpscalePlan({
    srcWidth: srcImg.width,
    srcHeight: srcImg.height,
    targetRes,
    model,
  });

  // Stage in ASCII-only temp dir so Windows non-ASCII project paths never break native C++ I/O
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'anvel-sr-'));
  const stageIn = path.join(stageDir, 'in.png');
  const stageOut = path.join(stageDir, 'out.png');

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

    let detectedGpu = null;
    onProgress?.(`本地超分推理中（${plan.modelLabel} · 目标 ${plan.targetRes}）… 0%`);
    const procRes = await spawnRealEsrganProcess({
      binPath: runtime.binPath,
      runtimeDir: runtime.runtimeDir,
      inputPath: stageIn,
      outputPath: stageOut,
      model: plan.model,
      scale: plan.ncnnScale,
      signal,
      onGpuDetected: (gpu) => {
        detectedGpu = gpu;
      },
      onPercent: (pct) => {
        onProgress?.(`本地超分推理中（${plan.modelLabel} · 目标 ${plan.targetRes}）… ${pct}%`);
      },
    });
    detectedGpu = procRes.gpuName || detectedGpu;
    checkAbort(signal);

    if (!isFileSafe(stageOut)) {
      throw new Error('本地超分推理已完成但未生成输出图片');
    }

    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    const headerDims = readPngDimensions(stageOut);
    let finalW = headerDims?.width || 0;
    let finalH = headerDims?.height || 0;

    if (finalW === plan.dstWidth && finalH === plan.dstHeight) {
      fs.copyFileSync(stageOut, outPath);
    } else {
      const rawOut = decodeImageFile(stageOut);
      checkAbort(signal);
      if (rawOut.width === plan.dstWidth && rawOut.height === plan.dstHeight) {
        fs.copyFileSync(stageOut, outPath);
        finalW = rawOut.width;
        finalH = rawOut.height;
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
    }

    const seconds = Number(((Date.now() - t0) / 1000).toFixed(1));
    return {
      filePath: outPath,
      modelLabel: `本地超分 · ${plan.modelLabel} ${plan.targetRes}`,
      summary: `${plan.srcWidth}×${plan.srcHeight} → ${finalW}×${finalH}（${plan.modelLabel}${detectedGpu ? ` · ${detectedGpu}` : ''} · ${seconds}s）`,
      metrics: {
        engine: 'realesrgan-ncnn-vulkan',
        model: plan.model,
        modelLabel: plan.modelLabel,
        targetRes: plan.targetRes,
        gpu: detectedGpu,
        srcWidth: plan.srcWidth,
        srcHeight: plan.srcHeight,
        width: finalW,
        height: finalH,
        ncnnScale: plan.ncnnScale,
        downloadedRuntime: Boolean(runtime.downloaded),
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
