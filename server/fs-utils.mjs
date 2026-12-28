import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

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

export function createHttpError(message, statusCode = 400) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function isReadablePermissionError(err, platform = process.platform) {
  const code = err?.code;
  if (code !== 'EACCES' && code !== 'EPERM' && code !== 'EBUSY') {
    return null;
  }

  if (platform === 'win32') {
    if (code === 'EBUSY') {
      return '文件或文件夹正被其他程序占用（EBUSY）：请先关闭占用该目录的资源管理器窗口、图片预览或同步工具（如 OneDrive），然后重试。';
    }
    return `目录访问或移动受限（${code}）：可能是文件正被其他程序/杀毒软件占用，或 Windows「安全中心 → 病毒和威胁防护 → 勒索软件防护（受控文件夹访问）」限制了当前目录写入；请关闭占用窗口、放行 Anvel，或在「设置 → 通用」切换到其他磁盘目录。`;
  }

  if (platform === 'darwin') {
    if (code === 'EBUSY') {
      return '文件或文件夹正被其他程序占用（EBUSY），请稍后重试。';
    }
    return `目录读写权限受限（${code}）：请检查 macOS「系统设置 → 隐私与安全性 → 文件与文件夹」是否允许访问「文稿」目录，或在「设置 → 通用」切换其他工作目录。`;
  }

  if (code === 'EBUSY') {
    return '文件或文件夹正被其他程序占用（EBUSY），请稍后重试。';
  }
  return `目录读写权限受限（${code}）：请检查当前用户对该目录的读写权限，或在「设置 → 通用」切换其他工作目录。`;
}

const RETRYABLE_FS_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']);

/**
 * Recursively clear read-only mode bits on files & directories (no elevated privileges needed for user-owned files).
 * On Windows, FILE_ATTRIBUTE_READONLY commonly causes EPERM during fs.renameSync / fs.rmSync.
 */
export function clearReadOnlyRecursive(targetPath) {
  try {
    const lst = fs.lstatSync(targetPath);
    if (lst.isSymbolicLink()) return;
    if (lst.isDirectory()) {
      try {
        fs.chmodSync(targetPath, 0o777);
      } catch {
        // ignore chmod failures
      }
      let entries = [];
      try {
        entries = fs.readdirSync(targetPath, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        clearReadOnlyRecursive(path.join(targetPath, entry.name));
      }
    } else {
      try {
        fs.chmodSync(targetPath, 0o666);
      } catch {
        // ignore chmod failures
      }
    }
  } catch {
    // ignore missing or unreadable path
  }
}

export function renameDirWithRetrySync(
  srcAbs,
  destAbs,
  { maxAttempts = 5, renameImpl = fs.renameSync } = {}
) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      renameImpl(srcAbs, destAbs);
      return;
    } catch (err) {
      lastErr = err;
      if (err && RETRYABLE_FS_CODES.has(err.code) && attempt < maxAttempts - 1) {
        if (attempt === 0) {
          clearReadOnlyRecursive(srcAbs);
        }
        syncSleepMs(30 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

export function removeDirSafeSync(targetAbs, { maxAttempts = 5 } = {}) {
  let lastErr = null;
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      fs.rmSync(targetAbs, { recursive: true, force: true, maxRetries: 4, retryDelay: 40 });
      if (!fs.existsSync(targetAbs)) return;
    } catch (err) {
      lastErr = err;
      if (err && RETRYABLE_FS_CODES.has(err.code) && attempt < maxAttempts - 1) {
        clearReadOnlyRecursive(targetAbs);
        syncSleepMs(40 * (attempt + 1));
        continue;
      }
      throw err;
    }
  }
  if (fs.existsSync(targetAbs) && lastErr) {
    throw lastErr;
  }
}

function isDirEffectivelyEmpty(dirAbs) {
  try {
    const entries = fs.readdirSync(dirAbs);
    return entries.length === 0;
  } catch {
    return false;
  }
}

/**
 * Windows-bulletproof directory move requiring ZERO elevated permissions:
 * 1) Fast atomic rename with short backoff + read-only bit clearing.
 * 2) On EXDEV or persistent Windows directory-handle EPERM/EBUSY/EACCES,
 *    falls back to non-elevated copy -> integrity verify -> safe source cleanup.
 */
export function moveDirSafeSync(
  srcAbs,
  destAbs,
  { renameImpl = fs.renameSync, requiredFiles = [] } = {}
) {
  let renameErr = null;
  try {
    renameDirWithRetrySync(srcAbs, destAbs, { renameImpl });
    return { method: 'rename' };
  } catch (err) {
    renameErr = err;
    const canFallbackToCopy =
      err && (err.code === 'EXDEV' || RETRYABLE_FS_CODES.has(err.code));
    if (!canFallbackToCopy) {
      throw err;
    }
  }

  // Fallback: copy -> verify -> remove source (works on Windows even when directory rename is blocked by Explorer/AV/Indexer)
  try {
    if (fs.existsSync(destAbs)) {
      removeDirSafeSync(destAbs);
    }
    fs.cpSync(srcAbs, destAbs, { recursive: true, preserveTimestamps: true });
    clearReadOnlyRecursive(destAbs);

    if (!fs.existsSync(destAbs) || !fs.statSync(destAbs).isDirectory()) {
      throw createHttpError('移动文件夹失败：目标目录未成功写入', 500);
    }
    for (const relFile of requiredFiles) {
      if (
        fs.existsSync(path.join(srcAbs, relFile)) &&
        !fs.existsSync(path.join(destAbs, relFile))
      ) {
        throw createHttpError(`移动文件夹校验失败：缺少 ${relFile}`, 500);
      }
    }
  } catch (copyErr) {
    // Roll back any partial destination copy so user never loses or duplicates data
    try {
      if (fs.existsSync(destAbs)) removeDirSafeSync(destAbs);
    } catch {
      // ignore rollback cleanup failure
    }
    throw copyErr || renameErr;
  }

  try {
    removeDirSafeSync(srcAbs);
    return { method: 'copy-remove' };
  } catch (rmErr) {
    // If all inner files were safely deleted and only an empty Windows directory handle remains locked,
    // hide the empty stub so it doesn't show up as a ghost folder and retry cleanup asynchronously.
    if (fs.existsSync(srcAbs) && isDirEffectivelyEmpty(srcAbs)) {
      const hiddenStub = path.join(
        path.dirname(srcAbs),
        `.anvel-moved-${crypto.randomUUID().slice(0, 8)}`
      );
      try {
        renameImpl(srcAbs, hiddenStub);
        const timer = setTimeout(() => {
          try {
            removeDirSafeSync(hiddenStub, { maxAttempts: 3 });
          } catch {
            // best-effort background cleanup
          }
        }, 1500);
        timer.unref?.();
        return { method: 'copy-remove-deferred' };
      } catch {
        // Could not hide empty stub; fall through to rollback so we never leave a duplicate folder
      }
    }

    // Roll back destination copy so we never leave duplicate boards/folders behind
    try {
      if (fs.existsSync(destAbs)) removeDirSafeSync(destAbs);
    } catch {
      // ignore rollback failure
    }
    throw rmErr;
  }
}

export function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const serialized = JSON.stringify(data, null, 2);
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf8');

  let lastErr = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      fs.renameSync(tmpPath, filePath);
      return;
    } catch (err) {
      lastErr = err;
      if (
        err &&
        RETRYABLE_FS_CODES.has(err.code) &&
        attempt < 4
      ) {
        if (attempt === 0) {
          try {
            if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o666);
          } catch {
            // ignore chmod failure
          }
        }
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

  // Last-resort fallback on Windows when rename-over-existing is blocked by AV/OneDrive handle
  if (lastErr && RETRYABLE_FS_CODES.has(lastErr.code)) {
    try {
      if (fs.existsSync(filePath)) fs.chmodSync(filePath, 0o666);
    } catch {
      // ignore chmod failure
    }
    try {
      fs.writeFileSync(filePath, serialized, 'utf8');
      return;
    } catch (directErr) {
      throw directErr;
    }
  }

  throw lastErr;
}

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}
