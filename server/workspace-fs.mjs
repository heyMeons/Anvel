import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  atomicWriteJson,
  createHttpError,
  moveDirSafeSync,
  readJsonSafe,
  removeDirSafeSync,
  renameDirWithRetrySync,
} from './fs-utils.mjs';
import {
  BoardStorage,
  CANVAS_FILENAME,
  isValidImageFile,
  listBoardImages,
  readBoardAsset,
} from './storage.mjs';

const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;
const REGISTRY_FILENAME = 'projects.json';
export const FOLDER_META_FILENAME = '.meon-folder.json';

export function sanitizeSegmentName(rawName, fallback = '未命名') {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 64);
  const base = cleaned || fallback;
  return WIN_RESERVED_RE.test(base) ? `proj-${base}` : base;
}

export function normalizeRelPath(rawRel) {
  if (rawRel === null || rawRel === undefined || rawRel === '') return '';
  if (typeof rawRel !== 'string') {
    throw createHttpError('目录路径必须为字符串', 400);
  }
  const trimmed = rawRel.trim();
  if (!trimmed) return '';
  if (trimmed.includes('\0')) {
    throw createHttpError('非法目录路径', 400);
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('\\') || /^[a-zA-Z]:/.test(trimmed)) {
    throw createHttpError('仅允许项目内的相对路径', 400);
  }
  const posix = trimmed.replace(/\\/g, '/').replace(/\/+$/g, '');
  if (!posix) return '';
  const parts = posix.split('/');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.')) {
      throw createHttpError('非法路径段', 400);
    }
  }
  return parts.join('/');
}

export function getParentRelPath(relPath) {
  const norm = normalizeRelPath(relPath);
  if (!norm) return '';
  const idx = norm.lastIndexOf('/');
  return idx >= 0 ? norm.slice(0, idx) : '';
}

function canonicalForCompare(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInsideDir(parentDir, targetPath) {
  const parent = path.resolve(parentDir);
  const target = path.resolve(targetPath);
  if (target === parent) return false;
  const rel = path.relative(parent, target);
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}

function safeRealpathSync(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return path.resolve(targetPath);
  }
}

function moveDirSync(srcAbs, destAbs) {
  const requiredFiles = isBoardDir(srcAbs) ? [CANVAS_FILENAME] : [];
  return moveDirSafeSync(srcAbs, destAbs, { requiredFiles });
}

function isRealDirectory(dirPath) {
  try {
    if (!fs.existsSync(dirPath)) return false;
    const lst = fs.lstatSync(dirPath);
    if (lst.isSymbolicLink()) return false;
    return fs.statSync(dirPath).isDirectory();
  } catch {
    return false;
  }
}

export function isBoardDir(absDir) {
  try {
    const canvasPath = path.join(absDir, CANVAS_FILENAME);
    return fs.existsSync(canvasPath) && fs.statSync(canvasPath).isFile();
  } catch {
    return false;
  }
}

function listLooseImagesInDir(absDir) {
  let entries = [];
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch {
    return [];
  }
  const imgs = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isFile()) continue;
    const full = path.join(absDir, entry.name);
    if (!isValidImageFile(full)) continue;
    try {
      const st = fs.statSync(full);
      imgs.push({ file: entry.name, mtimeMs: st.mtimeMs });
    } catch {
      // ignore
    }
  }
  imgs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return imgs;
}

function resolveBoardCoverFile(absDir, canvasDoc = null) {
  const doc = canvasDoc ?? readJsonSafe(path.join(absDir, CANVAS_FILENAME), null);
  if (typeof doc?.coverFile === 'string' && doc.coverFile.trim()) {
    const picked = readBoardAsset(absDir, doc.coverFile);
    if (picked) return picked.file;
  }
  const images = listBoardImages(absDir);
  return images[0]?.file || null;
}

function readFolderMeta(absDir) {
  const raw = readJsonSafe(path.join(absDir, FOLDER_META_FILENAME), null);
  return raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null;
}

function writeFolderMeta(absDir, meta) {
  const payload = {
    version: 2,
    ...(meta || {}),
    updatedAt: new Date().toISOString(),
  };
  delete payload.cover;
  atomicWriteJson(path.join(absDir, FOLDER_META_FILENAME), payload);
}

function readRawFolderCoverBoardNames(meta) {
  const result = [];
  const seen = new Set();
  const pushName = (raw) => {
    if (typeof raw !== 'string') return;
    const trimmed = raw.trim();
    if (!trimmed) return;
    let normSub;
    try {
      normSub = normalizeRelPath(trimmed);
    } catch {
      return;
    }
    if (!normSub || seen.has(normSub)) return;
    seen.add(normSub);
    result.push(normSub);
  };

  if (Array.isArray(meta?.coverBoards)) {
    for (const item of meta.coverBoards) {
      pushName(item);
      if (result.length >= 3) break;
    }
  } else if (meta?.cover && typeof meta.cover === 'object') {
    pushName(meta.cover.board);
  }
  return result;
}

function readBoardDisplayName(boardAbs, fallbackName) {
  const doc = readJsonSafe(path.join(boardAbs, CANVAS_FILENAME), null);
  if (typeof doc?.name === 'string' && doc.name.trim()) {
    return doc.name.trim();
  }
  return fallbackName;
}

function resolveBoardUpdatedAtMs(boardAbs, canvasDoc = null, latestImageMtimeMs = 0) {
  let updatedMs = Number.isFinite(latestImageMtimeMs) ? latestImageMtimeMs : 0;
  try {
    const dirMs = fs.statSync(boardAbs).mtimeMs;
    if (dirMs > updatedMs) updatedMs = dirMs;
  } catch {
    // ignore
  }
  const doc = canvasDoc ?? readJsonSafe(path.join(boardAbs, CANVAS_FILENAME), null);
  if (typeof doc?.updatedAt === 'string' && doc.updatedAt) {
    const parsed = Date.parse(doc.updatedAt);
    if (Number.isFinite(parsed) && parsed > updatedMs) {
      updatedMs = parsed;
    }
  }
  return updatedMs;
}

function resolveFolderExplicitCoverBoards(absDir, relPath, formatAssetUrl, maxCount = 3) {
  if (maxCount <= 0) return [];
  const meta = readFolderMeta(absDir);
  const rawNames = readRawFolderCoverBoardNames(meta);
  if (rawNames.length === 0) return [];

  const resolved = [];
  const seen = new Set();
  for (const normSub of rawNames) {
    if (resolved.length >= maxCount || seen.has(normSub)) continue;
    const boardAbs = path.resolve(absDir, ...normSub.split('/'));
    if (!isInsideDir(absDir, boardAbs) || !isRealDirectory(boardAbs) || !isBoardDir(boardAbs)) {
      continue;
    }
    const boardRel = relPath ? `${relPath}/${normSub}` : normSub;
    const canvasDoc = readJsonSafe(path.join(boardAbs, CANVAS_FILENAME), null);
    const coverFile = resolveBoardCoverFile(boardAbs, canvasDoc);
    if (!coverFile) continue;

    seen.add(normSub);
    resolved.push({
      boardSubPath: normSub,
      boardPath: boardRel,
      name: readBoardDisplayName(boardAbs, path.basename(boardAbs)),
      file: coverFile,
      url: typeof formatAssetUrl === 'function' ? formatAssetUrl(boardRel, coverFile) : null,
    });
  }
  return resolved;
}

function scanFolderCandidatePreviews(absDir, relPath, formatAssetUrl, depth = 0) {
  const candidates = [];
  if (depth > 4) return candidates;

  let entries = [];
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch {
    return candidates;
  }

  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    const childAbs = path.join(absDir, entry.name);
    try {
      if (fs.lstatSync(childAbs).isSymbolicLink()) continue;
    } catch {
      continue;
    }
    const childRel = relPath ? `${relPath}/${entry.name}` : entry.name;
    if (isBoardDir(childAbs)) {
      const canvasDoc = readJsonSafe(path.join(childAbs, CANVAS_FILENAME), null);
      const images = listBoardImages(childAbs);
      const coverFile = resolveBoardCoverFile(childAbs, canvasDoc);
      const latestImgMs = images[0]?.mtimeMs || 0;
      const updatedAtMs = resolveBoardUpdatedAtMs(childAbs, canvasDoc, latestImgMs);
      candidates.push({
        kind: 'board',
        path: childRel,
        name: readBoardDisplayName(childAbs, entry.name),
        coverUrl:
          coverFile && typeof formatAssetUrl === 'function'
            ? formatAssetUrl(childRel, coverFile)
            : null,
        updatedAtMs,
        direct: depth === 0,
      });
    } else {
      const nested = scanFolderCandidatePreviews(childAbs, childRel, formatAssetUrl, depth + 1);
      for (const item of nested) candidates.push(item);
    }
  }

  if (typeof formatAssetUrl === 'function') {
    const loose = listLooseImagesInDir(absDir);
    for (const img of loose) {
      candidates.push({
        kind: 'image',
        path: relPath ? `${relPath}/${img.file}` : img.file,
        name: img.file,
        coverUrl: formatAssetUrl(relPath, img.file),
        updatedAtMs: img.mtimeMs || 0,
        direct: depth === 0,
      });
    }
  }

  return candidates;
}

function collectFolderPreviews(absDir, relPath, formatAssetUrl, maxCount = 3) {
  if (maxCount <= 0) {
    return { coverPreviews: [], previewUrls: [], explicitCovers: [] };
  }

  const explicitCovers = resolveFolderExplicitCoverBoards(absDir, relPath, formatAssetUrl, maxCount);
  const coverPreviews = [];
  const usedPaths = new Set();
  const usedUrls = new Set();

  for (const cov of explicitCovers) {
    if (coverPreviews.length >= maxCount) break;
    usedPaths.add(cov.boardPath);
    if (cov.url) usedUrls.add(cov.url);
    coverPreviews.push({
      kind: 'board',
      path: cov.boardPath,
      name: cov.name,
      coverUrl: cov.url,
      isPinnedCover: true,
    });
  }

  if (coverPreviews.length < maxCount) {
    const candidates = scanFolderCandidatePreviews(absDir, relPath, formatAssetUrl, 0);
    candidates.sort((a, b) => b.updatedAtMs - a.updatedAtMs);

    // First fill remaining slots with newest visual covers (boards or loose images)
    for (const cand of candidates) {
      if (coverPreviews.length >= maxCount) break;
      if (!cand.coverUrl) continue;
      if (usedPaths.has(cand.path) || usedUrls.has(cand.coverUrl)) continue;
      usedPaths.add(cand.path);
      usedUrls.add(cand.coverUrl);
      coverPreviews.push({
        kind: cand.kind,
        path: cand.path,
        name: cand.name,
        coverUrl: cand.coverUrl,
        isPinnedCover: false,
      });
    }

    // If fewer than maxCount visual items exist, fill remaining slots with direct empty boards
    if (coverPreviews.length < maxCount) {
      for (const cand of candidates) {
        if (coverPreviews.length >= maxCount) break;
        if (cand.kind !== 'board' || cand.coverUrl || !cand.direct) continue;
        if (usedPaths.has(cand.path)) continue;
        usedPaths.add(cand.path);
        coverPreviews.push({
          kind: 'board',
          path: cand.path,
          name: cand.name,
          coverUrl: null,
          isPinnedCover: false,
        });
      }
    }
  }

  const previewUrls = coverPreviews.map((p) => p.coverUrl).filter(Boolean).slice(0, maxCount);
  return { coverPreviews: coverPreviews.slice(0, maxCount), previewUrls, explicitCovers };
}

export class WorkspaceFs {
  constructor(configStore) {
    this.configStore = configStore;
  }

  get workspaceDir() {
    return this.configStore.workspaceDir;
  }

  get registryPath() {
    return path.join(this.workspaceDir, REGISTRY_FILENAME);
  }

  ensureWorkspaceDir() {
    fs.mkdirSync(this.workspaceDir, { recursive: true });
  }

  #readRawRegistry() {
    const exists = fs.existsSync(this.registryPath);
    if (!exists) return { exists: false, roots: [] };
    const raw = readJsonSafe(this.registryPath, null);
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.roots)) {
      return { exists: true, roots: [] };
    }
    const roots = raw.roots.filter(
      (r) =>
        r &&
        typeof r === 'object' &&
        typeof r.id === 'string' &&
        r.id.trim() &&
        !r.id.includes('/') &&
        typeof r.dirPath === 'string' &&
        r.dirPath.trim()
    );
    return { exists: true, roots };
  }

  #saveRegistry(roots) {
    this.ensureWorkspaceDir();
    atomicWriteJson(this.registryPath, {
      version: 1,
      roots,
    });
  }

  #loadValidRoots() {
    const { exists, roots } = this.#readRawRegistry();
    const valid = roots.filter((r) => isRealDirectory(r.dirPath));
    if (exists && valid.length !== roots.length) {
      try {
        this.#saveRegistry(valid);
      } catch {
        // non-fatal cleanup failure
      }
    }
    return valid;
  }

  #registerRoot(absDir, displayName = null) {
    const resolved = path.resolve(absDir);
    const targetKey = canonicalForCompare(resolved);
    const roots = this.#loadValidRoots();
    const existing = roots.find((r) => canonicalForCompare(r.dirPath) === targetKey);
    if (existing) {
      return { entry: existing, alreadyExisted: true };
    }
    const entry = {
      id: `root-${crypto.randomUUID().slice(0, 8)}`,
      dirPath: resolved,
      name: String(displayName || '').trim() || path.basename(resolved) || resolved,
      addedAt: new Date().toISOString(),
      pinned: false,
      pinnedAt: null,
    };
    this.#saveRegistry([...roots, entry]);
    return { entry, alreadyExisted: false };
  }

  togglePinRoot(relPath, nextPinned = undefined, formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const { normPath, root, isRootEntry } = this.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (!isRootEntry || !root) {
      throw createHttpError('仅支持对顶级项目文件夹或顶级画板置顶收藏', 400);
    }
    const desired =
      typeof nextPinned === 'boolean' ? nextPinned : !Boolean(root.pinned);
    const pinnedAt = desired ? new Date().toISOString() : null;
    const roots = this.#loadValidRoots();
    const updatedRoots = roots.map((r) =>
      r.id === root.id ? { ...r, pinned: desired, pinnedAt } : r
    );
    this.#saveRegistry(updatedRoots);
    return {
      path: normPath,
      pinned: desired,
      pinnedAt,
      ...this.listDir('', formatAssetUrl),
      tree: this.buildTree(formatAssetUrl),
    };
  }

  #buildTreeNode(
    relPath,
    absDir,
    formatAssetUrl,
    { isRoot = false, displayName = null, pinned = false, pinnedAt = null, depth = 0 } = {}
  ) {
    if (isBoardDir(absDir)) {
      const summary = this.buildBoardSummary(relPath, absDir, formatAssetUrl, {
        isRoot,
        displayNameFallback: displayName,
        pinned,
        pinnedAt,
      });
      return {
        ...summary,
        pinned: Boolean(isRoot && pinned),
        pinnedAt: isRoot && pinned ? pinnedAt || null : null,
      };
    }

    const summary = this.buildFolderSummary(relPath, absDir, formatAssetUrl, {
      isRoot,
      displayName,
      pinned,
      pinnedAt,
    });
    const children = [];
    if (depth < 8) {
      let entries = [];
      try {
        entries = fs.readdirSync(absDir, { withFileTypes: true });
      } catch {
        entries = [];
      }
      const childFolders = [];
      const childBoards = [];
      for (const entry of entries) {
        if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
        const childAbs = path.join(absDir, entry.name);
        try {
          if (fs.lstatSync(childAbs).isSymbolicLink()) continue;
        } catch {
          continue;
        }
        const childRel = `${relPath}/${entry.name}`;
        try {
          const node = this.#buildTreeNode(childRel, childAbs, formatAssetUrl, {
            isRoot: false,
            depth: depth + 1,
          });
          if (node.kind === 'folder') childFolders.push(node);
          else childBoards.push(node);
        } catch {
          // skip unreadable child
        }
      }
      childFolders.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      childBoards.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
      children.push(...childFolders, ...childBoards);
    }

    return {
      ...summary,
      pinned: Boolean(isRoot && pinned),
      pinnedAt: isRoot && pinned ? pinnedAt || null : null,
      children,
    };
  }

  buildTree(formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const roots = this.#loadValidRoots();
    const nodes = [];
    for (const root of roots) {
      try {
        nodes.push(
          this.#buildTreeNode(root.id, root.dirPath, formatAssetUrl, {
            isRoot: true,
            displayName: root.name,
            pinned: Boolean(root.pinned),
            pinnedAt: root.pinnedAt || null,
            depth: 0,
          })
        );
      } catch {
        // skip unreadable root
      }
    }
    nodes.sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      if (a.pinned && b.pinned) {
        const cmpPin = String(b.pinnedAt || '').localeCompare(String(a.pinnedAt || ''));
        if (cmpPin !== 0) return cmpPin;
      }
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    return nodes;
  }

  buildBreadcrumbs(relPath) {
    const norm = normalizeRelPath(relPath);
    const crumbs = [{ name: '全部项目', path: '' }];
    if (!norm) return crumbs;
    const parts = norm.split('/');
    const rootId = parts[0];
    const roots = this.#loadValidRoots();
    const root = roots.find((r) => r.id === rootId);
    crumbs.push({ name: root?.name || rootId, path: rootId });
    let acc = rootId;
    for (let i = 1; i < parts.length; i += 1) {
      acc = `${acc}/${parts[i]}`;
      crumbs.push({ name: parts[i], path: acc });
    }
    return crumbs;
  }

  resolvePath(relPath, { mustExist = true, mustBeDir = true, allowRoot = true } = {}) {
    const norm = normalizeRelPath(relPath);
    if (!norm) {
      if (!allowRoot) {
        throw createHttpError('不能对根目录执行此操作', 400);
      }
      return {
        normPath: '',
        absPath: path.resolve(this.workspaceDir),
        root: null,
        subPath: '',
        isRootEntry: false,
      };
    }

    const parts = norm.split('/');
    const rootId = parts[0];
    const subParts = parts.slice(1);
    const roots = this.#loadValidRoots();
    const root = roots.find((r) => r.id === rootId);
    if (!root) {
      throw createHttpError(`找不到项目或目录已失效: ${rootId}`, 404);
    }

    const rootAbs = path.resolve(root.dirPath);
    if (!isRealDirectory(rootAbs)) {
      throw createHttpError(`项目目录已不存在: ${root.dirPath}`, 404);
    }

    const absPath = subParts.length > 0 ? path.resolve(rootAbs, ...subParts) : rootAbs;
    if (subParts.length > 0 && !isInsideDir(rootAbs, absPath)) {
      throw createHttpError('安全校验失败：路径超出当前项目目录', 400);
    }

    if (mustExist) {
      if (!fs.existsSync(absPath)) {
        throw createHttpError(`找不到目录: ${norm}`, 404);
      }
      const lst = fs.lstatSync(absPath);
      if (lst.isSymbolicLink()) {
        throw createHttpError('不支持访问符号链接目录', 400);
      }
      if (mustBeDir && !fs.statSync(absPath).isDirectory()) {
        throw createHttpError('目标路径不是文件夹', 400);
      }
      if (subParts.length > 0) {
        const realRoot = safeRealpathSync(rootAbs);
        const realTarget = safeRealpathSync(absPath);
        if (!isInsideDir(realRoot, realTarget)) {
          throw createHttpError('安全校验失败：符号链接逃逸项目目录', 400);
        }
      }
    }

    return {
      normPath: norm,
      absPath,
      root,
      subPath: subParts.join('/'),
      isRootEntry: subParts.length === 0,
    };
  }

  buildBoardSummary(
    relPath,
    absDir,
    formatAssetUrl = null,
    { isRoot = false, displayNameFallback = null, pinned = false, pinnedAt = null } = {}
  ) {
    const canvasDoc = readJsonSafe(path.join(absDir, CANVAS_FILENAME), null);
    const nodes = Array.isArray(canvasDoc?.nodes) ? canvasDoc.nodes : [];
    const promptCount = nodes.filter((n) => n?.type === 'prompt').length;
    const images = listBoardImages(absDir);
    const coverFile = resolveBoardCoverFile(absDir, canvasDoc);
    let dirMtimeIso = new Date().toISOString();
    try {
      dirMtimeIso = fs.statSync(absDir).mtime.toISOString();
    } catch {
      // ignore
    }
    const folderName = path.basename(absDir);
    return {
      kind: 'board',
      isRoot: Boolean(isRoot),
      pinned: Boolean(isRoot && pinned),
      pinnedAt: isRoot && pinned ? pinnedAt || null : null,
      path: relPath,
      name:
        typeof canvasDoc?.name === 'string' && canvasDoc.name.trim()
          ? canvasDoc.name.trim()
          : displayNameFallback || folderName,
      dirPath: absDir,
      nodeCount: nodes.length,
      imageCount: images.length,
      promptCount,
      coverFile,
      coverUrl:
        coverFile && typeof formatAssetUrl === 'function'
          ? formatAssetUrl(relPath, coverFile)
          : null,
      updatedAt: canvasDoc?.updatedAt || dirMtimeIso,
    };
  }

  buildFolderSummary(
    relPath,
    absDir,
    formatAssetUrl = null,
    { isRoot = false, displayName = null, pinned = false, pinnedAt = null } = {}
  ) {
    let entries = [];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch {
      entries = [];
    }

    let folderCount = 0;
    let boardCount = 0;
    let latestUpdated = '';
    try {
      latestUpdated = fs.statSync(absDir).mtime.toISOString();
    } catch {
      latestUpdated = new Date().toISOString();
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
      const childAbs = path.join(absDir, entry.name);
      if (isBoardDir(childAbs)) {
        boardCount += 1;
        const doc = readJsonSafe(path.join(childAbs, CANVAS_FILENAME), null);
        const childUpdated = String(doc?.updatedAt || '');
        if (childUpdated && childUpdated > latestUpdated) latestUpdated = childUpdated;
      } else {
        folderCount += 1;
      }
      try {
        const mtimeIso = fs.statSync(childAbs).mtime.toISOString();
        if (mtimeIso > latestUpdated) latestUpdated = mtimeIso;
      } catch {
        // ignore
      }
    }

    const looseImageCount = listLooseImagesInDir(absDir).length;
    const { coverPreviews, previewUrls, explicitCovers } = collectFolderPreviews(
      absDir,
      relPath,
      formatAssetUrl,
      3
    );
    const coverBoardPaths = explicitCovers.map((c) => c.boardPath);

    return {
      kind: 'folder',
      isRoot: Boolean(isRoot),
      pinned: Boolean(isRoot && pinned),
      pinnedAt: isRoot && pinned ? pinnedAt || null : null,
      path: relPath,
      name: displayName || path.basename(absDir),
      dirPath: absDir,
      folderCount,
      boardCount,
      looseImageCount,
      coverUrl: null,
      coverBoardPath: coverBoardPaths[0] || null,
      coverBoardPaths,
      coverPreviews,
      previewUrls,
      updatedAt: latestUpdated,
    };
  }

  getBoardSummary(relPath, formatAssetUrl = null) {
    const { normPath, absPath, root, isRootEntry } = this.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (!isBoardDir(absPath)) {
      throw createHttpError(`该目录不是画板（缺少 ${CANVAS_FILENAME}）: ${normPath}`, 404);
    }
    return this.buildBoardSummary(normPath, absPath, formatAssetUrl, {
      isRoot: isRootEntry,
      displayNameFallback: isRootEntry ? root?.name : null,
      pinned: Boolean(isRootEntry && root?.pinned),
      pinnedAt: isRootEntry ? root?.pinnedAt || null : null,
    });
  }

  listDir(relPath = '', formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const normPath = normalizeRelPath(relPath);
    const folders = [];
    const boards = [];

    if (!normPath) {
      const roots = this.#loadValidRoots();
      for (const root of roots) {
        try {
          if (isBoardDir(root.dirPath)) {
            boards.push(
              this.buildBoardSummary(root.id, root.dirPath, formatAssetUrl, {
                isRoot: true,
                displayNameFallback: root.name,
                pinned: Boolean(root.pinned),
                pinnedAt: root.pinnedAt || null,
              })
            );
          } else {
            folders.push(
              this.buildFolderSummary(root.id, root.dirPath, formatAssetUrl, {
                isRoot: true,
                displayName: root.name,
                pinned: Boolean(root.pinned),
                pinnedAt: root.pinnedAt || null,
              })
            );
          }
        } catch {
          // skip unreadable mounted folder
        }
      }
      const sortRootEntries = (a, b) => {
        if (Boolean(a.pinned) !== Boolean(b.pinned)) return a.pinned ? -1 : 1;
        if (a.pinned && b.pinned) {
          const cmpPin = String(b.pinnedAt || '').localeCompare(String(a.pinnedAt || ''));
          if (cmpPin !== 0) return cmpPin;
        }
        return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      };
      folders.sort(sortRootEntries);
      boards.sort(sortRootEntries);

      return {
        workspaceDir: this.workspaceDir,
        currentPath: '',
        breadcrumbs: [{ name: '全部项目', path: '' }],
        folders,
        boards,
        looseImagesCount: 0,
      };
    }

    const { absPath } = this.resolvePath(normPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });

    let entries = [];
    try {
      entries = fs.readdirSync(absPath, { withFileTypes: true });
    } catch {
      entries = [];
    }

    for (const entry of entries) {
      if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
      const childAbs = path.join(absPath, entry.name);
      const childRel = `${normPath}/${entry.name}`;
      try {
        if (isBoardDir(childAbs)) {
          boards.push(this.buildBoardSummary(childRel, childAbs, formatAssetUrl, { isRoot: false }));
        } else {
          folders.push(this.buildFolderSummary(childRel, childAbs, formatAssetUrl, { isRoot: false }));
        }
      } catch {
        // skip unreadable directory
      }
    }

    folders.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    boards.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));

    const looseImagesCount = listLooseImagesInDir(absPath).length;
    const explicitCovers = resolveFolderExplicitCoverBoards(absPath, normPath, formatAssetUrl, 3);
    const folderCoverBoardPaths = explicitCovers.map((c) => c.boardPath);
    return {
      workspaceDir: this.workspaceDir,
      currentPath: normPath,
      breadcrumbs: this.buildBreadcrumbs(normPath),
      folders,
      boards,
      looseImagesCount,
      folderCoverBoardPath: folderCoverBoardPaths[0] || null,
      folderCoverBoardPaths,
    };
  }

  getSiblingBoards(boardRelPath, formatAssetUrl = null) {
    const parentPath = getParentRelPath(boardRelPath);
    try {
      return this.listDir(parentPath, formatAssetUrl).boards;
    } catch {
      return [];
    }
  }

  #resolveBaseDirForRoot(baseDir) {
    const raw = typeof baseDir === 'string' ? baseDir.trim() : '';
    const resolved = raw ? path.resolve(raw) : path.resolve(this.workspaceDir);
    if (fs.existsSync(resolved) && !fs.statSync(resolved).isDirectory()) {
      throw createHttpError('所选保存位置不是有效文件夹', 400);
    }
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }

  #pickUniqueChildDir(parentAbs, baseFolderName) {
    let candidate = baseFolderName;
    let counter = 2;
    while (fs.existsSync(path.join(parentAbs, candidate))) {
      candidate = `${baseFolderName}-${counter}`;
      counter += 1;
    }
    return {
      folderName: candidate,
      absDir: path.join(parentAbs, candidate),
    };
  }

  createFolder(parentPath = '', rawName = '新建文件夹', baseDir = null, formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const normParent = normalizeRelPath(parentPath);
    const displayName = String(rawName || '').trim() || '新建文件夹';
    const baseFolder = sanitizeSegmentName(displayName, '新建文件夹');

    if (!normParent) {
      const targetParent = this.#resolveBaseDirForRoot(baseDir);
      const { absDir } = this.#pickUniqueChildDir(targetParent, baseFolder);
      fs.mkdirSync(absDir, { recursive: true });
      const { entry } = this.#registerRoot(absDir, displayName);
      const created = this.buildFolderSummary(entry.id, absDir, formatAssetUrl, {
        isRoot: true,
        displayName: entry.name,
      });
      return {
        created,
        ...this.listDir('', formatAssetUrl),
      };
    }

    const { absPath: parentAbs } = this.resolvePath(normParent, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (isBoardDir(parentAbs)) {
      throw createHttpError('画板文件夹内不能再创建子项目文件夹', 400);
    }

    const { folderName, absDir } = this.#pickUniqueChildDir(parentAbs, baseFolder);
    fs.mkdirSync(absDir, { recursive: true });

    const relPath = `${normParent}/${folderName}`;
    const created = this.buildFolderSummary(relPath, absDir, formatAssetUrl, { isRoot: false });
    return {
      created,
      ...this.listDir(normParent, formatAssetUrl),
    };
  }

  createBoard(parentPath = '', rawName = '新画板', baseDir = null) {
    this.ensureWorkspaceDir();
    const normParent = normalizeRelPath(parentPath);
    const displayName = String(rawName || '').trim() || '新画板';
    const baseFolder = sanitizeSegmentName(displayName, '新画板');

    if (!normParent) {
      const targetParent = this.#resolveBaseDirForRoot(baseDir);
      const { absDir } = this.#pickUniqueChildDir(targetParent, baseFolder);
      fs.mkdirSync(absDir, { recursive: true });
      const boardStorage = new BoardStorage(absDir, { name: displayName });
      boardStorage.saveCanvas({ name: displayName, nodes: [], edges: [], dismissedFiles: [] });
      const { entry } = this.#registerRoot(absDir, displayName);
      return { relPath: entry.id, absDir, name: displayName, parentPath: '' };
    }

    const { absPath: parentAbs } = this.resolvePath(normParent, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (isBoardDir(parentAbs)) {
      throw createHttpError('画板文件夹内不能再嵌套画板', 400);
    }

    const { folderName, absDir } = this.#pickUniqueChildDir(parentAbs, baseFolder);
    fs.mkdirSync(absDir, { recursive: true });

    const boardStorage = new BoardStorage(absDir, { name: displayName });
    boardStorage.saveCanvas({ name: displayName, nodes: [], edges: [], dismissedFiles: [] });

    const relPath = `${normParent}/${folderName}`;
    return { relPath, absDir, name: displayName, parentPath: normParent };
  }

  importRoot(dirPath, formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const raw = typeof dirPath === 'string' ? dirPath.trim() : '';
    if (!raw) {
      throw createHttpError('导入目录路径不能为空', 400);
    }
    const absDir = path.resolve(raw);
    if (!isRealDirectory(absDir)) {
      throw createHttpError(`所选路径不存在或不是有效文件夹: ${absDir}`, 400);
    }

    const { entry, alreadyExisted } = this.#registerRoot(absDir, path.basename(absDir));
    const imported = isBoardDir(absDir)
      ? this.buildBoardSummary(entry.id, absDir, formatAssetUrl, {
          isRoot: true,
          displayNameFallback: entry.name,
        })
      : this.buildFolderSummary(entry.id, absDir, formatAssetUrl, {
          isRoot: true,
          displayName: entry.name,
        });

    return {
      imported,
      alreadyExisted,
      ...this.listDir('', formatAssetUrl),
    };
  }

  convertToBoard(relPath) {
    this.ensureWorkspaceDir();
    const { normPath, absPath } = this.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    const displayName = path.basename(absPath);
    const storage = new BoardStorage(absPath, { name: displayName });
    const sync = storage.syncExternalImages();
    return {
      relPath: normPath,
      absDir: absPath,
      newlyImportedCount: sync.newlyImportedCount,
    };
  }

  renameEntry(relPath, newName, formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const { normPath, absPath, root, isRootEntry } = this.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    const cleanName = String(newName || '').trim();
    if (!cleanName) throw createHttpError('名称不能为空', 400);

    const parentAbs = path.dirname(absPath);
    const currentFolder = path.basename(absPath);
    const candidateFolder = sanitizeSegmentName(cleanName, currentFolder);
    const candidateAbs = path.join(parentAbs, candidateFolder);
    const withinBoundary = isRootEntry
      ? path.dirname(candidateAbs) === parentAbs && path.resolve(candidateAbs) !== path.resolve(parentAbs)
      : isInsideDir(root.dirPath, candidateAbs);

    let targetAbs = absPath;
    let targetFolder = currentFolder;
    let folderRenamed = true;

    if (candidateFolder !== currentFolder) {
      if (!withinBoundary) {
        folderRenamed = false;
      } else if (candidateFolder.toLowerCase() === currentFolder.toLowerCase()) {
        const tmpAbs = path.join(parentAbs, `.rename-${crypto.randomUUID().slice(0, 8)}`);
        try {
          renameDirWithRetrySync(absPath, tmpAbs);
          try {
            renameDirWithRetrySync(tmpAbs, candidateAbs);
            targetAbs = candidateAbs;
            targetFolder = candidateFolder;
            folderRenamed = true;
          } catch (err) {
            try {
              renameDirWithRetrySync(tmpAbs, absPath);
            } catch {
              // ignore rollback error
            }
            console.warn('[WorkspaceFs] 大小写重命名失败:', err instanceof Error ? err.message : String(err));
            folderRenamed = false;
          }
        } catch (err) {
          console.warn('[WorkspaceFs] 大小写重命名失败:', err instanceof Error ? err.message : String(err));
          folderRenamed = false;
        }
      } else if (!fs.existsSync(candidateAbs)) {
        try {
          renameDirWithRetrySync(absPath, candidateAbs);
          targetAbs = candidateAbs;
          targetFolder = candidateFolder;
          folderRenamed = true;
        } catch (err) {
          console.warn('[WorkspaceFs] 目录重命名失败:', err instanceof Error ? err.message : String(err));
          folderRenamed = false;
        }
      } else {
        folderRenamed = false;
      }
    }

    if (isBoardDir(targetAbs)) {
      const canvasFile = path.join(targetAbs, CANVAS_FILENAME);
      const doc = readJsonSafe(canvasFile, null);
      if (doc && typeof doc === 'object') {
        atomicWriteJson(canvasFile, {
          ...doc,
          name: cleanName,
          updatedAt: new Date().toISOString(),
        });
      }
    }

    if (isRootEntry) {
      // Read raw registry before pruning because absPath has already been renamed to targetAbs
      const { roots: rawRoots } = this.#readRawRegistry();
      const updatedRoots = rawRoots.map((r) =>
        r.id === root.id ? { ...r, dirPath: targetAbs, name: cleanName } : r
      );
      this.#saveRegistry(updatedRoots);
      return {
        nextPath: root.id,
        folderRenamed,
        parentPath: '',
        ...this.listDir('', formatAssetUrl),
      };
    }

    const parentPath = getParentRelPath(normPath);
    const nextPath = `${parentPath}/${targetFolder}`;

    // Keep parent folder's explicit coverBoards pointers synced if this board folder was renamed
    if (folderRenamed && targetFolder !== currentFolder) {
      const parentMeta = readFolderMeta(parentAbs);
      if (parentMeta) {
        const currentNames = readRawFolderCoverBoardNames(parentMeta);
        let changed = false;
        const nextNames = currentNames.map((entry) => {
          if (entry === currentFolder) {
            changed = true;
            return targetFolder;
          }
          if (entry.startsWith(`${currentFolder}/`)) {
            changed = true;
            return `${targetFolder}${entry.slice(currentFolder.length)}`;
          }
          return entry;
        });
        if (changed) {
          try {
            writeFolderMeta(parentAbs, {
              ...parentMeta,
              coverBoards: nextNames.slice(0, 3),
            });
          } catch {
            // non-fatal metadata sync
          }
        }
      }
    }

    return {
      nextPath,
      folderRenamed,
      parentPath,
      ...this.listDir(parentPath, formatAssetUrl),
    };
  }

  #clearParentCoverIfMatches(parentAbs, movedFolderName) {
    if (!parentAbs || !movedFolderName) return;
    const parentMeta = readFolderMeta(parentAbs);
    if (!parentMeta) return;
    const currentNames = readRawFolderCoverBoardNames(parentMeta);
    const nextNames = currentNames.filter(
      (entry) => entry !== movedFolderName && !entry.startsWith(`${movedFolderName}/`)
    );
    if (nextNames.length !== currentNames.length || parentMeta.cover) {
      try {
        writeFolderMeta(parentAbs, {
          ...parentMeta,
          coverBoards: nextNames,
        });
      } catch {
        // non-fatal cover cleanup
      }
    }
  }

  /**
   * Move a board or folder into another folder, or out to the top-level workspace root (targetFolderRelPath = '').
   * Safely handles top-level roots in projects.json, cross-root moves, name collisions, and EXDEV cross-volume moves.
   */
  moveEntry(sourceRelPath, targetFolderRelPath = '', formatAssetUrl = null, { listPath = null } = {}) {
    this.ensureWorkspaceDir();
    const source = this.resolvePath(sourceRelPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    const sourceNorm = source.normPath;
    const targetNorm = normalizeRelPath(targetFolderRelPath ?? '');
    const sourceParentPath = getParentRelPath(sourceNorm);
    const sourceIsBoard = isBoardDir(source.absPath);
    const sourceCanvasDoc = sourceIsBoard
      ? readJsonSafe(path.join(source.absPath, CANVAS_FILENAME), null)
      : null;
    const sourceDisplayName =
      (typeof sourceCanvasDoc?.name === 'string' && sourceCanvasDoc.name.trim()) ||
      (source.isRootEntry ? source.root?.name : null) ||
      path.basename(source.absPath);

    const requestedListPath =
      typeof listPath === 'string' ? normalizeRelPath(listPath) : sourceParentPath;

    // No-op if already in the target folder
    if (sourceParentPath === targetNorm) {
      let targetName = '全部项目';
      if (targetNorm) {
        const t = this.resolvePath(targetNorm, { mustExist: true, mustBeDir: true, allowRoot: false });
        targetName = t.isRootEntry ? t.root?.name || path.basename(t.absPath) : path.basename(t.absPath);
      }
      return {
        moved: false,
        kind: sourceIsBoard ? 'board' : 'folder',
        name: sourceDisplayName,
        sourcePath: sourceNorm,
        nextPath: sourceNorm,
        sourceParentPath,
        targetParentPath: targetNorm,
        targetName,
        ...this.listDir(requestedListPath, formatAssetUrl),
      };
    }

    const oldParentAbs = path.dirname(source.absPath);
    const oldFolderName = path.basename(source.absPath);
    const baseFolder = sanitizeSegmentName(oldFolderName, sourceIsBoard ? '画板' : '文件夹');

    let nextPath = sourceNorm;
    let targetName = '全部项目';

    if (targetNorm) {
      const target = this.resolvePath(targetNorm, {
        mustExist: true,
        mustBeDir: true,
        allowRoot: false,
      });
      if (isBoardDir(target.absPath)) {
        throw createHttpError('不能移动到画板内部，请选择目标文件夹', 400);
      }
      if (targetNorm === sourceNorm || targetNorm.startsWith(`${sourceNorm}/`)) {
        throw createHttpError('不能将文件夹移动到自身或其子文件夹内', 400);
      }

      const realSrc = safeRealpathSync(source.absPath);
      const realDst = safeRealpathSync(target.absPath);
      if (
        canonicalForCompare(realSrc) === canonicalForCompare(realDst) ||
        isInsideDir(realSrc, realDst)
      ) {
        throw createHttpError('不能将文件夹移动到自身或其子文件夹内', 400);
      }
      if (canonicalForCompare(path.dirname(realSrc)) === canonicalForCompare(realDst)) {
        throw createHttpError('该项目已位于目标文件夹的同一磁盘位置', 400);
      }

      const { folderName, absDir: destAbs } = this.#pickUniqueChildDir(target.absPath, baseFolder);
      moveDirSync(source.absPath, destAbs);

      if (source.isRootEntry && source.root) {
        // Read raw registry before pruning because source.absPath has just moved
        const { roots: rawRoots } = this.#readRawRegistry();
        const updatedRoots = rawRoots
          .filter((r) => r.id !== source.root.id)
          .map((r) => {
            if (isInsideDir(realSrc, r.dirPath)) {
              const relInside = path.relative(realSrc, r.dirPath);
              return { ...r, dirPath: path.resolve(destAbs, relInside) };
            }
            return r;
          });
        this.#saveRegistry(updatedRoots);
      } else {
        this.#clearParentCoverIfMatches(oldParentAbs, oldFolderName);
      }

      nextPath = `${targetNorm}/${folderName}`;
      targetName = target.isRootEntry
        ? target.root?.name || path.basename(target.absPath)
        : path.basename(target.absPath);
    } else {
      // Moving a nested board or folder out to the top-level workspace root
      const { absDir: destAbs } = this.#pickUniqueChildDir(this.workspaceDir, baseFolder);
      moveDirSync(source.absPath, destAbs);
      this.#clearParentCoverIfMatches(oldParentAbs, oldFolderName);
      const { entry } = this.#registerRoot(destAbs, sourceDisplayName);
      nextPath = entry.id;
      targetName = '全部项目';
    }

    let safeListPath = requestedListPath;
    if (safeListPath === sourceNorm) {
      safeListPath = nextPath;
    } else if (safeListPath.startsWith(`${sourceNorm}/`)) {
      safeListPath = `${nextPath}${safeListPath.slice(sourceNorm.length)}`;
    }

    let listPayload;
    try {
      listPayload = this.listDir(safeListPath, formatAssetUrl);
    } catch {
      listPayload = this.listDir(targetNorm, formatAssetUrl);
    }

    return {
      moved: true,
      kind: sourceIsBoard ? 'board' : 'folder',
      name: sourceDisplayName,
      sourcePath: sourceNorm,
      nextPath,
      sourceParentPath,
      targetParentPath: targetNorm,
      targetName,
      ...listPayload,
    };
  }

  /**
   * Toggle, add, remove, or promote a child board among its parent folder's up-to-3 cover boards.
   */
  setParentFolderCoverFromBoard(boardRelPath, formatAssetUrl = null, { mode = 'toggle' } = {}) {
    this.ensureWorkspaceDir();
    const { normPath, absPath: boardAbs, isRootEntry } = this.resolvePath(boardRelPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (!isBoardDir(boardAbs)) {
      throw createHttpError(`该目录不是画板: ${normPath}`, 400);
    }
    const parentPath = getParentRelPath(normPath);
    if (isRootEntry || !parentPath) {
      throw createHttpError('根级画板没有上一层文件夹', 400);
    }
    const { absPath: parentAbs } = this.resolvePath(parentPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });

    const boardFolderName = path.basename(boardAbs);
    const existingMeta = readFolderMeta(parentAbs) || {};
    const currentNames = readRawFolderCoverBoardNames(existingMeta).filter((seg) => {
      const candidateAbs = path.resolve(parentAbs, ...seg.split('/'));
      return isInsideDir(parentAbs, candidateAbs) && isRealDirectory(candidateAbs) && isBoardDir(candidateAbs);
    });

    const normalizedMode =
      mode === 'add' || mode === 'remove' || mode === 'promote' ? mode : 'toggle';
    const alreadyIndex = currentNames.indexOf(boardFolderName);

    let nextNames = [...currentNames];
    let action = 'added';
    let replacedOldest = false;
    let coverFile = resolveBoardCoverFile(boardAbs);

    if (normalizedMode === 'remove' || (normalizedMode === 'toggle' && alreadyIndex >= 0)) {
      nextNames = currentNames.filter((seg) => seg !== boardFolderName);
      action = 'removed';
    } else {
      if (!coverFile) {
        throw createHttpError('该画板暂无可用图片，无法设为上级文件夹封面', 400);
      }
      if (normalizedMode === 'promote') {
        const rest = currentNames.filter((seg) => seg !== boardFolderName);
        replacedOldest = alreadyIndex < 0 && rest.length >= 3;
        nextNames = [boardFolderName, ...rest].slice(0, 3);
        action = 'promoted';
      } else if (alreadyIndex >= 0) {
        action = 'added';
      } else {
        if (currentNames.length >= 3) {
          nextNames = [...currentNames.slice(1), boardFolderName];
          replacedOldest = true;
        } else {
          nextNames = [...currentNames, boardFolderName];
        }
        action = 'added';
      }
    }

    writeFolderMeta(parentAbs, {
      ...existingMeta,
      coverBoards: nextNames,
    });

    const crumbs = this.buildBreadcrumbs(parentPath);
    const parentName = crumbs[crumbs.length - 1]?.name || path.basename(parentAbs);
    const listPayload = this.listDir(parentPath, formatAssetUrl);
    const coverBoardPaths = listPayload.folderCoverBoardPaths || [];

    return {
      action,
      replacedOldest,
      parentPath,
      parentName,
      boardPath: normPath,
      coverBoardPaths,
      coverBoardPath: coverBoardPaths[0] || null,
      coverFile: coverFile || null,
      coverUrl:
        coverFile && typeof formatAssetUrl === 'function'
          ? formatAssetUrl(normPath, coverFile)
          : null,
      ...listPayload,
    };
  }

  deleteEntry(relPath, { deleteFromDisk = false } = {}, formatAssetUrl = null) {
    this.ensureWorkspaceDir();
    const { normPath, absPath, root, isRootEntry } = this.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });

    if (isRootEntry) {
      const roots = this.#loadValidRoots();
      const remaining = roots.filter((r) => r.id !== root.id);
      this.#saveRegistry(remaining);
      if (deleteFromDisk === true) {
        removeDirSafeSync(absPath);
      }
      return {
        deletedPath: normPath,
        parentPath: '',
        deletedFromDisk: Boolean(deleteFromDisk),
        ...this.listDir('', formatAssetUrl),
      };
    }

    if (!isInsideDir(root.dirPath, absPath)) {
      throw createHttpError('安全校验失败：路径超出当前项目目录', 400);
    }
    const parentPath = getParentRelPath(normPath);
    const parentAbs = path.dirname(absPath);
    const deletedFolderName = path.basename(absPath);
    removeDirSafeSync(absPath);
    this.#clearParentCoverIfMatches(parentAbs, deletedFolderName);
    return {
      deletedPath: normPath,
      parentPath,
      deletedFromDisk: true,
      ...this.listDir(parentPath, formatAssetUrl),
    };
  }
}
