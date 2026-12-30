import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { atomicWriteJson, createHttpError, readJsonSafe } from './fs-utils.mjs';

export const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MiB
export const CANVAS_FILENAME = 'canvas.json';
export const BOARD_META_DIR = '.meon';
export const UPLOADS_DIR = 'uploads';
export const OUTPUTS_DIR = 'outputs';

const WIN_RESERVED_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

const MIME_TO_EXT = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const EXT_TO_MIME = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

/**
 * Detect image MIME type from magic bytes. Returns null if not a supported image.
 */
export function detectImageMime(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return 'image/gif';
  }
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export function detectImageMimeFromFile(filePath) {
  try {
    const lst = fs.lstatSync(filePath);
    if (lst.isSymbolicLink()) return null;
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 12 || st.size > MAX_IMAGE_BYTES) return null;
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(16);
      fs.readSync(fd, head, 0, 16, 0);
      return detectImageMime(head);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}

export function isValidImageFile(filePath) {
  return Boolean(detectImageMimeFromFile(filePath));
}

export function normalizeRelFilePath(rawRel) {
  if (rawRel === null || rawRel === undefined) {
    throw createHttpError('文件路径不能为空', 400);
  }
  const raw = String(rawRel).trim();
  if (!raw || raw.includes('\0')) {
    throw createHttpError('文件路径无效', 400);
  }
  if (raw.startsWith('/') || raw.startsWith('\\') || /^[a-zA-Z]:/.test(raw)) {
    throw createHttpError('仅允许画板内的相对文件路径', 400);
  }
  const posix = raw.replace(/\\/g, '/').replace(/\/+$/g, '');
  if (!posix) throw createHttpError('文件路径无效', 400);
  const parts = posix.split('/');
  for (const seg of parts) {
    if (!seg || seg === '.' || seg === '..' || seg.startsWith('.')) {
      throw createHttpError('非法文件路径段', 400);
    }
  }
  return parts.join('/');
}

function sanitizeFilenameStem(rawStem, fallback = 'image') {
  const cleaned = String(rawStem || '')
    .trim()
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/^[.\s-]+|[.\s-]+$/g, '')
    .slice(0, 60);
  const base = cleaned || fallback;
  return WIN_RESERVED_RE.test(base) ? `img-${base}` : base;
}

function formatTimestampShort(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}`;
}

export function pickUniqueFilePath(dirPath, desiredStem, ext) {
  const cleanExt = ext.startsWith('.') ? ext.toLowerCase() : `.${ext.toLowerCase()}`;
  const stem = sanitizeFilenameStem(desiredStem, 'image');
  let candidate = `${stem}${cleanExt}`;
  let counter = 2;
  while (fs.existsSync(path.join(dirPath, candidate))) {
    candidate = `${stem}-${counter}${cleanExt}`;
    counter += 1;
  }
  return {
    filename: candidate,
    filePath: path.join(dirPath, candidate),
  };
}

export function createBlankCanvasDoc(name = '未命名画板') {
  const now = new Date().toISOString();
  return {
    version: 1,
    name: String(name || '').trim() || '未命名画板',
    createdAt: now,
    updatedAt: now,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [],
    edges: [],
    dismissedFiles: [],
    coverFile: null,
  };
}

function normalizeCanvasDoc(raw, fallbackName = '未命名画板') {
  const now = new Date().toISOString();
  const base = raw && typeof raw === 'object' ? raw : {};
  const dismissed = Array.isArray(base.dismissedFiles)
    ? Array.from(
        new Set(
          base.dismissedFiles
            .map((item) => {
              try {
                return normalizeRelFilePath(item);
              } catch {
                return null;
              }
            })
            .filter(Boolean)
        )
      )
    : [];
  let coverFile = null;
  if (typeof base.coverFile === 'string' && base.coverFile.trim()) {
    try {
      coverFile = normalizeRelFilePath(base.coverFile);
    } catch {
      coverFile = null;
    }
  }
  return {
    ...base,
    version: 1,
    name: typeof base.name === 'string' && base.name.trim() ? base.name.trim() : fallbackName,
    createdAt: base.createdAt || now,
    updatedAt: base.updatedAt || base.createdAt || now,
    viewport:
      base.viewport && typeof base.viewport === 'object'
        ? {
            x: Number.isFinite(Number(base.viewport.x)) ? Number(base.viewport.x) : 0,
            y: Number.isFinite(Number(base.viewport.y)) ? Number(base.viewport.y) : 0,
            zoom: Number.isFinite(Number(base.viewport.zoom)) ? Number(base.viewport.zoom) : 1,
          }
        : { x: 0, y: 0, zoom: 1 },
    nodes: Array.isArray(base.nodes) ? base.nodes : [],
    edges: Array.isArray(base.edges) ? base.edges : [],
    dismissedFiles: dismissed,
    coverFile,
  };
}

export function hydrateJobUrls(job, formatAssetUrl) {
  if (!job || typeof formatAssetUrl !== 'function') return job;
  const resultRef = job.resultFile || job.resultAssetId;
  const resultUrl = resultRef ? formatAssetUrl(resultRef) : job.resultUrl;
  let resolved = job.resolved;
  if (resolved && Array.isArray(resolved.referenceImages)) {
    resolved = {
      ...resolved,
      referenceImages: resolved.referenceImages.map((ref) => {
        const refId = ref?.file || ref?.assetId;
        return {
          ...ref,
          ...(refId ? { assetId: refId, file: refId, url: formatAssetUrl(refId) } : {}),
        };
      }),
    };
  }
  return {
    ...job,
    ...(resultRef ? { resultAssetId: resultRef, resultFile: resultRef } : {}),
    resultUrl,
    resolved,
  };
}

/**
 * Pure read-only lookup for an image file inside a board directory (zero mkdir / zero writes).
 */
export function readBoardAsset(boardDir, relFile) {
  if (!boardDir || typeof relFile !== 'string') return null;
  let safeRel;
  try {
    safeRel = normalizeRelFilePath(relFile);
  } catch {
    return null;
  }
  const absRoot = path.resolve(boardDir);
  const absFile = path.resolve(absRoot, safeRel.split('/').join(path.sep));
  const relCheck = path.relative(absRoot, absFile);
  if (!relCheck || relCheck.startsWith('..') || path.isAbsolute(relCheck)) return null;

  try {
    const lst = fs.lstatSync(absFile);
    if (lst.isSymbolicLink()) return null;
    const st = fs.statSync(absFile);
    if (!st.isFile() || st.size === 0 || st.size > MAX_IMAGE_BYTES) return null;
    const detected = detectImageMimeFromFile(absFile);
    if (!detected) return null;
    const ext = path.extname(absFile).toLowerCase();
    return {
      assetId: safeRel,
      file: safeRel,
      filename: path.basename(absFile),
      storedName: path.basename(absFile),
      mimeType: detected || EXT_TO_MIME[ext] || 'image/png',
      size: st.size,
      filePath: absFile,
      mtimeMs: st.mtimeMs,
      createdAt: (st.birthtime || st.mtime).toISOString(),
    };
  } catch {
    return null;
  }
}

/**
 * Scan valid images directly in board root, `uploads/`, and `outputs/` (skipping hidden/symlinks).
 */
export function listBoardImages(boardDir) {
  if (!boardDir) return [];
  const absRoot = path.resolve(boardDir);
  const results = [];
  const seen = new Set();

  const scanFolder = (relPrefix) => {
    const targetDir = relPrefix ? path.join(absRoot, relPrefix) : absRoot;
    let entries = [];
    try {
      entries = fs.readdirSync(targetDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith('.')) continue;
      if (!entry.isFile()) continue; // skips dirs and symlinks
      const relFile = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      if (seen.has(relFile)) continue;
      const asset = readBoardAsset(absRoot, relFile);
      if (!asset) continue;
      seen.add(relFile);
      results.push(asset);
    }
  };

  scanFolder('');
  scanFolder(UPLOADS_DIR);
  scanFolder(OUTPUTS_DIR);
  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results;
}

function collectReferencedFiles(canvas) {
  const refs = new Set();
  const addRef = (val) => {
    if (typeof val !== 'string' || !val.trim()) return;
    try {
      refs.add(normalizeRelFilePath(val));
    } catch {
      // ignore non-relative legacy identifiers
    }
  };

  for (const node of canvas.nodes || []) {
    if (!node || typeof node !== 'object') continue;
    addRef(node.data?.file);
    addRef(node.data?.assetId);
    if (Array.isArray(node.data?.versions)) {
      for (const v of node.data.versions) {
        addRef(v?.file);
        addRef(v?.assetId);
      }
    }
    if (Array.isArray(node.data?.inlineRefs)) {
      for (const r of node.data.inlineRefs) {
        addRef(r?.file);
        addRef(r?.assetId);
      }
    }
  }
  for (const dismissed of canvas.dismissedFiles || []) {
    addRef(dismissed);
  }
  return refs;
}

export class BoardStorage {
  constructor(boardDir, { name = null } = {}) {
    this.dataDir = path.resolve(boardDir);
    this.canvasPath = path.join(this.dataDir, CANVAS_FILENAME);
    this.uploadsDir = path.join(this.dataDir, UPLOADS_DIR);
    this.outputsDir = path.join(this.dataDir, OUTPUTS_DIR);
    this.assetsDir = this.dataDir; // CLI tools get read access to root images, uploads/, and outputs/
    this.meonDir = path.join(this.dataDir, BOARD_META_DIR);
    this.jobsDir = path.join(this.meonDir, 'jobs');
    this.chatsDir = path.join(this.meonDir, 'chats');
    this.logsDir = path.join(this.meonDir, 'logs');
    this.jobsIndexPath = path.join(this.jobsDir, 'index.json');
    this.chatPath = path.join(this.chatsDir, 'chat.json');

    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.uploadsDir, { recursive: true });
    fs.mkdirSync(this.outputsDir, { recursive: true });
    fs.mkdirSync(this.jobsDir, { recursive: true });
    fs.mkdirSync(this.chatsDir, { recursive: true });
    fs.mkdirSync(this.logsDir, { recursive: true });

    this.jobsMap = readJsonSafe(this.jobsIndexPath, {});
    if (!this.jobsMap || typeof this.jobsMap !== 'object' || Array.isArray(this.jobsMap)) {
      this.jobsMap = {};
    }

    this.#ensureCanvasDoc(name || path.basename(this.dataDir));
  }

  #ensureCanvasDoc(fallbackName) {
    if (!fs.existsSync(this.canvasPath)) {
      atomicWriteJson(this.canvasPath, createBlankCanvasDoc(fallbackName));
      return;
    }
    const existing = readJsonSafe(this.canvasPath, null);
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      try {
        fs.renameSync(this.canvasPath, `${this.canvasPath}.corrupt-${Date.now()}.bak`);
      } catch {
        // ignore backup error
      }
      atomicWriteJson(this.canvasPath, createBlankCanvasDoc(fallbackName));
    }
  }

  loadCanvas() {
    const raw = readJsonSafe(this.canvasPath, null);
    return normalizeCanvasDoc(raw, path.basename(this.dataDir));
  }

  saveCanvas(canvas) {
    const current = this.loadCanvas();
    const now = new Date().toISOString();
    const merged = normalizeCanvasDoc(
      {
        ...current,
        ...(canvas || {}),
        name:
          typeof canvas?.name === 'string' && canvas.name.trim()
            ? canvas.name.trim()
            : current.name,
        createdAt: canvas?.createdAt || current.createdAt || now,
        updatedAt: now,
        dismissedFiles:
          canvas?.dismissedFiles !== undefined ? canvas.dismissedFiles : current.dismissedFiles,
        coverFile:
          canvas?.coverFile !== undefined ? canvas.coverFile : current.coverFile ?? null,
      },
      current.name
    );
    atomicWriteJson(this.canvasPath, merged);
    return merged;
  }

  listImages() {
    return listBoardImages(this.dataDir);
  }

  /**
   * Scan board root + uploads/ + outputs/ for unreferenced, non-dismissed images and add them
   * as unified `generate` image nodes in `canvas.json`.
   */
  syncExternalImages() {
    const canvas = this.loadCanvas();
    const referenced = collectReferencedFiles(canvas);
    const images = this.listImages();
    const newImages = images.filter((img) => !referenced.has(img.file));

    if (newImages.length === 0) {
      return { canvas, newlyImportedCount: 0, importedFiles: [] };
    }

    // Place newly discovered files neatly below existing nodes (or starting near origin on empty board)
    const nodes = [...canvas.nodes];
    let baseY = 120;
    if (nodes.length > 0) {
      const maxY = nodes.reduce((m, n) => Math.max(m, Number(n?.position?.y) || 0), 0);
      baseY = Math.ceil((maxY + 320) / 40) * 40;
    }

    const now = new Date().toISOString();
    const importedFiles = [];

    // Import oldest-first so reading order matches copy order
    const ordered = [...newImages].sort((a, b) => a.mtimeMs - b.mtimeMs);
    ordered.forEach((img, idx) => {
      const col = idx % 4;
      const row = Math.floor(idx / 4);
      const posX = 120 + col * 320;
      const posY = baseY + row * 320;
      const title = path.parse(img.filename).name || img.filename;
      const versionId = `ver-${crypto.randomUUID().slice(0, 8)}`;
      nodes.push({
        id: `img-${crypto.randomUUID().slice(0, 8)}`,
        type: 'generate',
        position: { x: posX, y: posY },
        data: {
          title,
          role: 'reference',
          provider: '',
          model: '',
          aspectRatio: 'auto',
          count: 1,
          extraPrompt: '',
          inlineRefs: [],
          versions: [
            {
              id: versionId,
              versionNumber: 1,
              assetId: img.file,
              file: img.file,
              url: '',
              createdAt: img.createdAt || now,
              provider: 'folder',
              model: '本地文件',
              promptSnapshot: '',
              summary: '',
            },
          ],
          nextVersionNumber: 2,
          activeVersionId: versionId,
        },
      });
      importedFiles.push(img.file);
    });

    const saved = this.saveCanvas({ ...canvas, nodes });
    return {
      canvas: saved,
      newlyImportedCount: importedFiles.length,
      importedFiles,
    };
  }

  saveAssetFromBuffer(
    buffer,
    { filename = 'image.png', mimeType = null, source = 'upload', bucket = null, label = null } = {}
  ) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw createHttpError('图片内容为空', 400);
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw createHttpError('图片体积超过 25MB 上限', 413);
    }
    const detected = detectImageMime(buffer);
    if (!detected) {
      throw createHttpError('不支持的图片格式（仅支持 PNG / JPEG / WEBP / GIF）', 400);
    }

    const finalMime = MIME_TO_EXT[detected] ? detected : mimeType || 'image/png';
    const ext = MIME_TO_EXT[finalMime] || 'png';
    const resolvedBucket =
      bucket === OUTPUTS_DIR || bucket === UPLOADS_DIR
        ? bucket
        : source === 'upload' || source === 'import' || source === 'folder'
          ? UPLOADS_DIR
          : OUTPUTS_DIR;
    const targetDir = resolvedBucket === OUTPUTS_DIR ? this.outputsDir : this.uploadsDir;
    fs.mkdirSync(targetDir, { recursive: true });

    let desiredStem;
    if (resolvedBucket === OUTPUTS_DIR) {
      const hint = label || (filename && filename !== 'result.png' ? path.parse(filename).name : 'output');
      desiredStem = `${formatTimestampShort()}-${sanitizeFilenameStem(hint, 'output').slice(0, 32)}`;
    } else {
      desiredStem = path.parse(path.basename(filename || 'image')).name || 'image';
    }

    const { filename: storedName, filePath: destPath } = pickUniqueFilePath(targetDir, desiredStem, ext);
    fs.writeFileSync(destPath, buffer);
    const relFile = `${resolvedBucket}/${storedName}`;

    return {
      assetId: relFile,
      file: relFile,
      filename: storedName,
      storedName,
      mimeType: finalMime,
      size: buffer.length,
      source,
      createdAt: new Date().toISOString(),
      filePath: destPath,
    };
  }

  importAssetFromFile(
    srcPath,
    { filename = null, source = 'import', bucket = null, label = null } = {}
  ) {
    const resolved = path.resolve(srcPath);
    if (!fs.existsSync(resolved)) {
      throw createHttpError(`找不到图片文件: ${resolved}`, 404);
    }
    const lst = fs.lstatSync(resolved);
    if (lst.isSymbolicLink()) {
      throw createHttpError('不允许导入符号链接文件', 400);
    }
    const st = fs.statSync(resolved);
    if (!st.isFile()) {
      throw createHttpError('目标路径不是常规图片文件', 400);
    }
    if (st.size === 0) {
      throw createHttpError('图片内容为空', 400);
    }
    if (st.size > MAX_IMAGE_BYTES) {
      throw createHttpError('图片体积超过 25MB 上限', 413);
    }

    // If the file already lives inside this board folder (outside .meon/), reference it in-place
    const relCheck = path.relative(this.dataDir, resolved);
    if (relCheck && !relCheck.startsWith('..') && !path.isAbsolute(relCheck)) {
      const posix = relCheck.split(path.sep).join('/');
      if (!posix.split('/').some((seg) => seg.startsWith('.'))) {
        const existing = readBoardAsset(this.dataDir, posix);
        if (existing) {
          return { ...existing, source };
        }
      }
    }

    const buf = fs.readFileSync(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const mimeHint = EXT_TO_MIME[ext] || null;
    return this.saveAssetFromBuffer(buf, {
      filename: filename || path.basename(resolved),
      mimeType: mimeHint,
      source,
      bucket,
      label,
    });
  }

  getAsset(relFile) {
    return readBoardAsset(this.dataDir, relFile);
  }

  createJobRecord(job) {
    this.jobsMap[job.id] = job;
    atomicWriteJson(this.jobsIndexPath, this.jobsMap);
    return job;
  }

  updateJobRecord(jobId, patch) {
    const existing = this.jobsMap[jobId];
    if (!existing) return null;
    const updated = {
      ...existing,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.jobsMap[jobId] = updated;
    atomicWriteJson(this.jobsIndexPath, this.jobsMap);
    return updated;
  }

  getJob(jobId) {
    return Object.hasOwn(this.jobsMap, jobId) ? this.jobsMap[jobId] : null;
  }

  listJobs(formatAssetUrl = null) {
    const all = Object.values(this.jobsMap);
    all.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    const slice = all.slice(0, 100);
    return typeof formatAssetUrl === 'function'
      ? slice.map((j) => hydrateJobUrls(j, formatAssetUrl))
      : slice;
  }

  loadChatSession() {
    const fallback = {
      engine: null,
      model: '',
      agyConversationId: null,
      cliSessionIds: {},
      messages: [],
      updatedAt: new Date().toISOString(),
    };
    const data = readJsonSafe(this.chatPath, null);
    if (!data || typeof data !== 'object') return fallback;
    return {
      ...fallback,
      ...data,
      cliSessionIds:
        data.cliSessionIds && typeof data.cliSessionIds === 'object' ? data.cliSessionIds : {},
      messages: Array.isArray(data.messages) ? data.messages : [],
    };
  }

  saveChatSession(session) {
    const normalized = {
      engine: session.engine || null,
      model: session.model || '',
      agyConversationId: session.agyConversationId || null,
      cliSessionIds:
        session.cliSessionIds && typeof session.cliSessionIds === 'object'
          ? session.cliSessionIds
          : {},
      messages: Array.isArray(session.messages) ? session.messages : [],
      updatedAt: new Date().toISOString(),
    };
    atomicWriteJson(this.chatPath, normalized);
    return normalized;
  }

  /**
   * Reconcile orphaned running/analyzing/streaming records left behind by a previous
   * quit or unexpected crash when reopening a board cold.
   */
  reconcileInterruptedState() {
    const now = new Date().toISOString();
    let jobsFixed = 0;
    let analysesFixed = 0;
    let chatsFixed = 0;

    // 1. Orphaned queued/running/awaiting_agent jobs
    let jobsChanged = false;
    for (const [jobId, job] of Object.entries(this.jobsMap)) {
      if (
        job &&
        (job.status === 'queued' || job.status === 'running' || job.status === 'awaiting_agent')
      ) {
        this.jobsMap[jobId] = {
          ...job,
          status: 'failed',
          progress: '上次关闭软件时任务已中断',
          error: '上次关闭软件时该生图任务被中断，未产出结果，可点击重试',
          updatedAt: now,
          finishedAt: now,
        };
        jobsChanged = true;
        jobsFixed += 1;
      }
    }
    if (jobsChanged) {
      atomicWriteJson(this.jobsIndexPath, this.jobsMap);
    }

    // 2. Orphaned analyzing image nodes in canvas.json
    const canvas = this.loadCanvas();
    let canvasChanged = false;
    const nextNodes = (canvas.nodes || []).map((n) => {
      if (n?.data?.analysis?.status === 'analyzing') {
        canvasChanged = true;
        analysesFixed += 1;
        return {
          ...n,
          data: {
            ...n.data,
            analysis: {
              ...n.data.analysis,
              status: 'error',
              error: '上次关闭软件时画面分析被中断，请重新分析',
            },
          },
        };
      }
      if (n?.type === 'skill' && n.data?.reversePrompt?.status === 'running') {
        canvasChanged = true;
        analysesFixed += 1;
        return {
          ...n,
          data: {
            ...n.data,
            reversePrompt: {
              ...n.data.reversePrompt,
              status: 'error',
              error: '上次关闭软件时提示词反推被中断，请点击重试',
            },
          },
        };
      }
      if (n?.type === 'prompt' && n.data?.generating === true) {
        canvasChanged = true;
        return {
          ...n,
          data: { ...n.data, generating: false },
        };
      }
      return n;
    });
    if (canvasChanged) {
      this.saveCanvas({ ...canvas, nodes: nextNodes });
    }

    // 3. Orphaned streaming chat turns in .meon/chats/chat.json
    const chat = this.loadChatSession();
    let chatChanged = false;
    const nextMessages = (chat.messages || []).map((m) => {
      if (m?.status === 'streaming') {
        chatChanged = true;
        chatsFixed += 1;
        return {
          ...m,
          status: 'cancelled',
          statusNote: '上次退出时已中断',
          text: m.text || '（上次关闭软件时本轮回复被中断）',
        };
      }
      return m;
    });
    if (chatChanged) {
      this.saveChatSession({ ...chat, messages: nextMessages });
    }

    return { jobsFixed, analysesFixed, chatsFixed };
  }
}
