import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const TAR_BLOCK_SIZE = 512;
const DEFAULT_MAX_FILES = 2000;
const DEFAULT_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]']);

/**
 * Parse a semver string like "v1.14.0" or "1.14.0-beta.1".
 */
export function parseSemver(raw) {
  const str = String(raw || '').trim().replace(/^v/i, '');
  const match = str.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/);
  if (!match) return null;
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
    prerelease: match[4] ? match[4].split('.') : [],
    raw: `${match[1]}.${match[2]}.${match[3]}${match[4] ? `-${match[4]}` : ''}`,
  };
}

/**
 * Compare two semver strings. Returns >0 if a > b, <0 if a < b, 0 if equal.
 */
export function compareSemver(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa && !pb) return 0;
  if (!pa) return -1;
  if (!pb) return 1;
  if (pa.major !== pb.major) return pa.major - pb.major;
  if (pa.minor !== pb.minor) return pa.minor - pb.minor;
  if (pa.patch !== pb.patch) return pa.patch - pb.patch;
  // Release > prerelease
  if (pa.prerelease.length === 0 && pb.prerelease.length === 0) return 0;
  if (pa.prerelease.length === 0) return 1;
  if (pb.prerelease.length === 0) return -1;
  const len = Math.max(pa.prerelease.length, pb.prerelease.length);
  for (let i = 0; i < len; i += 1) {
    const ia = pa.prerelease[i];
    const ib = pb.prerelease[i];
    if (ia === undefined) return -1;
    if (ib === undefined) return 1;
    if (ia === ib) continue;
    const na = /^\d+$/.test(ia) ? Number(ia) : null;
    const nb = /^\d+$/.test(ib) ? Number(ib) : null;
    if (na !== null && nb !== null) return na - nb;
    if (na !== null) return -1;
    if (nb !== null) return 1;
    return ia < ib ? -1 : 1;
  }
  return 0;
}

/**
 * Validate a download/manifest URL: allow https anywhere, or http ONLY on loopback.
 */
export function validateSafeHttpUrl(rawUrl) {
  const str = String(rawUrl || '').trim();
  if (!str) return null;
  let parsed;
  try {
    parsed = new URL(str);
  } catch {
    return null;
  }
  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'https:') {
    return parsed.toString();
  }
  if (protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
    return parsed.toString();
  }
  return null;
}

/**
 * Normalize a user-supplied update source into a latest.json manifest URL.
 * Accepts:
 *  - "owner/repo"
 *  - "https://github.com/owner/repo" (or with /releases or .git)
 *  - "https://.../latest.json"
 *  - "http://127.0.0.1:PORT/latest.json" (loopback for local testing)
 */
export function normalizeManifestUrl(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) return null;

  // Shorthand "owner/repo"
  const repoMatch = raw.match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?$/);
  if (repoMatch) {
    return `https://github.com/${repoMatch[1]}/${repoMatch[2]}/releases/latest/download/latest.json`;
  }

  // GitHub repository root URL -> releases/latest/download/latest.json
  const ghRepoUrl = raw.match(
    /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git|\/releases(?:\/latest)?)?\/?$/i
  );
  if (ghRepoUrl) {
    return `https://github.com/${ghRepoUrl[1]}/${ghRepoUrl[2]}/releases/latest/download/latest.json`;
  }

  return validateSafeHttpUrl(raw);
}

/**
 * Derive a GitHub releases page URL when manifest points to GitHub Releases.
 */
export function deriveReleasePageUrl(manifestUrl) {
  if (!manifestUrl) return null;
  const match = String(manifestUrl).match(
    /^https:\/\/github\.com\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/releases\//i
  );
  if (!match) return null;
  return `https://github.com/${match[1]}/${match[2]}/releases/latest`;
}

export function sha256Buffer(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

export function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function normalizeArchiveRelPath(relPath) {
  const normalized = String(relPath || '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '')
    .replace(/\/+$/, '');
  if (!normalized || normalized.includes('\0')) {
    throw new Error(`非法归档路径: ${relPath}`);
  }
  if (/^[A-Za-z]:/.test(normalized)) {
    throw new Error(`归档路径不能包含盘符: ${relPath}`);
  }
  const parts = normalized.split('/');
  for (const part of parts) {
    if (!part || part === '.' || part === '..') {
      throw new Error(`归档路径包含非法片段: ${relPath}`);
    }
  }
  return parts.join('/');
}

function splitUstarPath(relPath) {
  const buf = Buffer.from(relPath, 'utf8');
  if (buf.length <= 100) {
    return { name: relPath, prefix: '' };
  }
  // Find the rightmost '/' where prefix <= 155 bytes and name <= 100 bytes
  let splitIdx = -1;
  for (let i = relPath.length - 1; i > 0; i -= 1) {
    if (relPath[i] !== '/') continue;
    const prefixStr = relPath.slice(0, i);
    const nameStr = relPath.slice(i + 1);
    if (
      Buffer.byteLength(prefixStr, 'utf8') <= 155 &&
      Buffer.byteLength(nameStr, 'utf8') <= 100
    ) {
      splitIdx = i;
      break;
    }
  }
  if (splitIdx === -1) {
    throw new Error(`归档文件路径过长（超过 POSIX ustar 限制）: ${relPath}`);
  }
  return {
    prefix: relPath.slice(0, splitIdx),
    name: relPath.slice(splitIdx + 1),
  };
}

function writeOctalField(header, offset, length, value) {
  const maxWidth = length - 1;
  const str = Math.max(0, Math.floor(value)).toString(8).padStart(maxWidth, '0');
  header.write(str.slice(-maxWidth), offset, maxWidth, 'ascii');
  header[offset + maxWidth] = 0;
}

function buildTarHeader(relPath, size, mode = 0o644, mtimeSec = Math.floor(Date.now() / 1000)) {
  const { name, prefix } = splitUstarPath(relPath);
  const header = Buffer.alloc(TAR_BLOCK_SIZE, 0);

  header.write(name, 0, Math.min(100, Buffer.byteLength(name, 'utf8')), 'utf8');
  writeOctalField(header, 100, 8, mode & 0o777);
  writeOctalField(header, 108, 8, 0); // uid
  writeOctalField(header, 116, 8, 0); // gid
  writeOctalField(header, 124, 12, size);
  writeOctalField(header, 136, 12, mtimeSec);

  // Checksum field must be 8 ASCII spaces while calculating checksum
  header.fill(0x20, 148, 156);
  header[156] = 0x30; // '0' regular file
  header.write('ustar', 257, 5, 'ascii');
  header[262] = 0;
  header.write('00', 263, 2, 'ascii');

  if (prefix) {
    header.write(prefix, 345, Math.min(155, Buffer.byteLength(prefix, 'utf8')), 'utf8');
  }

  let checksum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    checksum += header[i];
  }
  const chkStr = checksum.toString(8).padStart(6, '0');
  header.write(chkStr, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;

  return header;
}

/**
 * Create a deterministic POSIX ustar .tar.gz buffer from a list of relative file entries or { relPath, content } objects.
 */
export function createTarGzBuffer(rootDir, entries) {
  const chunks = [];
  const seen = new Set();

  for (const entry of entries) {
    let relPath;
    let content;
    let mode = 0o644;
    let mtimeSec = 1700000000;

    if (typeof entry === 'string') {
      relPath = normalizeArchiveRelPath(entry);
      const absPath = path.resolve(rootDir, relPath);
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        throw new Error(`只能打包普通文件: ${relPath}`);
      }
      content = fs.readFileSync(absPath);
      mode = (stat.mode & 0o111) ? 0o755 : 0o644;
      mtimeSec = Math.floor(stat.mtimeMs / 1000);
    } else if (entry && typeof entry === 'object' && entry.relPath && entry.content !== undefined) {
      relPath = normalizeArchiveRelPath(entry.relPath);
      content = Buffer.isBuffer(entry.content)
        ? entry.content
        : Buffer.from(String(entry.content), 'utf8');
      mode = typeof entry.mode === 'number' ? entry.mode : 0o644;
      mtimeSec = typeof entry.mtimeSec === 'number' ? entry.mtimeSec : Math.floor(Date.now() / 1000);
    } else {
      throw new Error('无效的归档文件项');
    }

    if (seen.has(relPath)) continue;
    seen.add(relPath);

    chunks.push(buildTarHeader(relPath, content.length, mode, mtimeSec));
    if (content.length > 0) {
      chunks.push(content);
      const remainder = content.length % TAR_BLOCK_SIZE;
      if (remainder !== 0) {
        chunks.push(Buffer.alloc(TAR_BLOCK_SIZE - remainder, 0));
      }
    }
  }

  // Two zero blocks mark EOF in tar
  chunks.push(Buffer.alloc(TAR_BLOCK_SIZE * 2, 0));
  const tarBuffer = Buffer.concat(chunks);
  return zlib.gzipSync(tarBuffer, { level: 9 });
}

function readCString(buf, start, length) {
  const slice = buf.subarray(start, start + length);
  const zeroIdx = slice.indexOf(0);
  return (zeroIdx === -1 ? slice : slice.subarray(0, zeroIdx)).toString('utf8');
}

function parseOctalField(buf, start, length) {
  const raw = readCString(buf, start, length).trim();
  if (!raw) return 0;
  const val = Number.parseInt(raw, 8);
  if (!Number.isFinite(val) || val < 0) {
    throw new Error(`损坏的 tar 八进制字段: ${raw}`);
  }
  return val;
}

function isZeroBlock(buf, offset) {
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    if (buf[offset + i] !== 0) return false;
  }
  return true;
}

function verifyTarChecksum(buf, offset) {
  const stored = parseOctalField(buf, offset + 148, 8);
  let sum = 0;
  for (let i = 0; i < TAR_BLOCK_SIZE; i += 1) {
    if (i >= 148 && i < 156) {
      sum += 0x20;
    } else {
      sum += buf[offset + i];
    }
  }
  return sum === stored;
}

/**
 * Safely extract a POSIX ustar .tar.gz buffer into targetDir.
 * Rejects path traversal, absolute paths, symlinks, hardlinks, and archive bombs.
 */
export function extractTarGzToDir(
  gzBuffer,
  targetDir,
  { maxFiles = DEFAULT_MAX_FILES, maxTotalBytes = DEFAULT_MAX_TOTAL_BYTES } = {}
) {
  if (!Buffer.isBuffer(gzBuffer) || gzBuffer.length === 0) {
    throw new Error('更新包内容为空');
  }
  const tarBuffer = zlib.gunzipSync(gzBuffer, {
    maxOutputLength: maxTotalBytes + 4 * 1024 * 1024,
  });

  const resolvedTarget = path.resolve(targetDir);
  fs.mkdirSync(resolvedTarget, { recursive: true });

  const extractedFiles = [];
  let totalBytes = 0;
  let offset = 0;

  while (offset + TAR_BLOCK_SIZE <= tarBuffer.length) {
    if (isZeroBlock(tarBuffer, offset)) {
      break;
    }
    if (!verifyTarChecksum(tarBuffer, offset)) {
      throw new Error('更新包 tar 头部校验和无效，可能已损坏');
    }

    const namePart = readCString(tarBuffer, offset, 100);
    const mode = parseOctalField(tarBuffer, offset + 100, 8);
    const size = parseOctalField(tarBuffer, offset + 124, 12);
    const typeFlag = String.fromCharCode(tarBuffer[offset + 156]);
    const prefixPart = readCString(tarBuffer, offset + 345, 155);

    const dataStart = offset + TAR_BLOCK_SIZE;
    const dataEnd = dataStart + size;
    if (dataEnd > tarBuffer.length) {
      throw new Error('更新包内容截断，文件不完整');
    }
    const paddedSize = Math.ceil(size / TAR_BLOCK_SIZE) * TAR_BLOCK_SIZE;
    offset = dataStart + paddedSize;

    // Skip PAX extended header metadata blocks safely
    if (typeFlag === 'x' || typeFlag === 'g') {
      continue;
    }

    const rawPath = prefixPart ? `${prefixPart}/${namePart}` : namePart;

    if (typeFlag === '5') {
      // Directory entry
      if (!rawPath || rawPath === '.' || rawPath === './') continue;
      const cleanDir = normalizeArchiveRelPath(rawPath);
      const destDir = path.resolve(resolvedTarget, cleanDir);
      if (destDir !== resolvedTarget && !destDir.startsWith(`${resolvedTarget}${path.sep}`)) {
        throw new Error(`检测到越界目录路径: ${rawPath}`);
      }
      fs.mkdirSync(destDir, { recursive: true });
      continue;
    }

    if (typeFlag !== '0' && typeFlag !== '\0') {
      throw new Error(`更新包包含不支持的条目类型 (${typeFlag}): ${rawPath}`);
    }

    if (extractedFiles.length >= maxFiles) {
      throw new Error(`更新包文件数量超出安全上限 (${maxFiles})`);
    }
    totalBytes += size;
    if (totalBytes > maxTotalBytes) {
      throw new Error(`更新包解压体积超出安全上限 (${Math.round(maxTotalBytes / 1024 / 1024)}MB)`);
    }

    const cleanRel = normalizeArchiveRelPath(rawPath);
    const destPath = path.resolve(resolvedTarget, cleanRel);
    if (!destPath.startsWith(`${resolvedTarget}${path.sep}`)) {
      throw new Error(`检测到越界文件路径: ${rawPath}`);
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const fileData = tarBuffer.subarray(dataStart, dataEnd);
    fs.writeFileSync(destPath, fileData);
    if (process.platform !== 'win32' && (mode & 0o111)) {
      try {
        fs.chmodSync(destPath, 0o755);
      } catch {
        // ignore chmod errors on restricted FS
      }
    }
    extractedFiles.push(cleanRel);
  }

  return {
    files: extractedFiles,
    totalBytes,
  };
}
