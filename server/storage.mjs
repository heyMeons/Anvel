import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const MAX_IMAGE_BYTES = 25 * 1024 * 1024; // 25 MiB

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
  // PNG: 89 50 4E 47 0D 0A 1A 0A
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
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // GIF: GIF87a / GIF89a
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
  // WEBP: RIFF....WEBP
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

export function isValidImageFile(filePath) {
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile() || st.size < 12 || st.size > MAX_IMAGE_BYTES) return false;
    const fd = fs.openSync(filePath, 'r');
    try {
      const head = Buffer.alloc(16);
      fs.readSync(fd, head, 0, 16, 0);
      return Boolean(detectImageMime(head));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return false;
  }
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

function readJsonSafe(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

export function createStarterCanvas(id = 'canvas-default', name = '创意生图画布') {
  const now = new Date().toISOString();
  return {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    viewport: { x: 40, y: 40, zoom: 0.9 },
    nodes: [
      {
        id: 'prompt-style',
        type: 'prompt',
        position: { x: 60, y: 60 },
        data: {
          title: '风格预设',
          role: 'style',
          text: '电影级胶片光影，湿润地面霓虹倒影，极浅景深，8K 超清细节',
        },
      },
      {
        id: 'image-ref-1',
        type: 'generate',
        position: { x: 60, y: 180 },
        data: {
          title: '参考图 1 · 主体',
          role: 'subject',
          provider: 'antigravity-cli',
          model: 'gemini-4-carbon-medium',
          aspectRatio: 'auto',
          count: 1,
          extraPrompt: '',
          inlineRefs: [],
          versions: [],
          activeVersionId: null,
        },
      },
      {
        id: 'image-ref-2',
        type: 'generate',
        position: { x: 60, y: 580 },
        data: {
          title: '参考图 2 · 场景氛围',
          role: 'style',
          provider: 'antigravity-cli',
          model: 'gemini-4-carbon-medium',
          aspectRatio: 'auto',
          count: 1,
          extraPrompt: '',
          inlineRefs: [],
          versions: [],
          activeVersionId: null,
        },
      },
      {
        id: 'gen-main',
        type: 'generate',
        position: { x: 500, y: 180 },
        data: {
          title: '图片节点 1',
          role: 'reference',
          provider: 'antigravity-cli',
          model: 'gemini-4-carbon-medium',
          aspectRatio: '16:9',
          count: 1,
          extraPrompt: '让 @图1 的主体置身于 @图2 的雨夜东京街头氛围中，手持发光霓虹雨伞，电影级特写镜头',
          inlineRefs: [],
          versions: [],
          activeVersionId: null,
        },
      },
    ],
    edges: [
      {
        id: 'edge-p1-gen',
        source: 'prompt-style',
        sourceHandle: 'prompt-out',
        target: 'gen-main',
        targetHandle: 'any-in',
        type: 'typed',
      },
      {
        id: 'edge-img1-gen',
        source: 'image-ref-1',
        sourceHandle: 'image-out',
        target: 'gen-main',
        targetHandle: 'any-in',
        type: 'typed',
      },
      {
        id: 'edge-img2-gen',
        source: 'image-ref-2',
        sourceHandle: 'image-out',
        target: 'gen-main',
        targetHandle: 'any-in',
        type: 'typed',
      },
    ],
  };
}

export function createBlankCanvas(id, name = '主画布') {
  const now = new Date().toISOString();
  return {
    id,
    name,
    createdAt: now,
    updatedAt: now,
    viewport: { x: 0, y: 0, zoom: 1 },
    nodes: [],
    edges: [],
  };
}

export class CanvasStorage {
  constructor(dataDir) {
    this.dataDir = path.resolve(dataDir);
    this.canvasesDir = path.join(this.dataDir, 'canvases');
    this.assetsDir = path.join(this.dataDir, 'assets');
    this.jobsDir = path.join(this.dataDir, 'jobs');
    this.chatsDir = path.join(this.dataDir, 'chats');
    this.logsDir = path.join(this.dataDir, 'logs');
    this.assetsIndexPath = path.join(this.assetsDir, 'index.json');
    this.jobsIndexPath = path.join(this.jobsDir, 'index.json');
    this.metaPath = path.join(this.dataDir, 'meta.json');

    fs.mkdirSync(this.canvasesDir, { recursive: true });
    fs.mkdirSync(this.assetsDir, { recursive: true });
    fs.mkdirSync(this.jobsDir, { recursive: true });
    fs.mkdirSync(this.chatsDir, { recursive: true });
    fs.mkdirSync(this.logsDir, { recursive: true });

    this.assetsIndex = readJsonSafe(this.assetsIndexPath, {});
    this.jobsMap = readJsonSafe(this.jobsIndexPath, {});
    this.meta = readJsonSafe(this.metaPath, { activeCanvasId: null });

    this.#ensureDefaultCanvas();
  }

  #ensureDefaultCanvas() {
    const existing = this.listCanvases();
    if (existing.length === 0) {
      const blank = createBlankCanvas('canvas-main', '主画布');
      this.saveCanvas(blank);
      this.setActiveCanvasId(blank.id);
    } else if (!this.meta.activeCanvasId || !this.canvasExists(this.meta.activeCanvasId)) {
      this.setActiveCanvasId(existing[0].id);
    }
  }

  getActiveCanvasId() {
    if (this.meta.activeCanvasId && this.canvasExists(this.meta.activeCanvasId)) {
      return this.meta.activeCanvasId;
    }
    const list = this.listCanvases();
    return list[0]?.id || null;
  }

  setActiveCanvasId(canvasId) {
    this.meta.activeCanvasId = canvasId;
    atomicWriteJson(this.metaPath, this.meta);
  }

  canvasFilePath(canvasId) {
    const safeId = String(canvasId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) throw new Error('Invalid canvasId');
    return path.join(this.canvasesDir, `${safeId}.json`);
  }

  canvasExists(canvasId) {
    try {
      return fs.existsSync(this.canvasFilePath(canvasId));
    } catch {
      return false;
    }
  }

  listCanvases() {
    const files = fs.readdirSync(this.canvasesDir).filter((f) => f.endsWith('.json'));
    const list = [];
    for (const file of files) {
      const data = readJsonSafe(path.join(this.canvasesDir, file), null);
      if (data && data.id) {
        list.push({
          id: data.id,
          name: data.name || '未命名画布',
          createdAt: data.createdAt,
          updatedAt: data.updatedAt,
          nodeCount: Array.isArray(data.nodes) ? data.nodes.length : 0,
        });
      }
    }
    list.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return list;
  }

  loadCanvas(canvasId) {
    const targetId = canvasId || this.getActiveCanvasId();
    if (!targetId) return null;
    const canvas = readJsonSafe(this.canvasFilePath(targetId), null);
    if (!canvas) return null;
    return canvas;
  }

  saveCanvas(canvas) {
    if (!canvas || !canvas.id) throw new Error('Canvas object must include id');
    const now = new Date().toISOString();
    const normalized = {
      ...canvas,
      updatedAt: now,
      createdAt: canvas.createdAt || now,
      nodes: Array.isArray(canvas.nodes) ? canvas.nodes : [],
      edges: Array.isArray(canvas.edges) ? canvas.edges : [],
      viewport: canvas.viewport || { x: 40, y: 40, zoom: 1 },
    };
    atomicWriteJson(this.canvasFilePath(normalized.id), normalized);
    return normalized;
  }

  createCanvas(name = '新画布', fromTemplate = 'blank') {
    const id = `canvas-${crypto.randomUUID().slice(0, 8)}`;
    const canvas =
      fromTemplate === 'starter' ? createStarterCanvas(id, name) : createBlankCanvas(id, name);
    this.saveCanvas(canvas);
    this.setActiveCanvasId(canvas.id);
    return canvas;
  }

  renameCanvas(canvasId, name) {
    const canvas = this.loadCanvas(canvasId);
    if (!canvas) throw new Error(`Canvas not found: ${canvasId}`);
    canvas.name = String(name || '').trim() || canvas.name;
    return this.saveCanvas(canvas);
  }

  deleteCanvas(canvasId) {
    const fp = this.canvasFilePath(canvasId);
    if (fs.existsSync(fp)) fs.unlinkSync(fp);
    this.#ensureDefaultCanvas();
    return this.getActiveCanvasId();
  }

  getLatestImageAssetId() {
    let latestId = null;
    let latestTime = '';
    for (const rec of Object.values(this.assetsIndex)) {
      if (!rec || !rec.storedName || !rec.assetId) continue;
      if (!fs.existsSync(path.join(this.assetsDir, rec.storedName))) continue;
      const t = String(rec.createdAt || '');
      if (t >= latestTime) {
        latestTime = t;
        latestId = rec.assetId;
      }
    }
    return latestId;
  }

  saveAssetFromBuffer(buffer, { filename = 'image.png', mimeType = null, source = 'upload' } = {}) {
    if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
      throw new Error('图片内容为空');
    }
    if (buffer.length > MAX_IMAGE_BYTES) {
      throw new Error('图片体积超过 25MB 上限');
    }
    const detected = detectImageMime(buffer);
    if (!detected) {
      throw new Error('不支持的图片格式（仅支持 PNG / JPEG / WEBP / GIF）');
    }
    const finalMime = MIME_TO_EXT[detected] ? detected : mimeType || 'image/png';
    const ext = MIME_TO_EXT[finalMime] || 'png';
    const assetId = `asset-${crypto.randomUUID().slice(0, 12)}`;
    const storedName = `${assetId}.${ext}`;
    const destPath = path.join(this.assetsDir, storedName);

    fs.writeFileSync(destPath, buffer);

    const record = {
      assetId,
      filename: path.basename(filename || storedName),
      storedName,
      mimeType: finalMime,
      size: buffer.length,
      source,
      createdAt: new Date().toISOString(),
    };
    this.assetsIndex[assetId] = record;
    atomicWriteJson(this.assetsIndexPath, this.assetsIndex);
    return {
      ...record,
      filePath: destPath,
    };
  }

  importAssetFromFile(srcPath, { filename = null, source = 'import' } = {}) {
    const resolved = path.resolve(srcPath);
    if (!fs.existsSync(resolved)) {
      throw new Error(`找不到图片文件: ${resolved}`);
    }
    const buf = fs.readFileSync(resolved);
    const ext = path.extname(resolved).toLowerCase();
    const mimeHint = EXT_TO_MIME[ext] || null;
    return this.saveAssetFromBuffer(buf, {
      filename: filename || path.basename(resolved),
      mimeType: mimeHint,
      source,
    });
  }

  getAsset(assetId) {
    const rec = this.assetsIndex[assetId];
    if (!rec) return null;
    const filePath = path.join(this.assetsDir, rec.storedName);
    if (!fs.existsSync(filePath)) return null;
    return {
      ...rec,
      filePath,
    };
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
    return this.jobsMap[jobId] || null;
  }

  listJobs(canvasId = null) {
    const all = Object.values(this.jobsMap);
    const filtered = canvasId ? all.filter((j) => j.canvasId === canvasId) : all;
    filtered.sort((a, b) => String(b.createdAt || '').localeCompare(String(a.createdAt || '')));
    return filtered.slice(0, 100);
  }

  chatFilePath(canvasId) {
    const safeId = String(canvasId || '').replace(/[^a-zA-Z0-9_-]/g, '');
    if (!safeId) throw new Error('Invalid canvasId');
    return path.join(this.chatsDir, `${safeId}.json`);
  }

  loadChatSession(canvasId) {
    const fallback = {
      canvasId,
      engine: null,
      model: '',
      agyConversationId: null,
      cliSessionIds: {},
      messages: [],
      updatedAt: new Date().toISOString(),
    };
    const data = readJsonSafe(this.chatFilePath(canvasId), null);
    if (!data) return fallback;
    return {
      ...fallback,
      ...data,
      cliSessionIds: data.cliSessionIds && typeof data.cliSessionIds === 'object' ? data.cliSessionIds : {},
      messages: Array.isArray(data.messages) ? data.messages : [],
    };
  }

  saveChatSession(canvasId, session) {
    const normalized = {
      canvasId,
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
    atomicWriteJson(this.chatFilePath(canvasId), normalized);
    return normalized;
  }
}
