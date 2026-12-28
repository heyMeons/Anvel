import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteJson, createHttpError, readJsonSafe } from './fs-utils.mjs';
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

function moveDirSync(srcAbs, destAbs) {
  try {
    fs.renameSync(srcAbs, destAbs);
    return;
  } catch (err) {
    if (!err || err.code !== 'EXDEV') throw err;
  }
  fs.cpSync(srcAbs, destAbs, { recursive: true, preserveTimestamps: true });
  if (!fs.existsSync(destAbs)) {
    throw createHttpError('跨卷移动文件夹失败：目标目录未成功写入', 500);
  }
  fs.rmSync(srcAbs, { recursive: true, force: true });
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
  atomicWriteJson(path.join(absDir, FOLDER_META_FILENAME), {
    version: 1,
    ...(meta || {}),
    updatedAt: new Date().toISOString(),
  });
}

function resolveFolderExplicitCover(absDir, relPath, formatAssetUrl) {
  const meta = readFolderMeta(absDir);
  const cover = meta?.cover;
  if (!cover || typeof cover !== 'object') return null;
  const boardSeg = typeof cover.board === 'string' ? cover.board.trim() : '';
  if (!boardSeg) return null;

  let normSub;
  try {
    normSub = normalizeRelPath(boardSeg);
  } catch {
    return null;
  }
  if (!normSub) return null;

  const boardAbs = path.resolve(absDir, ...normSub.split('/'));
  if (!isInsideDir(absDir, boardAbs) || !isRealDirectory(boardAbs) || !isBoardDir(boardAbs)) {
    return null;
  }

  const boardRel = relPath ? `${relPath}/${normSub}` : normSub;
  let coverFile = null;
  if (typeof cover.file === 'string' && cover.file.trim()) {
    const asset = readBoardAsset(boardAbs, cover.file);
    if (asset) coverFile = asset.file;
  }
  if (!coverFile) {
    coverFile = resolveBoardCoverFile(boardAbs);
  }
  if (!coverFile) return null;

  return {
    boardSubPath: normSub,
    boardPath: boardRel,
    file: coverFile,
    url: typeof formatAssetUrl === 'function' ? formatAssetUrl(boardRel, coverFile) : null,
  };
}

function collectFolderPreviewUrls(absDir, relPath, formatAssetUrl, maxCount = 4, depth = 0) {
  if (depth > 4 || maxCount <= 0 || typeof formatAssetUrl !== 'function') return [];
  const urls = [];
  const seen = new Set();
  const pushUrl = (u) => {
    if (!u || seen.has(u) || urls.length >= maxCount) return;
    seen.add(u);
    urls.push(u);
  };

  const explicit = resolveFolderExplicitCover(absDir, relPath, formatAssetUrl);
  if (explicit?.url) {
    pushUrl(explicit.url);
  }

  let entries = [];
  try {
    entries = fs.readdirSync(absDir, { withFileTypes: true });
  } catch {
    return urls;
  }

  const boardDirs = [];
  const subDirs = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.') || !entry.isDirectory()) continue;
    const childAbs = path.join(absDir, entry.name);
    const childRel = relPath ? `${relPath}/${entry.name}` : entry.name;
    let mtimeMs = 0;
    try {
      mtimeMs = fs.statSync(childAbs).mtimeMs;
    } catch {
      // ignore
    }
    if (isBoardDir(childAbs)) {
      boardDirs.push({ abs: childAbs, rel: childRel, mtimeMs });
    } else {
      subDirs.push({ abs: childAbs, rel: childRel, mtimeMs });
    }
  }

  boardDirs.sort((a, b) => b.mtimeMs - a.mtimeMs);
  subDirs.sort((a, b) => b.mtimeMs - a.mtimeMs);

  for (const board of boardDirs) {
    if (urls.length >= maxCount) return urls;
    const coverFile = resolveBoardCoverFile(board.abs);
    if (coverFile) {
      pushUrl(formatAssetUrl(board.rel, coverFile));
    }
  }

  for (const sub of subDirs) {
    if (urls.length >= maxCount) return urls;
    const nested = collectFolderPreviewUrls(
      sub.abs,
      sub.rel,
      formatAssetUrl,
      maxCount - urls.length,
      depth + 1
    );
    for (const u of nested) pushUrl(u);
  }

  if (urls.length < maxCount) {
    const loose = listLooseImagesInDir(absDir);
    for (const img of loose) {
      if (urls.length >= maxCount) break;
      pushUrl(formatAssetUrl(relPath, img.file));
    }
  }

  return urls.slice(0, maxCount);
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
        const realRoot = fs.realpathSync(rootAbs);
        const realTarget = fs.realpathSync(absPath);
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
    const explicitCover = resolveFolderExplicitCover(absDir, relPath, formatAssetUrl);
    const previewUrls = collectFolderPreviewUrls(absDir, relPath, formatAssetUrl, 4);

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
      coverUrl: explicitCover?.url || previewUrls[0] || null,
      coverBoardPath: explicitCover?.boardPath || null,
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
    const explicitCover = resolveFolderExplicitCover(absPath, normPath, formatAssetUrl);
    return {
      workspaceDir: this.workspaceDir,
      currentPath: normPath,
      breadcrumbs: this.buildBreadcrumbs(normPath),
      folders,
      boards,
      looseImagesCount,
      folderCoverBoardPath: explicitCover?.boardPath || null,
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
          fs.renameSync(absPath, tmpAbs);
          try {
            fs.renameSync(tmpAbs, candidateAbs);
            targetAbs = candidateAbs;
            targetFolder = candidateFolder;
            folderRenamed = true;
          } catch (err) {
            try {
              fs.renameSync(tmpAbs, absPath);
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
          fs.renameSync(absPath, candidateAbs);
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

    // Keep parent folder's explicit cover pointer synced if this board folder was renamed
    if (folderRenamed && targetFolder !== currentFolder) {
      const parentMeta = readFolderMeta(parentAbs);
      if (parentMeta?.cover?.board === currentFolder) {
        try {
          writeFolderMeta(parentAbs, {
            ...parentMeta,
            cover: { ...parentMeta.cover, board: targetFolder },
          });
        } catch {
          // non-fatal metadata sync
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
    const coverBoard = typeof parentMeta?.cover?.board === 'string' ? parentMeta.cover.board : '';
    if (
      coverBoard &&
      (coverBoard === movedFolderName || coverBoard.startsWith(`${movedFolderName}/`))
    ) {
      try {
        const nextMeta = { ...parentMeta };
        delete nextMeta.cover;
        writeFolderMeta(parentAbs, nextMeta);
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

      const realSrc = fs.realpathSync(source.absPath);
      const realDst = fs.realpathSync(target.absPath);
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
   * Set the parent folder's cover using a child board's active cover image.
   */
  setParentFolderCoverFromBoard(boardRelPath, formatAssetUrl = null) {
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
    const coverFile = resolveBoardCoverFile(boardAbs);
    if (!coverFile) {
      throw createHttpError('该画板暂无可用图片，无法设为上级文件夹封面', 400);
    }

    const boardFolderName = path.basename(boardAbs);
    const existingMeta = readFolderMeta(parentAbs) || {};
    writeFolderMeta(parentAbs, {
      ...existingMeta,
      cover: {
        board: boardFolderName,
        file: coverFile,
      },
    });

    const crumbs = this.buildBreadcrumbs(parentPath);
    const parentName = crumbs[crumbs.length - 1]?.name || path.basename(parentAbs);

    return {
      parentPath,
      parentName,
      coverBoardPath: normPath,
      coverFile,
      coverUrl:
        typeof formatAssetUrl === 'function' ? formatAssetUrl(normPath, coverFile) : null,
      ...this.listDir(parentPath, formatAssetUrl),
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
        fs.rmSync(absPath, { recursive: true, force: true });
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
    fs.rmSync(absPath, { recursive: true, force: true });
    return {
      deletedPath: normPath,
      parentPath,
      deletedFromDisk: true,
      ...this.listDir(parentPath, formatAssetUrl),
    };
  }
}
