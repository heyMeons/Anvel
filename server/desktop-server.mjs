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
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Canvas-Token, X-File-Name');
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

function serveAsset(res, asset, parsedUrl) {
  const headers = {
    'Content-Type': asset.mimeType || 'image/png',
    'Content-Length': asset.size,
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
  res.writeHead(200, headers);
  fs.createReadStream(asset.filePath).pipe(res);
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
  let storage = null;
  let jobRunner = null;
  let analysisRunner = null;
  let chatRunner = null;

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

  function abortActiveRunners() {
    jobRunner?.abortAll?.();
    analysisRunner?.abortAll?.();
    chatRunner?.abortAll?.();
  }

  function resetActiveContext() {
    abortActiveRunners();
    activeBoardPath = null;
    activeBoardName = null;
    storage = null;
    jobRunner = null;
    analysisRunner = null;
    chatRunner = null;
  }

  function buildRuntimeInfo() {
    return {
      workspaceDir: configStore.workspaceDir,
      projectsRegistryPath: workspaceFs.registryPath,
      httpOrigin: origin,
      appVersion,
      boardPath: activeBoardPath,
      boardName: activeBoardName,
      boardDir: storage?.dataDir || null,
      parentPath: activeBoardPath !== null ? getParentRelPath(activeBoardPath) : '',
    };
  }

  function buildActivityStatus() {
    const runningJobs = jobRunner?.getActiveCount?.() || 0;
    const runningAnalyses = analysisRunner?.getActiveCount?.() || 0;
    const chatStreaming = Boolean(chatRunner?.isStreaming?.());
    const details = [];
    if (runningJobs > 0) details.push(`${runningJobs} 个生图任务正在执行`);
    if (runningAnalyses > 0) details.push(`${runningAnalyses} 个画面分析正在进行`);
    if (chatStreaming) details.push('1 轮 Agent 对话正在回复');
    return {
      runningJobs,
      runningAnalyses,
      chatStreaming,
      totalActive: runningJobs + runningAnalyses + (chatStreaming ? 1 : 0),
      activeBoardPath,
      activeBoardName,
      details,
    };
  }

  function openBoardContext(relPath, { force = false } = {}) {
    const { normPath, absPath } = workspaceFs.resolvePath(relPath, {
      mustExist: true,
      mustBeDir: true,
      allowRoot: false,
    });
    if (!isBoardDir(absPath)) {
      throw createHttpError(`该目录不是画板（缺少 canvas.json）: ${normPath}`, 404);
    }
    if (!force && activeBoardPath === normPath && storage) {
      return { normPath, absPath };
    }

    abortActiveRunners();
    activeBoardPath = normPath;
    storage = new BoardStorage(absPath);
    storage.reconcileInterruptedState();
    activeBoardName = storage.loadCanvas().name || path.basename(absPath);
    const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);

    jobRunner = new JobRunner({
      storage,
      broadcast,
      formatAssetUrl: localAssetUrl,
      configStore,
      boardPath: normPath,
    });
    analysisRunner = new AnalysisRunner({
      storage,
      broadcast,
      formatAssetUrl: localAssetUrl,
      hydrate: hydrateCanvasUrls,
      configStore,
    });
    chatRunner = new AgentChatRunner({
      storage,
      httpOrigin: origin,
      token,
      broadcast,
      formatAssetUrl: localAssetUrl,
      boardPath: normPath,
      configStore,
    });

    return { normPath, absPath };
  }

  function ensureActiveBoard(requestedPath = null) {
    if (requestedPath !== null && requestedPath !== undefined && requestedPath !== '') {
      return openBoardContext(requestedPath);
    }
    if (activeBoardPath !== null && storage) {
      try {
        const check = workspaceFs.resolvePath(activeBoardPath, {
          mustExist: true,
          mustBeDir: true,
          allowRoot: false,
        });
        if (isBoardDir(check.absPath)) return check;
      } catch {
        // fall through to reset
      }
      resetActiveContext();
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

  function buildBoardBootstrapPayload(relPath, { newlyImportedCount = 0 } = {}) {
    const { normPath } = openBoardContext(relPath);
    const syncRes =
      newlyImportedCount > 0
        ? { canvas: storage.loadCanvas(), newlyImportedCount }
        : storage.syncExternalImages();
    const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
    const canvas = hydrateCanvasUrls(syncRes.canvas, localAssetUrl);
    const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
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
      jobs: storage.listJobs(localAssetUrl),
      providers: getProviderCatalog(configStore),
      config: configStore.getConfig(),
      chatSession: chatRunner.getSession(),
      runtimeInfo: buildRuntimeInfo(),
      localRuntimes: getLocalRuntimeStates(),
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

      if (req.method === 'POST' && pathname === '/api/fs/create-folder') {
        const body = await readJsonBody(req);
        const result = workspaceFs.createFolder(
          body.parentPath || '',
          body.name || '新建文件夹',
          body.baseDir || null,
          formatBoardAssetUrl
        );
        sendJson(req, res, 200, {
          ...result,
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
        sendJson(req, res, 200, buildBoardBootstrapPayload(created.relPath, { newlyImportedCount: 0 }));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/import-root') {
        const body = await readJsonBody(req);
        const imported = workspaceFs.importRoot(body.dirPath, formatBoardAssetUrl);
        sendJson(req, res, 200, {
          ...imported,
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/fs/convert-to-board') {
        const body = await readJsonBody(req);
        const converted = workspaceFs.convertToBoard(body.path);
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

        const isActiveTarget = activeBoardPath === normOld;
        const isActiveAncestor = Boolean(activeBoardPath && activeBoardPath.startsWith(`${normOld}/`));
        if (isActiveTarget || isActiveAncestor) {
          abortActiveRunners();
        }

        const renamed = workspaceFs.renameEntry(normOld, body.name, formatBoardAssetUrl);

        if (isActiveTarget) {
          openBoardContext(renamed.nextPath, { force: true });
        } else if (isActiveAncestor) {
          const suffix = activeBoardPath.slice(normOld.length);
          openBoardContext(`${renamed.nextPath}${suffix}`, { force: true });
        }

        sendJson(req, res, 200, {
          ...renamed,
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

        const affectsActive =
          activeBoardPath === normTarget ||
          Boolean(activeBoardPath && activeBoardPath.startsWith(`${normTarget}/`));
        if (affectsActive) {
          abortActiveRunners();
        }

        const deleted = workspaceFs.deleteEntry(
          normTarget,
          { deleteFromDisk: Boolean(body.deleteFromDisk) },
          formatBoardAssetUrl
        );
        if (affectsActive) {
          resetActiveContext();
        }

        sendJson(req, res, 200, {
          ...deleted,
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
          formatBoardAssetUrl
        );
        sendJson(req, res, 200, {
          ...updated,
          config: configStore.getConfig(),
          providers: getProviderCatalog(configStore),
          runtimeInfo: buildRuntimeInfo(),
        });
        return;
      }

      // ---- Single-Board API ----
      if (req.method === 'POST' && pathname === '/api/board/open') {
        const body = await readJsonBody(req);
        sendJson(req, res, 200, buildBoardBootstrapPayload(body.path));
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/sync-files') {
        const body = await readJsonBody(req);
        const { normPath } = ensureActiveBoard(body.path);
        const syncRes = storage.syncExternalImages();
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const canvas = hydrateCanvasUrls(syncRes.canvas, localAssetUrl);
        const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
        if (syncRes.newlyImportedCount > 0) {
          broadcast('canvas:updated', { canvas, source: 'folder-sync' });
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
        const { normPath } = ensureActiveBoard(body.path);
        const existing = storage.loadCanvas();
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const saved = hydrateCanvasUrls(
          storage.saveCanvas({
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
        activeBoardName = board.name;
        broadcast('canvas:updated', { canvas: saved, source: body.clientId || 'client' });
        sendJson(req, res, 200, {
          canvas: saved,
          board,
          siblingBoards: workspaceFs.getSiblingBoards(normPath, formatBoardAssetUrl),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/set-cover') {
        const body = await readJsonBody(req);
        const { normPath } = ensureActiveBoard(body.path || null);
        const rawFile = typeof body.file === 'string' ? body.file.trim() : '';
        if (!rawFile) {
          throw createHttpError('缺少封面图片文件路径', 400);
        }
        const asset = storage.getAsset(rawFile);
        if (!asset) {
          throw createHttpError('找不到该封面图片文件', 404);
        }
        const existing = storage.loadCanvas();
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const saved = hydrateCanvasUrls(
          storage.saveCanvas({
            ...existing,
            coverFile: asset.file,
          }),
          localAssetUrl
        );
        const board = workspaceFs.getBoardSummary(normPath, formatBoardAssetUrl);
        broadcast('canvas:updated', { canvas: saved, source: body.clientId || 'client' });
        sendJson(req, res, 200, {
          canvas: saved,
          board,
          siblingBoards: workspaceFs.getSiblingBoards(normPath, formatBoardAssetUrl),
        });
        return;
      }

      if (req.method === 'GET' && pathname === '/api/board/asset') {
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
          sendJson(req, res, 404, { error: 'Asset not found' });
          return;
        }
        serveAsset(res, asset, parsedUrl);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/board/upload') {
        const boardParam = parsedUrl.searchParams.get('board');
        const { normPath } = ensureActiveBoard(boardParam || null);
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

        const saved = storage.saveAssetFromBuffer(buffer, {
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
        abortActiveRunners();
        configStore.setWorkspaceDir(body.workspaceDir);
        resetActiveContext();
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
        if (!storage || !activeBoardPath) {
          sendJson(req, res, 409, { error: '请先打开一个画布项目' });
          return;
        }
        const body = await readJsonBody(req);
        const sourceNodeId = String(body.sourceNodeId || '').trim();
        let assetId = String(body.assetId || '').trim();
        const canvas = storage.loadCanvas();
        if (!assetId && sourceNodeId && canvas) {
          const srcNode = (canvas.nodes || []).find((n) => n.id === sourceNodeId);
          assetId = resolveNodeImageAsset(srcNode) || '';
        }
        const asset = assetId ? storage.getAsset(assetId) : null;
        if (!asset?.filePath || !fs.existsSync(asset.filePath)) {
          sendJson(req, res, 400, { error: '找不到用于人物识别的原图文件' });
          return;
        }
        const forceRefresh = Boolean(body.force);
        const cachePath = path.join(storage.meonDir, 'subject-cache.json');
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
              sourceUrl: formatBoardAssetUrl(activeBoardPath, asset.file || asset.assetId),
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
          storage.jobsDir,
          `detect-subjects-${crypto.randomUUID().slice(0, 8)}`
        );
        try {
          const detected = await detectPeopleInImage({
            imagePath: asset.filePath,
            provider: cfg?.analysisProvider || null,
            model: cfg?.analysisModel || null,
            jobDir,
            assetsDir: storage.assetsDir,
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
            sourceUrl: formatBoardAssetUrl(activeBoardPath, asset.file || asset.assetId),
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

      // ---- Agent Bridge CLI endpoints ----
      if (pathname.startsWith('/api/agent/')) {
        const body =
          req.method === 'POST'
            ? await readJsonBody(req, 4 * 1024 * 1024)
            : Object.fromEntries(parsedUrl.searchParams.entries());
        const { normPath } = ensureActiveBoard(body.path || body.boardPath || null);
        const localAssetUrl = (relFile) => formatBoardAssetUrl(normPath, relFile);
        const action = pathname.slice('/api/agent/'.length);
        const canvas = storage.loadCanvas();

        if (action === 'graph') {
          sendJson(req, res, 200, summarizeCanvasGraph(canvas, storage, localAssetUrl, normPath));
          return;
        }
        if (action === 'mutate') {
          const { canvas: saved, applied } = applyCanvasMutations(
            canvas,
            body.operations || [],
            storage,
            localAssetUrl
          );
          broadcast('canvas:updated', { canvas: saved, source: 'agent-chat' });
          sendJson(req, res, 200, {
            boardPath: normPath,
            applied,
            nodeCount: saved.nodes.length,
            edgeCount: saved.edges.length,
          });
          return;
        }
        if (action === 'attach-image') {
          const result = attachImageToNode(canvas, body, storage, localAssetUrl);
          broadcast('canvas:updated', { canvas: result.canvas, source: 'agent-chat' });
          chatRunner.recordAttachedImage({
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
        ensureActiveBoard(body.path || null);
        const result = await jobRunner.runAnnotatedEdit({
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

      // ---- Execution & Chat APIs ----
      if (req.method === 'POST' && pathname.startsWith('/api/')) {
        const body = await readJsonBody(req);
        if (pathname === '/api/run') {
          ensureActiveBoard(body.path || null);
          sendJson(req, res, 200, await jobRunner.runNodes(body.nodeIds));
          return;
        }
        if (pathname === '/api/cancel') {
          ensureActiveBoard(body.path || null);
          sendJson(req, res, 200, { job: jobRunner.cancelJob(body.jobId) });
          return;
        }
        if (pathname === '/api/analyze') {
          ensureActiveBoard(body.path || null);
          sendJson(
            req,
            res,
            200,
            analysisRunner.start({
              nodeId: body.nodeId,
              provider: body.provider,
              model: body.model,
            })
          );
          return;
        }
        if (pathname === '/api/chat/get') {
          ensureActiveBoard(body.path || null);
          sendJson(req, res, 200, { session: chatRunner.getSession() });
          return;
        }
        if (pathname === '/api/chat/send') {
          ensureActiveBoard(body.path || null);
          sendJson(req, res, 200, await chatRunner.sendMessage(body));
          return;
        }
        if (pathname === '/api/chat/stop') {
          ensureActiveBoard(body.path || null);
          sendJson(req, res, 200, { session: chatRunner.stopTurn() });
          return;
        }
        if (pathname === '/api/chat/reset') {
          ensureActiveBoard(body.path || null);
          sendJson(req, res, 200, { session: chatRunner.resetSession() });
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
      abortActiveRunners();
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
