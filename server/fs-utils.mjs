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

export function isReadablePermissionError(err) {
  const code = err?.code;
  if (code === 'EACCES' || code === 'EPERM') {
    return `目录读写权限受限（${code}）：请检查 macOS「系统设置 → 隐私与安全性 → 文件与文件夹」是否允许访问「文稿」目录，或切换其他工作目录。`;
  }
  return null;
}

export function atomicWriteJson(filePath, data) {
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
      if (
        err &&
        (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES') &&
        attempt < 4
      ) {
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

export function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}
