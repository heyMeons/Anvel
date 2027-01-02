#!/usr/bin/env node
/**
 * Meon Canvas local desktop HTTP/SSE server.
 * Nested folders + board-is-a-folder architecture: zero cloud, multi-CLI auto-routing.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { AgentChatRunner } from './agent-chat.mjs';
import { AnalysisRunner, detectPeopleInImage, resolveNodeImageAsset } from './analysis.mjs';
import { ConfigStore, resolveDefaultWorkspaceDir } from './config-store.mjs';
import { createHttpError, isReadablePermissionError } from './fs-utils.mjs';
import {
  applyCanvasMutations,
  attachImageToNode,
  hydrateCanvasUrls,
  summarizeCanvasGraph,
} from './graph-mutations.mjs';
import { JobRunner } from './job-runner.mjs';
import {
  PROVIDER_SPECS,
  discoverProviderCatalog,
  getProviderCatalog,
  testProviderConnection,
} from './providers/index.mjs';
import {
  CliSetupManager,
  launchInteractiveTerminalForCli,
} from './providers/setup-manager.mjs';
import {
  cancelRuntimePreparation,
  getLocalRuntimeStates,
  startRuntimePreparation,
  subscribeRuntimeState,
} from './local-upscaler.mjs';
import { discoverSkillCatalog, refreshSkillCatalogFromRemote } from './skills.mjs';
import { BoardStorage, hydrateJobUrls, readBoardAsset } from './storage.mjs';
import {
  WorkspaceFs,
  getParentRelPath,
  isBoardDir,
  normalizeRelPath,
} from './workspace-fs.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const PKG_VERSION = (() => {
  try {
    const raw = fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8');
    return JSON.parse(raw).version || '1.15.0';
  } catch {
    return '1.15.0';
  }
})();

function isAllowedCorsOrigin(reqOrigin) {
  if (!reqOrigin || typeof reqOrigin !== 'string') return false;
  if (reqOrigin === 'null' || reqOrigin.startsWith('file://')) return true;
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(reqOrigin);
}

function setCorsHeaders(req, res) {
  const reqOrigin = req?.headers?.origin;
  if (reqOrigin && isAllowedCorsOrigin(reqOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', reqOrigin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Canvas-Token, X-File-Name');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Type, X-Asset-Size, X-Asset-Filename'
  );
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function sendJson(req, res, statusCode, payload) {
  setCorsHeaders(req, res);
  const headers = { 'Content-Type': 'application/json; charset=utf-8' };
  if (statusCode === 413) {
    headers.Connection = 'close';
  }
  res.writeHead(statusCode, headers);
  res.end(JSON.stringify(payload));
  if (statusCode === 413) {
    res.once('finish', () => req.destroy());
  }
}

function tokensEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function safeDecodeUriComponent(raw, label = '参数') {
  try {
    return decodeURIComponent(String(raw ?? ''));
  } catch {
    throw createHttpError(`非法${label}编码`, 400);
  }
}

function buildContentDisposition(rawName, fallback = 'image.png') {
  const cleaned = path.basename(String(rawName || '')).replace(/[\\/:*?"<>|\x00-\x1f]/g, '-').trim();
  const finalName = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned.slice(0, 120) : fallback;
  const asciiFallback = finalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_') || fallback;
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(finalName)}`;
}

const INLINE_ASSET_BUFFER_LIMIT = 32 * 1024 * 1024;

function serveAsset(res, asset, parsedUrl, { headOnly = false } = {}) {
  const headers = {
    'Content-Type': asset.mimeType || 'image/png',
    'Content-Length': asset.size,
    'X-Asset-Size': String(asset.size),
    'X-Asset-Filename': encodeURIComponent(asset.filename || asset.storedName || 'image.png'),
    'Cache-Control': 'public, max-age=31536000, immutable',
  };
  if (parsedUrl.searchParams.get('download') === '1') {
    const requestedName =
      parsedUrl.searchParams.get('name') || asset.filename || asset.storedName || 'image.png';
    headers['Content-Disposition'] = buildContentDisposition(
      requestedName,
      asset.storedName || 'image.png'
    );
  }
  if (headOnly) {
    res.writeHead(200, headers);
    res.end();
    return;
  }
  // Read normal-sized images into memory and close the OS file handle immediately so Windows never
  // locks the board directory with an in-flight HTTP read stream during drag-move / rename / delete.
  if (asset.size <= INLINE_ASSET_BUFFER_LIMIT) {
    fs.promises
      .readFile(asset.filePath)
      .then((buf) => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(200, { ...headers, 'Content-Length': buf.length });
        res.end(buf);
      })
      .catch(() => {
        if (res.writableEnded || res.destroyed) return;
        res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ error: 'Asset not found' }));
      });
    return;
  }

  res.writeHead(200, headers);
  const stream = fs.createReadStream(asset.filePath);
  res.on('close', () => {
    if (!stream.destroyed) stream.destroy();
  });
  stream.on('error', () => {
    if (!res.writableEnded && !res.destroyed) res.end();
  });
  stream.pipe(res);
}

function readRawBody(req, maxBytes = 26 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      total += chunk.length;
      if (total > maxBytes) {
        failed = true;
        chunks.length = 0;
        reject(createHttpError('请求体过大（上限 26MB）', 413));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

async function readJsonBody(req, maxBytes = 6 * 1024 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  if (raw.length === 0) return {};
  try {
    return JSON.parse(raw.toString('utf8'));
  } catch {
    throw createHttpError('请求体 JSON 格式错误', 400);
  }
}

function parseArgValue(argv, name) {
  const prefix = `--${name}=`;
  const eq = argv.find((a) => a.startsWith(prefix));
  if (eq) return eq.slice(prefix.length);
  const idx = argv.indexOf(`--${name}`);
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  return null;
}

export async function startDesktopServer({
  workspaceDir = resolveDefaultWorkspaceDir(),
  port = 0,
  token = crypto.randomBytes(24).toString('hex'),
  htmlPath = path.join(PROJECT_ROOT, 'dist', 'app.html'),
  persistPointer = !process.env.MEON_CANVAS_HOME,
  appVersion = PKG_VERSION,
  skillsCachePath = null,
} = {}) {
  const configStore = new ConfigStore(workspaceDir, { persistPointer });
  const workspaceFs = new WorkspaceFs(configStore);
  const sseClients = new Set();

  let origin = '';
  let activeBoardPath = null;
  let activeBoardName = null;
  const boardRuntimes = new Map(); // normPath -> { path, absPath, name, storage, jobRunner, analysisRunner, chatRunner, lastAccessedAt }
  const boardOutcomes = new Map(); // normPath -> { lastCompletedAt, lastFailedAt, lastError, lastSummary }
  const MAX_IDLE_RUNTIMES = 24;

  function broadcast(event, data) {
    const line = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of sseClients) {
      try {
        res.write(line);
      } catch {
        sseClients.delete(res);
      }
    }
  }

  const setupManager = new CliSetupManager({
    configStore,
    broadcast,
    getSpec: (id) => PROVIDER_SPECS.find((s) => s.id === id) || null,
    refreshCatalog: ({ forceRefresh }) => discoverProviderCatalog({ forceRefresh, configStore }),
  });

  function formatBoardAssetUrl(boardRelPath, relFile) {
    return `${origin}/api/board/asset?board=${encodeURIComponent(boardRelPath)}&file=${encodeURIComponent(relFile)}&token=${encodeURIComponent(token)}`;
  }

  function authorize(req, parsedUrl) {
    const qToken = parsedUrl.searchParams.get('token');
    const hToken = Array.isArray(req.headers['x-canvas-token'])
      ? req.headers['x-canvas-token'][0]
      : req.headers['x-canvas-token'];
    return tokensEqual(qToken, token) || tokensEqual(hToken, token);
  }

  function disposeRuntimeInstance(rt) {
    if (!rt) return;
    rt.jobRunner?.abortAll?.();
    rt.analysisRunner?.abortAll?.();
    rt.chatRunner?.abortAll?.();
  }

  function disposeBoardRuntime(normPath) {
    const rt = boardRuntimes.get(normPath);
    if (rt) {
      disposeRuntimeInstance(rt);
      boardRuntimes.delete(normPath);
    }
    boardOutcomes.delete(normPath);
    if (activeBoardPath === normPath) {
      activeBoardPath = null;
      activeBoardName = null;
    }
  }

  function disposeSubtreeRuntimes(prefixPath) {
    for (const key of Array.from(boardRuntimes.keys())) {
      if (key === prefixPath || key.startsWith(`${prefixPath}/`)) {
        disposeBoardRuntime(key);
      }
    }
    for (const key of Array.from(boardOutcomes.keys())) {
      if (key === prefixPath || key.startsWith(`${prefixPath}/`)) {
        boardOutcomes.delete(key);
      }
    }
  }

  function disposeAllRuntimes() {
    for (const rt of boardRuntimes.values()) {
      disposeRuntimeInstance(rt);
    }
    boardRuntimes.clear();
    boardOutcomes.clear();
    activeBoardPath = null;
    activeBoardName = null;
  }

  function isRuntimeActive(rt) {
    if (!rt) return false;
    return (
      (rt.jobRunner?.getActiveCount?.() || 0) > 0 ||
      (rt.analysisRunner?.getActiveCount?.() || 0) > 0 ||
      Boolean(rt.chatRunner?.isStreaming?.())
    );
  }

  function findActiveRuntimeInSubtree(prefixPath) {
    for (const [key, rt] of boardRuntimes.entries()) {
      if ((key === prefixPath || key.startsWith(`${prefixPath}/`)) && isRuntimeActive(rt)) {
        return { path: key, name: rt.boardName || key.split('/').pop() || '画板' };
      }
    }
    return null;
  }

  function pruneIdleRuntimes() {
    if (boardRuntimes.size <= MAX_IDLE_RUNTIMES) return;
    const idleEntries = Array.from(boardRuntimes.entries())
      .filter(([p, rt]) => p !== activeBoardPath && !isRuntimeActive(rt))
      .sort((a, b) => (a[1].lastAccessedAt || 0) - (b[1].lastAccessedAt || 0));
    while (boardRuntimes.size > MAX_IDLE_RUNTIMES && idleEntries.length > 0) {
      const [evictPath, rt] = idleEntries.shift();
      disposeRuntimeInstance(rt);
      boardRuntimes.delete(evictPath);
    }
  }

  function buildBoardsActivityMap() {
    const map = {};
    const allPaths = new Set([...boardRuntimes.keys(), ...boardOutcomes.keys()]);
    for (const boardPath of allPaths) {
      const rt = boardRuntimes.get(boardPath);
      const outcome = boardOutcomes.get(boardPath) || null;
      const runningJobs = rt?.jobRunner?.getActiveCount?.() || 0;
      const runningAnalyses = rt?.analysisRunner?.getActiveCount?.() || 0;
      const chatStreaming = Boolean(rt?.chatRunner?.isStreaming?.());
      const totalActive = runningJobs + runningAnalyses + (chatStreaming ? 1 : 0);
      if (totalActive === 0 && !outcome) continue;

      let status = 'idle';
      if (totalActive > 0) {
        status = 'working';
      } else if (
        outcome?.lastFailedAt &&
        (!outcome.lastCompletedAt || outcome.lastFailedAt >= outcome.lastCompletedAt)
      ) {
        status = 'error';
      }

      map[boardPath] = {
        boardPath,
        boardName: rt?.name || outcome?.boardName || boardPath.split('/').pop() || '画板',
        runningJobs,
        runningAnalyses,
        chatStreaming,
        totalActive,
        status,
        lastCompletedAt: outcome?.lastCompletedAt || null,
        lastFailedAt: outcome?.lastFailedAt || null,
        lastError: outcome?.lastError || null,
        lastSummary: outcome?.lastSummary || null,
      };
    }
    return map;
  }

  function emitBoardsActivity() {
    broadcast('boards:activity', {
      boards: buildBoardsActivityMap(),
      activeBoardPath,
    });
  }

  function emitWorkspaceUpdated(reason = 'mutation') {
    try {
      broadcast('workspace:updated', {
        reason,
        tree: workspaceFs.buildTree(formatBoardAssetUrl),
      });
    } catch {
      // non-fatal workspace broadcast
    }
  }

  function buildRuntimeInfo() {
    const activeRt = activeBoardPath ? boardRuntimes.get(activeBoardPath) : null;
    return {
      workspaceDir: configStore.workspaceDir,
      projectsRegistryPath: workspaceFs.registryPath,
      httpOrigin: origin,
      appVersion,
      boardPath: activeBoardPath,
      boardName: activeBoardName,
      boardDir: activeRt?.storage?.dataDir || null,
      parentPath: activeBoardPath !== null ? getParentRelPath(activeBoardPath) : '',
    };
  }

  function buildActivityStatus() {
    let runningJobs = 0;
    let runningAnalyses = 0;
    let chatStreamingCount = 0;
    const activeBoardPaths = [];
    for (const [bPath, rt] of boardRuntimes.entries()) {
      const rj = rt.jobRunner?.getActiveCount?.() || 0;
      const ra = rt.analysisRunner?.getActiveCount?.() || 0;
      const cs = Boolean(rt.chatRunner?.isStreaming?.());
      runningJobs += rj;
      runningAnalyses += ra;
      if (cs) chatStreamingCount += 1;
      if (rj > 0 || ra > 0 || cs) {
        activeBoardPaths.push(bPath);
      }
    }
    const chatStreaming = chatStreamingCount > 0;
    const details = [];
    if (runningJobs > 0) details.push(`${runningJobs} 个生图任务正在执行`);
    if (runningAnalyses > 0) details.push(`${runningAnalyses} 个画面分析正在进行`);
    if (chatStreamingCount > 0) {
      details.push(
        chatStreamingCount === 1
          ? '1 轮 Agent 对话正在回复'
          : `${chatStreamingCount} 轮 Agent 对话正在回复`
      );
    }
    return {
      runningJobs,
      runningAnalyses,
      chatStreaming,
      totalActive: runningJobs + runningAnalyses + chatStreamingCount,
      activeBoardPath,
      activeBoardName,
      activeBoardPaths,
      boards: buildBoardsActivityMap(),
      details,
    };
  }

  function recordOutcome(boardPath, boardName, patch) {
    const prev = boardOutcomes.get(boardPath) || {
      boardName,
      lastCompletedAt: null,
      lastFailedAt: null,
      lastError: null,
      lastSummary: null,
    };
    boardOutcomes.set(boardPath, {
      ...prev,
      boardName: boardName || prev.boardName,
      ...patch,
    });
  }

  function getOrCreateBoardRuntime(relPath, { setActive = false, force = false } = {}) {
    const { normPath, absPath } = workspaceFs.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (!isBoardDir(absPath)) {
      throw createHttpError(`该目录不是画板（缺少 canvas.json）: ${normPath}`, 404);
    }

    const existing = boardRuntimes.get(normPath);
    if (!force && existing && existing.absPath === absPath) {
      existing.lastAccessedAt = Date.now();
      if (setActive) {
        activeBoardPath = normPath;
        activeBoardName = existing.name;
      }
      return existing;
    }

    if (existing) {
      disposeRuntimeInstance(existing);
      boardRuntimes.delete(normPath);
    }

    const boardStorage = new BoardStorage(absPath);
    boardStorage.reconcileInterruptedState();
    const initialName = boardStorage.loadCanvas().name || path.basename(absPath);
    const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);

    const rt = {
      path: normPath,
      absPath,
      name: initialName,
      storage: boardStorage,
      jobRunner: null,
      analysisRunner: null,
      chatRunner: null,
      lastAccessedAt: Date.now(),
    };

    const boardBroadcast = (event, data) => {
      if (event === 'canvas:updated' && data && typeof data === 'object') {
        if (data.canvas?.name) {
          rt.name = data.canvas.name;
          if (activeBoardPath === normPath) activeBoardName = rt.name;
        }
        broadcast('canvas:updated', {
          ...data,
          boardPath: normPath,
          boardName: rt.name,
        });
        if (data.source === 'analysis') {
          if (data.analysisStatus === 'done') {
            recordOutcome(normPath, rt.name, {
              lastCompletedAt: new Date().toISOString(),
              lastSummary: '画面分析已完成',
              lastError: null,
            });
          } else if (data.analysisStatus === 'error') {
            recordOutcome(normPath, rt.name, {
              lastFailedAt: new Date().toISOString(),
              lastError: data.analysisError || '画面分析失败',
            });
          }
          emitBoardsActivity();
        } else if (data.source === 'reverse-prompt') {
          if (data.reversePromptStatus === 'done') {
            recordOutcome(normPath, rt.name, {
              lastCompletedAt: new Date().toISOString(),
              lastSummary: '提示词反推已完成',
              lastError: null,
            });
          } else if (data.reversePromptStatus === 'error') {
            recordOutcome(normPath, rt.name, {
              lastFailedAt: new Date().toISOString(),
              lastError: data.reversePromptError || '提示词反推失败',
            });
          }
          emitBoardsActivity();
        }
        return;
      }

      if (event === 'job:updated' && data && typeof data === 'object') {
        broadcast('job:updated', {
          ...data,
          boardPath: normPath,
          boardName: rt.name,
        });
        if (data.status === 'succeeded') {
          recordOutcome(normPath, rt.name, {
            lastCompletedAt: data.finishedAt || new Date().toISOString(),
            lastSummary: `「${data.nodeTitle || '图片'}」生成完成`,
            lastError: null,
          });
        } else if (data.status === 'failed') {
          recordOutcome(normPath, rt.name, {
            lastFailedAt: data.finishedAt || new Date().toISOString(),
            lastError: data.error || '生成失败',
          });
        } else if (data.status === 'queued' || data.status === 'running') {
          const prev = boardOutcomes.get(normPath);
          if (prev?.lastFailedAt) {
            recordOutcome(normPath, rt.name, { lastFailedAt: null, lastError: null });
          }
        }
        emitBoardsActivity();
        return;
      }

      if (event === 'chat:updated' && data && typeof data === 'object') {
        broadcast('chat:updated', {
          ...data,
          boardPath: normPath,
          boardName: rt.name,
        });
        const lastMsg = Array.isArray(data.messages) ? data.messages[data.messages.length - 1] : null;
        if (lastMsg?.role === 'assistant') {
          if (lastMsg.status === 'done') {
            recordOutcome(normPath, rt.name, {
              lastCompletedAt: new Date().toISOString(),
              lastSummary: 'Agent 回复已完成',
              lastError: null,
            });
          } else if (lastMsg.status === 'error') {
            recordOutcome(normPath, rt.name, {
              lastFailedAt: new Date().toISOString(),
              lastError: lastMsg.statusNote || 'Agent 回复异常',
            });
          }
        }
        emitBoardsActivity();
        return;
      }

      if (event === 'chat:delta' && data && typeof data === 'object') {
        broadcast('chat:delta', {
          ...data,
          boardPath: normPath,
        });
        return;
      }

      broadcast(event, data);
    };

    rt.jobRunner = new JobRunner({
      storage: boardStorage,
      broadcast: boardBroadcast,
      formatAssetUrl: localAssetUrl,
      configStore,
      boardPath: normPath,
    });
    rt.analysisRunner = new AnalysisRunner({
      storage: boardStorage,
      broadcast: boardBroadcast,
      formatAssetUrl: localAssetUrl,
      hydrate: hydrateCanvasUrls,
      configStore,
    });
    rt.chatRunner = new AgentChatRunner({
      storage: boardStorage,
      httpOrigin: origin,
      token,
      broadcast: boardBroadcast,
      formatAssetUrl: localAssetUrl,
      boardPath: normPath,
      configStore,
    });

    boardRuntimes.set(normPath, rt);
    if (setActive) {
      activeBoardPath = normPath;
      activeBoardName = rt.name;
    }
    pruneIdleRuntimes();
    return rt;
  }

  function resolveBoardRuntime(requestedPath = null, { setActive = false } = {}) {
    if (requestedPath !== null && requestedPath !== undefined && requestedPath !== '') {
      return getOrCreateBoardRuntime(requestedPath, { setActive });
    }
    if (activeBoardPath !== null) {
      try {
        return getOrCreateBoardRuntime(activeBoardPath, { setActive: true });
      } catch {
        disposeBoardRuntime(activeBoardPath);
      }
    }
    throw createHttpError('请先打开或创建一个画板', 400);
  }

  function buildListPayload(relPath = '') {
    const listing = workspaceFs.listDir(relPath, formatBoardAssetUrl);
    return {
      ...listing,
      config: configStore.getConfig(),
      providers: getProviderCatalog(configStore),
      runtimeInfo: buildRuntimeInfo(),
      localRuntimes: getLocalRuntimeStates(),
    };
  }

  function buildTreePayload() {
    return {
      workspaceDir: configStore.workspaceDir,
      tree: workspaceFs.buildTree(formatBoardAssetUrl),
      activities: buildBoardsActivityMap(),
      activeBoardPath,
      config: configStore.getConfig(),
      providers: getProviderCatalog(configStore),
      runtimeInfo: buildRuntimeInfo(),
      localRuntimes: getLocalRuntimeStates(),
    };
  }

  function buildBoardBootstrapPayload(relPath, { newlyImportedCount = 0 } = {}) {
    const rt = getOrCreateBoardRuntime(relPath, { setActive: true });
    const normPath = rt.path;
    const syncRes =
      newlyImportedCount > 0
        ? { canvas: rt.storage.loadCanvas(), newlyImportedCount }
        : rt.storage.syncExternalImages();
    const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
    const canvas = hydrateCanvasUrls(syncRes.canvas, localAssetUrl);
    const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
    rt.name = board.name;
    activeBoardName = board.name;
    const parentPath = getParentRelPath(normPath);

    return {
      httpOrigin: origin,
      token,
      board,
      parentPath,
      breadcrumbs: workspaceFs.buildBreadcrumbs(parentPath),
      siblingBoards: workspaceFs.getSiblingBoards(normPath, formatBoardAssetUrl),
      canvas,
      jobs: rt.storage.listJobs(localAssetUrl),
      providers: getProviderCatalog(configStore),
      config: configStore.getConfig(),
      chatSession: rt.chatRunner.getSession(),
      runtimeInfo: buildRuntimeInfo(),
      localRuntimes: getLocalRuntimeStates(),
      boardActivities: buildBoardsActivityMap(),
      newlyImportedCount: syncRes.newlyImportedCount,
    };
  }

  const unsubscribeRuntimes = subscribeRuntimeState((runtimes) => {
    broadcast('runtime:updated', { runtimes });
  });

  const server = http.createServer(async (req, res) => {
    try {
      setCorsHeaders(req, res);
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        res.end();
        return;
      }

      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;

      // Optional standalone browser preview shell (for local QA)
      if (req.method === 'GET' && pathname === '/' && htmlPath && fs.existsSync(htmlPath)) {
        let html = fs.readFileSync(htmlPath, 'utf8');
        const bootScript = `<script>window.__MEON_CANVAS_BOOT__=${JSON.stringify({
          httpOrigin: origin,
          token,
          workspaceDir: configStore.workspaceDir,
        })};</script>`;
        html = html.replace('</head>', `${bootScript}</head>`);
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(html);
        return;
      }

      if (pathname === '/api/health') {
        sendJson(req, res, 200, {
          ok: true,
          app: 'meon-canvas',
          version: appVersion,
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (!authorize(req, parsedUrl)) {
          sendJson(req, res, 401, { error: 'Unauthorized' });
          return;
        }
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
        });
        res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
        res.write(
          `event: boards:activity\ndata: ${JSON.stringify({
            boards: buildBoardsActivityMap(),
            activeBoardPath,
          })}\n\n`
        );
        sseClients.add(res);
        req.on('close', () => sseClients.delete(res));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/config') {
        sendJson(req, res, 200, {
          workspaceDir: configStore.workspaceDir,
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/activity') {
        sendJson(req, res, 200, buildActivityStatus());
        return;
      }

      // ---- Nested Folders & Board Filesystem API ----
      if (req.method === 'GET' && pathname === '/api/fs/list') {
        const rawPath = parsedUrl.searchParams.get('path') || '';
        const normPath = normalizeRelPath(rawPath);
        sendJson(req, res, 200, buildListPayload(normPath));
        return;
      }

      if (req.method === 'GET' && pathname === '/api/fs/tree') {
        sendJson(req, res, 200, buildTreePayload());
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/toggle-pin') {
        const body = await readJsonBody(req);
        const result = workspaceFs.togglePinRoot(
          body.path,
          typeof body.pinned === 'boolean' ? body.pinned : undefined,
          formatBoardAssetUrl
        );
        emitWorkspaceUpdated('pin');
        sendJson(req, res, 200, {
          ...result,
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
          localRuntimes: getLocalRuntimeStates(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/create-folder') {
        const body = await readJsonBody(req);
        const result = workspaceFs.createFolder(
          body.parentPath || '',
          body.name || '新建文件夹',
          body.baseDir || null,
          formatBoardAssetUrl
        );
        emitWorkspaceUpdated('create-folder');
        sendJson(req, res, 200, {
          ...result,
          tree: workspaceFs.buildTree(formatBoardAssetUrl),
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/create-board') {
        const body = await readJsonBody(req);
        const created = workspaceFs.createBoard(
          body.parentPath || '',
          body.name || '新画板',
          body.baseDir || null
        );
        emitWorkspaceUpdated('create-board');
        sendJson(req, res, 200, buildBoardBootstrapPayload(created.relPath, { newlyImportedCount: 0 }));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/import-root') {
        const body = await readJsonBody(req);
        const imported = workspaceFs.importRoot(body.dirPath, formatBoardAssetUrl);
        emitWorkspaceUpdated('import-root');
        sendJson(req, res, 200, {
          ...imported,
          tree: workspaceFs.buildTree(formatBoardAssetUrl),
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/convert-to-board') {
        const body = await readJsonBody(req);
        const converted = workspaceFs.convertToBoard(body.path);
        emitWorkspaceUpdated('convert-to-board');
        sendJson(
          req,
          res,
          200,
          buildBoardBootstrapPayload(converted.relPath, {
            newlyImportedCount: converted.newlyImportedCount,
          })
        );
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/rename') {
        const body = await readJsonBody(req);
        const normOld = normalizeRelPath(body.path);
        if (!normOld) throw createHttpError('不能重命名工作空间根目录', 400);

        const prevActive = activeBoardPath;
        const isActiveTarget = prevActive === normOld;
        const isActiveAncestor = Boolean(prevActive && prevActive.startsWith(`${normOld}/`));

        // Only dispose runtimes inside the renamed subtree — unrelated boards stay running!
        disposeSubtreeRuntimes(normOld);

        const renamed = workspaceFs.renameEntry(normOld, body.name, formatBoardAssetUrl);

        if (isActiveTarget) {
          getOrCreateBoardRuntime(renamed.nextPath, { setActive: true, force: true });
        } else if (isActiveAncestor && prevActive) {
          const suffix = prevActive.slice(normOld.length);
          getOrCreateBoardRuntime(`${renamed.nextPath}${suffix}`, { setActive: true, force: true });
        }

        emitWorkspaceUpdated('rename');
        emitBoardsActivity();
        sendJson(req, res, 200, {
          ...renamed,
          tree: workspaceFs.buildTree(formatBoardAssetUrl),
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/move') {
        const body = await readJsonBody(req);
        const normSource = normalizeRelPath(body.sourcePath || body.path);
        if (!normSource) throw createHttpError('不能移动工作空间根目录', 400);
        const normTarget = normalizeRelPath(body.targetPath ?? body.targetDir ?? '');
        const currentDir =
          body.currentDir !== undefined && body.currentDir !== null
            ? normalizeRelPath(String(body.currentDir))
            : null;

        const busy = findActiveRuntimeInSubtree(normSource);
        if (busy) {
          throw createHttpError(`「${busy.name}」正在执行后台任务，请等待完成后再移动`, 409);
        }

        const prevActive = activeBoardPath;
        const isActiveTarget = prevActive === normSource;
        const isActiveAncestor = Boolean(prevActive && prevActive.startsWith(`${normSource}/`));
        const isSameParent = getParentRelPath(normSource) === normTarget;

        if (!isSameParent) {
          disposeSubtreeRuntimes(normSource);
        }

        const moved = workspaceFs.moveEntry(normSource, normTarget, formatBoardAssetUrl, {
          listPath: currentDir,
        });

        if (moved.moved) {
          if (isActiveTarget) {
            getOrCreateBoardRuntime(moved.nextPath, { setActive: true, force: true });
          } else if (isActiveAncestor && prevActive) {
            const suffix = prevActive.slice(normSource.length);
            getOrCreateBoardRuntime(`${moved.nextPath}${suffix}`, { setActive: true, force: true });
          }
          emitWorkspaceUpdated('move');
          emitBoardsActivity();
        }

        sendJson(req, res, 200, {
          ...moved,
          tree: workspaceFs.buildTree(formatBoardAssetUrl),
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/delete') {
        const body = await readJsonBody(req);
        const normTarget = normalizeRelPath(body.path);
        if (!normTarget) throw createHttpError('不能删除工作空间根目录', 400);

        disposeSubtreeRuntimes(normTarget);

        const deleted = workspaceFs.deleteEntry(
          normTarget,
          { deleteFromDisk: Boolean(body.deleteFromDisk) },
          formatBoardAssetUrl
        );

        emitWorkspaceUpdated('delete');
        emitBoardsActivity();
        sendJson(req, res, 200, {
          ...deleted,
          tree: workspaceFs.buildTree(formatBoardAssetUrl),
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/set-folder-cover') {
        const body = await readJsonBody(req);
        const updated = workspaceFs.setParentFolderCoverFromBoard(
          body.boardPath || body.path,
          formatBoardAssetUrl,
          { mode: typeof body.mode === 'string' ? body.mode : 'toggle' }
        );
        emitWorkspaceUpdated('folder-cover');
        sendJson(req, res, 200, {
          ...updated,
          tree: workspaceFs.buildTree(formatBoardAssetUrl),
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      // ---- Single-Board API (concurrent multi-board safe) ----
      if (req.method === 'POST' && pathname === '/api/board/open') {
        const body = await readJsonBody(req);
        sendJson(req, res, 200, buildBoardBootstrapPayload(body.path));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/sync-files') {
        const body = await readJsonBody(req);
        const rt = resolveBoardRuntime(body.path || null);
        const normPath = rt.path;
        const syncRes = rt.storage.syncExternalImages();
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const canvas = hydrateCanvasUrls(syncRes.canvas, localAssetUrl);
        const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
        if (syncRes.newlyImportedCount > 0) {
          broadcast('canvas:updated', {
            canvas,
            source: 'folder-sync',
            boardPath: normPath,
            boardName: board.name,
          });
          emitWorkspaceUpdated('folder-sync');
        }
        sendJson(req, res, 200, {
          canvas,
          newlyImportedCount: syncRes.newlyImportedCount,
          board,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/save') {
        const body = await readJsonBody(req);
        const rt = resolveBoardRuntime(body.path || null);
        const normPath = rt.path;
        const existing = rt.storage.loadCanvas();
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const saved = hydrateCanvasUrls(
          rt.storage.saveCanvas({
            ...existing,
            nodes: body.nodes ?? existing.nodes,
            edges: body.edges ?? existing.edges,
            viewport: body.viewport ?? existing.viewport,
            dismissedFiles:
              body.dismissedFiles !== undefined ? body.dismissedFiles : existing.dismissedFiles,
            coverFile:
              body.coverFile !== undefined ? body.coverFile : existing.coverFile ?? null,
          }),
          localAssetUrl
        );
        const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
        rt.name = board.name;
        if (activeBoardPath === normPath) activeBoardName = board.name;
        broadcast('canvas:updated', {
          canvas: saved,
          source: body.clientId || 'client',
          boardPath: normPath,
          boardName: board.name,
        });
        sendJson(req, res, 200, {
          canvas: saved,
          board,
          siblingBoards: workspaceFs.getSiblingBoards(normPath, formatBoardAssetUrl),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/set-cover') {
        const body = await readJsonBody(req);
        const rt = resolveBoardRuntime(body.path || null);
        const normPath = rt.path;
        const rawFile = typeof body.file === 'string' ? body.file.trim() : '';
        if (!rawFile) {
          throw createHttpError('缺少封面图片文件路径', 400);
        }
        const asset = rt.storage.getAsset(rawFile);
        if (!asset) {
          throw createHttpError('找不到该封面图片文件', 404);
        }
        const existing = rt.storage.loadCanvas();
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const saved = hydrateCanvasUrls(
          rt.storage.saveCanvas({
            ...existing,
            coverFile: asset.file,
          }),
          localAssetUrl
        );
        const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
        broadcast('canvas:updated', {
          canvas: saved,
          source: body.clientId || 'client',
          boardPath: normPath,
          boardName: board.name,
        });
        emitWorkspaceUpdated('board-cover');
        sendJson(req, res, 200, {
          canvas: saved,
          board,
          siblingBoards: workspaceFs.getSiblingBoards(normPath, formatBoardAssetUrl),
        });
        return;
      }

      if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/board/asset') {
        const boardParam = parsedUrl.searchParams.get('board');
        const fileParam = parsedUrl.searchParams.get('file');
        if (boardParam === null || fileParam === null) {
          sendJson(req, res, 400, { error: '缺少 board 或 file 参数' });
          return;
        }
        const { absPath } = workspaceFs.resolvePath(boardParam, {
          mustExist: true,
          mustBeDir: true,
          allowRoot: false,
        });
        const asset = readBoardAsset(absPath, fileParam);
        if (!asset) {
          if (req.method === 'HEAD') {
            res.writeHead(404);
            res.end();
            return;
          }
          sendJson(req, res, 404, { error: 'Asset not found' });
          return;
        }
        serveAsset(res, asset, parsedUrl, { headOnly: req.method === 'HEAD' });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/upload') {
        const boardParam = parsedUrl.searchParams.get('board');
        const rt = resolveBoardRuntime(boardParam || null);
        const normPath = rt.path;
        const raw = await readRawBody(req);
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        let buffer = raw;
        let filename = safeDecodeUriComponent(req.headers['x-file-name'] || 'upload.png', '文件名');
        let mimeType = contentType.startsWith('image/') ? contentType.split(';')[0] : null;

        if (contentType.includes('application/json')) {
          let body;
          try {
            body = JSON.parse(raw.toString('utf8'));
          } catch {
            throw createHttpError('请求体 JSON 格式错误', 400);
          }
          filename = body.filename || filename;
          const dataUrl = String(body.dataUrl || '');
          const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
          if (!match) {
            sendJson(req, res, 400, { error: 'Invalid dataUrl payload' });
            return;
          }
          mimeType = match[1];
          buffer = Buffer.from(match[2], 'base64');
        }

        const saved = rt.storage.saveAssetFromBuffer(buffer, {
          filename,
          mimeType,
          source: 'upload',
          bucket: 'uploads',
        });
        sendJson(req, res, 200, {
          assetId: saved.assetId,
          file: saved.file,
          url: formatBoardAssetUrl(normPath, saved.file),
          filePath: saved.filePath,
          filename: saved.filename,
          mimeType: saved.mimeType,
          size: saved.size,
        });
        return;
      }

      // ---- Workspace & Config ----
      if (pathname === '/api/workspace/set' && req.method === 'POST') {
        const body = await readJsonBody(req);
        disposeAllRuntimes();
        configStore.setWorkspaceDir(body.workspaceDir);
        emitBoardsActivity();
        emitWorkspaceUpdated('workspace-set');
        sendJson(req, res, 200, buildListPayload(''));
        return;
      }

      if (pathname === '/api/config/update' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = configStore.updateConfig(body);
        sendJson(req, res, 200, {
          config,
          providers: getProviderCatalog(configStore),
        });
        return;
      }

      // ---- Local Model Runtime Cache & Download Progress API ----
      if (pathname === '/api/runtimes' && req.method === 'GET') {
        sendJson(req, res, 200, { runtimes: getLocalRuntimeStates() });
        return;
      }

      if (pathname === '/api/runtimes/prepare' && req.method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}));
        const runtimeId = String(body?.runtimeId || 'realesrgan').trim();
        const prep = startRuntimePreparation(runtimeId);
        sendJson(req, res, 200, {
          ok: true,
          started: prep.started,
          runtime: prep.status,
          runtimes: getLocalRuntimeStates(),
        });
        return;
      }

      if (pathname === '/api/runtimes/cancel' && req.method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}));
        const runtimeId = String(body?.runtimeId || 'realesrgan').trim();
        const cancelled = cancelRuntimePreparation(runtimeId);
        sendJson(req, res, 200, { ok: true, ...cancelled });
        return;
      }

      // ---- Skills Store Catalog (curated built-in baseline + online hot-refresh registry) ----
      if (pathname === '/api/skills' && req.method === 'GET') {
        const forceRefresh = parsedUrl.searchParams.get('refresh') === '1';
        const catalog = forceRefresh
          ? await refreshSkillCatalogFromRemote({ cachePath: skillsCachePath })
          : discoverSkillCatalog({ cachePath: skillsCachePath });
        sendJson(req, res, 200, catalog);
        return;
      }

      if (pathname === '/api/skills/refresh' && req.method === 'POST') {
        const body = await readJsonBody(req).catch(() => ({}));
        const result = await refreshSkillCatalogFromRemote({
          registryUrl: typeof body?.registryUrl === 'string' && body.registryUrl.trim() ? body.registryUrl.trim() : null,
          cachePath: skillsCachePath,
        });
        sendJson(req, res, 200, result);
        return;
      }

      // ---- Multi-Person Subject Detection for `识别人物` ----
      if (pathname === '/api/board/detect-subjects' && req.method === 'POST') {
        const body = await readJsonBody(req);
        let rt;
        try {
          rt = resolveBoardRuntime(body.path || body.boardPath || null);
        } catch {
          sendJson(req, res, 409, { error: '请先打开一个画布项目' });
          return;
        }
        const sourceNodeId = String(body.sourceNodeId || '').trim();
        let assetId = String(body.assetId || '').trim();
        const canvas = rt.storage.loadCanvas();
        if (!assetId && sourceNodeId && canvas) {
          const srcNode = (canvas.nodes || []).find((n) => n.id === sourceNodeId);
          assetId = resolveNodeImageAsset(srcNode) || '';
        }
        const asset = assetId ? rt.storage.getAsset(assetId) : null;
        if (!asset?.filePath || !fs.existsSync(asset.filePath)) {
          sendJson(req, res, 400, { error: '找不到用于人物识别的原图文件' });
          return;
        }
        const forceRefresh = Boolean(body.force);
        const cachePath = path.join(rt.storage.meonDir, 'subject-cache.json');
        const readCache = () => {
          try {
            return fs.existsSync(cachePath) ? JSON.parse(fs.readFileSync(cachePath, 'utf8')) : {};
          } catch {
            return {};
          }
        };
        const cacheKey = asset.file || asset.assetId;
        if (!forceRefresh) {
          const cache = readCache();
          const hit = cache?.[cacheKey];
          if (hit && Array.isArray(hit.subjects)) {
            sendJson(req, res, 200, {
              ok: true,
              cached: true,
              elapsedMs: 1,
              sourceAssetId: asset.assetId,
              sourceUrl: formatBoardAssetUrl(rt.path, asset.file || asset.assetId),
              subjects: hit.subjects,
              engine: hit.engine || 'cache',
              model: hit.model || '',
            });
            return;
          }
        }

        const cfg = configStore.getConfig();
        const t0 = Date.now();
        const jobDir = path.join(
          rt.storage.jobsDir,
          `detect-subjects-${crypto.randomUUID().slice(0, 8)}`
        );
        try {
          const detected = await detectPeopleInImage({
            imagePath: asset.filePath,
            provider: cfg?.analysisProvider || null,
            model: cfg?.analysisModel || null,
            jobDir,
            assetsDir: rt.storage.assetsDir,
            catalog: getProviderCatalog(configStore),
          });
          const elapsedMs = Date.now() - t0;
          try {
            const cache = readCache();
            cache[cacheKey] = {
              subjects: detected.subjects,
              engine: detected.engine,
              model: detected.model,
              updatedAt: new Date().toISOString(),
            };
            fs.mkdirSync(path.dirname(cachePath), { recursive: true });
            fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), 'utf8');
          } catch {
            // non-fatal cache write error
          }
          sendJson(req, res, 200, {
            ok: true,
            cached: false,
            elapsedMs,
            sourceAssetId: asset.assetId,
            sourceUrl: formatBoardAssetUrl(rt.path, asset.file || asset.assetId),
            subjects: detected.subjects,
            engine: detected.engine,
            model: detected.model,
          });
        } catch (err) {
          sendJson(req, res, 500, {
            error: err instanceof Error ? err.message : String(err),
          });
        }
        return;
      }

      // ---- Providers (CLI auto-discovery & one-click integration) ----
      if (pathname === '/api/providers/refresh' && req.method === 'POST') {
        const providers = await discoverProviderCatalog({ forceRefresh: true, configStore });
        sendJson(req, res, 200, { providers, config: configStore.getConfig() });
        return;
      }

      if (pathname === '/api/providers/connect' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const test = await testProviderConnection(body.providerId, {
          customPath: body.customPath,
          configStore,
        });
        if (!test.ok) {
          sendJson(req, res, 400, { error: test.message, test });
          return;
        }
        configStore.setCliIntegration(body.providerId, {
          enabled: true,
          customPath: body.customPath !== undefined ? body.customPath : undefined,
        });
        const providers = await discoverProviderCatalog({ forceRefresh: false, configStore });
        sendJson(req, res, 200, { providers, config: configStore.getConfig(), test });
        return;
      }

      if (pathname === '/api/providers/disconnect' && req.method === 'POST') {
        const body = await readJsonBody(req);
        configStore.setCliIntegration(body.providerId, { enabled: false });
        const providers = getProviderCatalog(configStore);
        sendJson(req, res, 200, { providers, config: configStore.getConfig() });
        return;
      }

      if (pathname === '/api/providers/connect-all' && req.method === 'POST') {
        const scanned = await discoverProviderCatalog({ forceRefresh: true, configStore });
        for (const p of scanned) {
          if (p.installed && !p.connected) {
            configStore.setCliIntegration(p.id, { enabled: true });
          }
        }
        const providers = getProviderCatalog(configStore);
        sendJson(req, res, 200, { providers, config: configStore.getConfig() });
        return;
      }

      if (pathname === '/api/providers/test' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const test = await testProviderConnection(body.providerId, {
          customPath: body.customPath,
          configStore,
        });
        if (body.customPath !== undefined && test.ok) {
          configStore.setCliIntegration(body.providerId, { customPath: body.customPath });
        }
        const providers = getProviderCatalog(configStore);
        sendJson(req, res, 200, { test, providers, config: configStore.getConfig() });
        return;
      }

      if (pathname === '/api/providers/setup/status' && req.method === 'GET') {
        sendJson(req, res, 200, {
          states: setupManager.getAllStates(),
          providers: getProviderCatalog(configStore),
          config: configStore.getConfig(),
        });
        return;
      }

      if (pathname === '/api/providers/setup/start' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const setup = await setupManager.start(body.providerId, {
          customPath: body.customPath,
        });
        sendJson(req, res, 200, {
          setup,
          states: setupManager.getAllStates(),
        });
        return;
      }

      if (pathname === '/api/providers/setup/cancel' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const setup = setupManager.cancel(body.providerId);
        sendJson(req, res, 200, {
          setup,
          states: setupManager.getAllStates(),
        });
        return;
      }

      if (pathname === '/api/providers/setup/verify' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const setup = await setupManager.verifyAndConnect(body.providerId, {
          customPath: body.customPath,
        });
        sendJson(req, res, 200, {
          setup,
          states: setupManager.getAllStates(),
          providers: getProviderCatalog(configStore),
          config: configStore.getConfig(),
        });
        return;
      }

      if (pathname === '/api/providers/setup/open-terminal' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const spec = PROVIDER_SPECS.find((s) => s.id === body.providerId);
        if (!spec) throw createHttpError(`未知 CLI 提供方: ${body.providerId}`, 400);
        const integration = configStore.getCliIntegration(body.providerId);
        const effCustom = body.customPath !== undefined ? body.customPath : integration?.customPath || null;
        const bin = spec.findBinary(effCustom);
        if (!bin) throw createHttpError(`尚未安装 ${spec.name}，请先点击一键接入`, 400);
        launchInteractiveTerminalForCli(bin);
        sendJson(req, res, 200, { ok: true });
        return;
      }

      // ---- Agent Bridge CLI endpoints (board-isolated, never interrupts other boards) ----
      if (pathname.startsWith('/api/agent/')) {
        const body =
          req.method === 'POST'
            ? await readJsonBody(req, 4 * 1024 * 1024)
            : Object.fromEntries(parsedUrl.searchParams.entries());
        const rt = resolveBoardRuntime(body.path || body.boardPath || null);
        const normPath = rt.path;
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const action = pathname.slice('/api/agent/'.length);
        const canvas = rt.storage.loadCanvas();

        if (action === 'graph') {
          sendJson(req, res, 200, summarizeCanvasGraph(canvas, rt.storage, localAssetUrl, normPath));
          return;
        }
        if (action === 'mutate') {
          const { canvas: saved, applied } = applyCanvasMutations(
            canvas,
            body.operations || [],
            rt.storage,
            localAssetUrl
          );
          broadcast('canvas:updated', {
            canvas: saved,
            source: 'agent-chat',
            boardPath: normPath,
            boardName: rt.name,
          });
          sendJson(req, res, 200, {
            boardPath: normPath,
            applied,
            nodeCount: saved.nodes.length,
            edgeCount: saved.edges.length,
          });
          return;
        }
        if (action === 'attach-image') {
          const result = attachImageToNode(canvas, body, rt.storage, localAssetUrl);
          broadcast('canvas:updated', {
            canvas: result.canvas,
            source: 'agent-chat',
            boardPath: normPath,
            boardName: rt.name,
          });
          rt.chatRunner.recordAttachedImage({
            nodeId: result.nodeId,
            assetId: result.asset.assetId,
            file: result.asset.file,
            url: result.asset.url,
            versionId: result.version.id,
            filename: result.asset.filename,
          });
          sendJson(req, res, 200, {
            boardPath: normPath,
            nodeId: result.nodeId,
            versionId: result.version.id,
            assetId: result.asset.assetId,
            file: result.asset.file,
            url: result.asset.url,
          });
          return;
        }
        sendJson(req, res, 404, { error: `Unknown agent action: ${action}` });
        return;
      }

      // ---- Direct Lightbox Visual-Annotation / Dialogue Edit ----
      if (pathname === '/api/board/annotated-edit' && req.method === 'POST') {
        const body = await readJsonBody(req, 26 * 1024 * 1024);
        const rt = resolveBoardRuntime(body.path || body.boardPath || null);
        const result = await rt.jobRunner.runAnnotatedEdit({
          nodeId: body.nodeId,
          sourceAssetId: body.sourceAssetId || null,
          sourceVersionId: body.sourceVersionId || null,
          prompt: body.prompt || '',
          annotatedImageBase64: body.annotatedImageBase64 || null,
          annotationMode: body.annotationMode || 'none',
          annotationsMeta: body.annotationsMeta || null,
          provider: body.provider || null,
          model: body.model || null,
        });
        sendJson(req, res, 200, result);
        return;
      }

      // ---- Execution & Chat APIs (board-isolated concurrent execution) ----
      if (req.method === 'POST' && pathname.startsWith('/api/')) {
        const body = await readJsonBody(req);
        if (pathname === '/api/run') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(req, res, 200, await rt.jobRunner.runNodes(body.nodeIds));
          return;
        }
        if (pathname === '/api/cancel') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(req, res, 200, { job: rt.jobRunner.cancelJob(body.jobId) });
          return;
        }
        if (pathname === '/api/analyze') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(
            req,
            res,
            200,
            rt.analysisRunner.start({
              nodeId: body.nodeId,
              provider: body.provider,
              model: body.model,
            })
          );
          return;
        }
        if (pathname === '/api/skill/reverse-prompt') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(
            req,
            res,
            200,
            rt.analysisRunner.startReversePrompt({
              skillNodeId: body.skillNodeId,
              sourceNodeId: body.sourceNodeId || null,
              outputNodeId: body.outputNodeId || null,
              params: body.params || null,
              provider: body.provider,
              model: body.model,
            })
          );
          return;
        }
        if (pathname === '/api/skill/reverse-prompt/cancel') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(
            req,
            res,
            200,
            rt.analysisRunner.cancelReversePrompt({
              skillNodeId: body.skillNodeId,
            })
          );
          return;
        }
        if (pathname === '/api/chat/get') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(req, res, 200, { session: rt.chatRunner.getSession() });
          return;
        }
        if (pathname === '/api/chat/send') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(req, res, 200, await rt.chatRunner.sendMessage(body));
          return;
        }
        if (pathname === '/api/chat/stop') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(req, res, 200, { session: rt.chatRunner.stopTurn() });
          return;
        }
        if (pathname === '/api/chat/reset') {
          const rt = resolveBoardRuntime(body.path || body.boardPath || null);
          sendJson(req, res, 200, { session: rt.chatRunner.resetSession() });
          return;
        }
      }

      sendJson(req, res, 404, { error: 'Not found' });
    } catch (err) {
      const permMsg = isReadablePermissionError(err);
      if (permMsg) {
        sendJson(req, res, 403, { error: permMsg });
        return;
      }
      const status =
        typeof err?.statusCode === 'number' && err.statusCode >= 400 && err.statusCode < 600
          ? err.statusCode
          : 500;
      sendJson(req, res, status, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  const heartbeat = setInterval(() => {
    for (const res of sseClients) {
      try {
        res.write(': ping\n\n');
      } catch {
        sseClients.delete(res);
      }
    }
  }, 15_000);
  heartbeat.unref?.();

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : port;
  origin = `http://127.0.0.1:${actualPort}`;

  void discoverProviderCatalog({ forceRefresh: false, configStore }).catch(() => {});

  return {
    server,
    port: actualPort,
    origin,
    token,
    configStore,
    workspaceFs,
    broadcast,
    close: async () => {
      unsubscribeRuntimes();
      disposeAllRuntimes();
      setupManager.cancelAll();
      clearInterval(heartbeat);
      for (const res of sseClients) {
        try {
          res.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(() => resolve()));
    },
  };
}

// Run standalone when invoked directly (node / Electron utilityProcess.fork)
const isDirectMain = (() => {
  try {
    if (!process.argv[1]) return false;
    const norm = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    return norm(path.resolve(process.argv[1])) === norm(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectMain) {
  try {
    const argv = process.argv.slice(2);
    const workspaceDir = parseArgValue(argv, 'workspace') || resolveDefaultWorkspaceDir();
    const port = Number(parseArgValue(argv, 'port') || process.env.MEON_CANVAS_PORT || 0);
    const token = parseArgValue(argv, 'token') || crypto.randomBytes(24).toString('hex');
    const htmlPath =
      parseArgValue(argv, 'html') ||
      process.env.MEON_CANVAS_HTML ||
      path.join(PROJECT_ROOT, 'dist', 'app.html');
    const appVersion = parseArgValue(argv, 'version') || PKG_VERSION;

    const instance = await startDesktopServer({
      workspaceDir,
      port,
      token,
      htmlPath,
      appVersion,
    });

    const readyPayload = {
      type: 'ready',
      ok: true,
      httpOrigin: instance.origin,
      token: instance.token,
      port: instance.port,
      workspaceDir: instance.configStore.workspaceDir,
    };

    if (process.parentPort?.postMessage) {
      process.parentPort.postMessage(readyPayload);
    }
    console.log(`__MEON_SERVER_READY__:${JSON.stringify(readyPayload)}`);
    console.log(`[Anvel] Local server listening at ${instance.origin}`);

    const shutdown = async () => {
      try {
        await instance.close();
      } finally {
        process.exit(0);
      }
    };
    process.on('SIGINT', shutdown);
    process.on('SIGTERM', shutdown);
    if (process.parentPort?.on) {
      process.parentPort.on('message', (evt) => {
        if (evt?.data?.type === 'shutdown') {
          void shutdown();
        }
      });
    }
  } catch (err) {
    const permMsg = isReadablePermissionError(err);
    const msg = permMsg || (err instanceof Error ? err.message : String(err));
    console.error(`[Anvel] 本地服务启动失败: ${msg}`);
    process.exit(1);
  }
}
