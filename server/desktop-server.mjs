#!/usr/bin/env node
/**
 * Meon Canvas local desktop HTTP/SSE server.
 * Pure local file-backed projects, zero cloud server, multi-CLI auto-routing.
 * Supports both direct Node/Electron utilityProcess execution and programmatic import.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { URL, fileURLToPath } from 'node:url';
import { AgentChatRunner } from './agent-chat.mjs';
import { AnalysisRunner } from './analysis.mjs';
import { ConfigStore, resolveDefaultWorkspaceDir } from './config-store.mjs';
import {
  applyCanvasMutations,
  attachImageToNode,
  hydrateCanvasUrls,
  summarizeCanvasGraph,
} from './graph-mutations.mjs';
import { JobRunner } from './job-runner.mjs';
import { ProjectManager } from './project-manager.mjs';
import {
  discoverProviderCatalog,
  getProviderCatalog,
  testProviderConnection,
} from './providers/index.mjs';
import { CanvasStorage } from './storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

function setCorsHeaders(res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Canvas-Token, X-File-Name');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
}

function sendJson(res, statusCode, payload) {
  setCorsHeaders(res);
  res.writeHead(statusCode, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(payload));
}

function readRawBody(req, maxBytes = 26 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('请求体过大（上限 26MB）'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readJsonBody(req, maxBytes = 6 * 1024 * 1024) {
  const raw = await readRawBody(req, maxBytes);
  if (raw.length === 0) return {};
  return JSON.parse(raw.toString('utf8'));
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
  appVersion = '1.0.0',
} = {}) {
  const configStore = new ConfigStore(workspaceDir, { persistPointer });
  const projectManager = new ProjectManager(configStore);
  const sseClients = new Set();

  let origin = '';
  let activeProjectId = null;
  let activeProjectMeta = null;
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

  function formatAssetUrl(assetId, projectId = activeProjectId) {
    if (projectId) {
      return `${origin}/api/projects/${encodeURIComponent(projectId)}/assets/${encodeURIComponent(assetId)}?token=${encodeURIComponent(token)}`;
    }
    return `${origin}/api/assets/${encodeURIComponent(assetId)}?token=${encodeURIComponent(token)}`;
  }

  function formatCoverUrl(projectId, assetId) {
    return formatAssetUrl(assetId, projectId);
  }

  function authorize(req, parsedUrl) {
    const qToken = parsedUrl.searchParams.get('token');
    const hToken = req.headers['x-canvas-token'];
    return qToken === token || hToken === token;
  }

  function openProjectContext(projectId) {
    const entry = projectManager.findProjectEntry(projectId);
    if (!entry) throw new Error(`找不到项目: ${projectId}`);
    if (activeProjectId === projectId && storage) {
      activeProjectMeta = entry.meta;
      return entry;
    }

    activeProjectId = entry.meta.id;
    activeProjectMeta = entry.meta;
    storage = new CanvasStorage(entry.dirPath);
    const localAssetUrl = (aid) => formatAssetUrl(aid, entry.meta.id);

    jobRunner = new JobRunner({
      storage,
      broadcast,
      formatAssetUrl: localAssetUrl,
      configStore,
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
      configStore,
    });

    return entry;
  }

  function ensureActiveProject(requestedProjectId = null) {
    if (requestedProjectId) {
      return openProjectContext(requestedProjectId);
    }
    if (activeProjectId && storage) {
      const stillExists = projectManager.findProjectEntry(activeProjectId);
      if (stillExists) return stillExists;
      activeProjectId = null;
      activeProjectMeta = null;
      storage = null;
      jobRunner = null;
      analysisRunner = null;
      chatRunner = null;
    }
    throw new Error('请先打开或创建一个项目');
  }

  function buildProjectsPayload() {
    return {
      workspaceDir: configStore.workspaceDir,
      projects: projectManager.listProjects(formatCoverUrl),
      config: configStore.getConfig(),
      providers: getProviderCatalog(configStore),
      runtimeInfo: {
        workspaceDir: configStore.workspaceDir,
        httpOrigin: origin,
        appVersion,
        projectId: activeProjectId,
        projectName: activeProjectMeta?.name || null,
        projectDir: storage?.dataDir || null,
      },
    };
  }

  function buildBootstrapPayload(projectId = null, canvasId = null) {
    const entry = ensureActiveProject(projectId);
    const targetId =
      canvasId && storage.canvasExists(canvasId) ? canvasId : storage.getActiveCanvasId();
    if (targetId) storage.setActiveCanvasId(targetId);
    const rawCanvas = storage.loadCanvas(targetId);
    const localAssetUrl = (aid) => formatAssetUrl(aid, entry.meta.id);
    const canvas = hydrateCanvasUrls(rawCanvas, localAssetUrl);
    const summary = projectManager.getProjectSummary(entry.meta.id, formatCoverUrl);

    return {
      httpOrigin: origin,
      token,
      project: summary,
      projects: projectManager.listProjects(formatCoverUrl),
      canvases: storage.listCanvases(),
      activeCanvasId: targetId,
      canvas,
      jobs: storage.listJobs(targetId),
      providers: getProviderCatalog(configStore),
      config: configStore.getConfig(),
      chatSession: targetId ? chatRunner.getSession(targetId) : null,
      runtimeInfo: {
        workspaceDir: configStore.workspaceDir,
        httpOrigin: origin,
        appVersion,
        projectId: entry.meta.id,
        projectName: entry.meta.name,
        projectDir: entry.dirPath,
      },
    };
  }

  const server = http.createServer(async (req, res) => {
    try {
      setCorsHeaders(res);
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
        sendJson(res, 200, {
          ok: true,
          app: 'meon-canvas',
          version: appVersion,
          workspaceDir: configStore.workspaceDir,
        });
        return;
      }

      if (pathname.startsWith('/api/')) {
        if (!authorize(req, parsedUrl)) {
          sendJson(res, 401, { error: 'Unauthorized' });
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

      // Project-scoped asset serving (works for ProjectHub covers even when another project is open)
      const projAssetMatch = pathname.match(/^\/api\/projects\/([^/]+)\/assets\/([^/]+)$/);
      if (req.method === 'GET' && projAssetMatch) {
        const projectId = decodeURIComponent(projAssetMatch[1]);
        const assetId = decodeURIComponent(projAssetMatch[2]);
        const projectDir = projectManager.getProjectDir(projectId);
        if (!projectDir) {
          sendJson(res, 404, { error: 'Project not found' });
          return;
        }
        const tempStorage =
          activeProjectId === projectId && storage ? storage : new CanvasStorage(projectDir);
        const asset = tempStorage.getAsset(assetId);
        if (!asset) {
          sendJson(res, 404, { error: 'Asset not found' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': asset.mimeType || 'image/png',
          'Content-Length': asset.size,
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        fs.createReadStream(asset.filePath).pipe(res);
        return;
      }

      if (req.method === 'GET' && pathname.startsWith('/api/assets/')) {
        ensureActiveProject();
        const assetId = decodeURIComponent(pathname.slice('/api/assets/'.length));
        const asset = storage.getAsset(assetId);
        if (!asset) {
          sendJson(res, 404, { error: 'Asset not found' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': asset.mimeType || 'image/png',
          'Content-Length': asset.size,
          'Cache-Control': 'public, max-age=31536000, immutable',
        });
        fs.createReadStream(asset.filePath).pipe(res);
        return;
      }

      if (req.method === 'POST' && pathname === '/api/assets/upload') {
        const entry = ensureActiveProject(parsedUrl.searchParams.get('projectId') || null);
        const raw = await readRawBody(req);
        const contentType = String(req.headers['content-type'] || '').toLowerCase();
        let buffer = raw;
        let filename = decodeURIComponent(String(req.headers['x-file-name'] || 'upload.png'));
        let mimeType = contentType.startsWith('image/') ? contentType.split(';')[0] : null;

        if (contentType.includes('application/json')) {
          const body = JSON.parse(raw.toString('utf8'));
          filename = body.filename || filename;
          const dataUrl = String(body.dataUrl || '');
          const match = /^data:([^;]+);base64,(.+)$/i.exec(dataUrl);
          if (!match) {
            sendJson(res, 400, { error: 'Invalid dataUrl payload' });
            return;
          }
          mimeType = match[1];
          buffer = Buffer.from(match[2], 'base64');
        }

        const saved = storage.saveAssetFromBuffer(buffer, {
          filename,
          mimeType,
          source: 'upload',
        });
        projectManager.touchProject(entry.meta.id);
        sendJson(res, 200, {
          assetId: saved.assetId,
          url: formatAssetUrl(saved.assetId, entry.meta.id),
          filePath: saved.filePath,
          filename: saved.filename,
          mimeType: saved.mimeType,
          size: saved.size,
        });
        return;
      }

      // Workspace & Projects API
      if (pathname === '/api/projects' && req.method === 'GET') {
        sendJson(res, 200, buildProjectsPayload());
        return;
      }

      if (pathname === '/api/projects/create' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const created = projectManager.createProject(body.name || '新项目', formatCoverUrl);
        const bootstrap = buildBootstrapPayload(created.id, null);
        sendJson(res, 200, { ...bootstrap, createdProject: created });
        return;
      }

      if (pathname === '/api/projects/open' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const bootstrap = buildBootstrapPayload(body.projectId, body.canvasId || null);
        sendJson(res, 200, bootstrap);
        return;
      }

      if (pathname === '/api/projects/rename' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const updated = projectManager.renameProject(body.projectId, body.name, formatCoverUrl);
        if (activeProjectId === body.projectId) {
          activeProjectMeta = { ...activeProjectMeta, name: updated.name, folderName: updated.folderName };
          storage = new CanvasStorage(updated.dirPath);
        }
        sendJson(res, 200, {
          project: updated,
          ...buildProjectsPayload(),
        });
        return;
      }

      if (pathname === '/api/projects/delete' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const result = projectManager.deleteProject(body.projectId);
        if (activeProjectId === body.projectId) {
          activeProjectId = null;
          activeProjectMeta = null;
          storage = null;
          jobRunner = null;
          analysisRunner = null;
          chatRunner = null;
        }
        sendJson(res, 200, {
          ...result,
          ...buildProjectsPayload(),
        });
        return;
      }

      if (pathname === '/api/workspace/set' && req.method === 'POST') {
        const body = await readJsonBody(req);
        configStore.setWorkspaceDir(body.workspaceDir);
        activeProjectId = null;
        activeProjectMeta = null;
        storage = null;
        jobRunner = null;
        analysisRunner = null;
        chatRunner = null;
        sendJson(res, 200, buildProjectsPayload());
        return;
      }

      if (pathname === '/api/config/update' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const config = configStore.updateConfig(body);
        sendJson(res, 200, {
          config,
          providers: getProviderCatalog(configStore),
        });
        return;
      }

      // Providers (CLI auto-discovery & one-click integration)
      if (pathname === '/api/providers/refresh' && req.method === 'POST') {
        const providers = await discoverProviderCatalog({ forceRefresh: true, configStore });
        sendJson(res, 200, { providers, config: configStore.getConfig() });
        return;
      }

      if (pathname === '/api/providers/connect' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const test = await testProviderConnection(body.providerId, {
          customPath: body.customPath,
          configStore,
        });
        if (!test.ok) {
          sendJson(res, 400, { error: test.message, test });
          return;
        }
        configStore.setCliIntegration(body.providerId, {
          enabled: true,
          customPath: body.customPath !== undefined ? body.customPath : undefined,
        });
        const providers = await discoverProviderCatalog({ forceRefresh: false, configStore });
        sendJson(res, 200, { providers, config: configStore.getConfig(), test });
        return;
      }

      if (pathname === '/api/providers/disconnect' && req.method === 'POST') {
        const body = await readJsonBody(req);
        configStore.setCliIntegration(body.providerId, { enabled: false });
        const providers = getProviderCatalog(configStore);
        sendJson(res, 200, { providers, config: configStore.getConfig() });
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
        sendJson(res, 200, { providers, config: configStore.getConfig() });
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
        sendJson(res, 200, { test, providers, config: configStore.getConfig() });
        return;
      }

      // Agent Bridge CLI endpoints (called by connected local CLIs)
      if (pathname.startsWith('/api/agent/')) {
        const entry = ensureActiveProject();
        const localAssetUrl = (aid) => formatAssetUrl(aid, entry.meta.id);
        const action = pathname.slice('/api/agent/'.length);
        const body =
          req.method === 'POST'
            ? await readJsonBody(req, 4 * 1024 * 1024)
            : Object.fromEntries(parsedUrl.searchParams.entries());
        const targetId = body.canvasId || storage.getActiveCanvasId();
        const canvas = storage.loadCanvas(targetId);
        if (!canvas) throw new Error(`Canvas not found: ${targetId}`);

        if (action === 'graph') {
          sendJson(res, 200, summarizeCanvasGraph(canvas, storage, localAssetUrl));
          return;
        }
        if (action === 'mutate') {
          const { canvas: saved, applied } = applyCanvasMutations(
            canvas,
            body.operations || [],
            storage,
            localAssetUrl
          );
          projectManager.touchProject(entry.meta.id);
          broadcast('canvas:updated', { canvas: saved, source: 'agent-chat' });
          sendJson(res, 200, {
            canvasId: saved.id,
            applied,
            nodeCount: saved.nodes.length,
            edgeCount: saved.edges.length,
          });
          return;
        }
        if (action === 'attach-image') {
          const result = attachImageToNode(canvas, body, storage, localAssetUrl);
          projectManager.touchProject(entry.meta.id);
          broadcast('canvas:updated', { canvas: result.canvas, source: 'agent-chat' });
          chatRunner.recordAttachedImage(result.canvas.id, {
            nodeId: result.nodeId,
            assetId: result.asset.assetId,
            url: result.asset.url,
            versionId: result.version.id,
            filename: result.asset.filename,
          });
          sendJson(res, 200, {
            canvasId: result.canvas.id,
            nodeId: result.nodeId,
            versionId: result.version.id,
            assetId: result.asset.assetId,
            url: result.asset.url,
          });
          return;
        }
        sendJson(res, 404, { error: `Unknown agent action: ${action}` });
        return;
      }

      // Canvas & Execution APIs
      if (req.method === 'POST' && pathname.startsWith('/api/')) {
        const body = await readJsonBody(req);
        if (pathname === '/api/canvas/bootstrap') {
          sendJson(res, 200, buildBootstrapPayload(body.projectId || null, body.canvasId || null));
          return;
        }
        if (pathname === '/api/canvas/save') {
          const entry = ensureActiveProject(body.projectId || null);
          const existing = storage.loadCanvas(body.canvasId);
          if (!existing) throw new Error(`Canvas not found: ${body.canvasId}`);
          const localAssetUrl = (aid) => formatAssetUrl(aid, entry.meta.id);
          const saved = hydrateCanvasUrls(
            storage.saveCanvas({
              ...existing,
              nodes: body.nodes ?? existing.nodes,
              edges: body.edges ?? existing.edges,
              viewport: body.viewport ?? existing.viewport,
            }),
            localAssetUrl
          );
          projectManager.touchProject(entry.meta.id);
          broadcast('canvas:updated', { canvas: saved, source: body.clientId || 'client' });
          sendJson(res, 200, {
            canvas: saved,
            canvases: storage.listCanvases(),
          });
          return;
        }
        if (pathname === '/api/canvas/create') {
          const entry = ensureActiveProject(body.projectId || null);
          const created = storage.createCanvas(body.name || '新画布', 'blank');
          projectManager.touchProject(entry.meta.id);
          sendJson(res, 200, buildBootstrapPayload(entry.meta.id, created.id));
          return;
        }
        if (pathname === '/api/canvas/rename') {
          const entry = ensureActiveProject(body.projectId || null);
          storage.renameCanvas(body.canvasId, body.name);
          projectManager.touchProject(entry.meta.id);
          sendJson(res, 200, buildBootstrapPayload(entry.meta.id, body.canvasId));
          return;
        }
        if (pathname === '/api/canvas/delete') {
          const entry = ensureActiveProject(body.projectId || null);
          const nextId = storage.deleteCanvas(body.canvasId);
          projectManager.touchProject(entry.meta.id);
          sendJson(res, 200, buildBootstrapPayload(entry.meta.id, nextId));
          return;
        }
        if (pathname === '/api/run') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, await jobRunner.runNodes(body.canvasId, body.nodeIds));
          return;
        }
        if (pathname === '/api/cancel') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, { job: jobRunner.cancelJob(body.jobId) });
          return;
        }
        if (pathname === '/api/analyze') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, analysisRunner.start({ canvasId: body.canvasId, nodeId: body.nodeId }));
          return;
        }
        if (pathname === '/api/chat/get') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, { session: chatRunner.getSession(body.canvasId || storage.getActiveCanvasId()) });
          return;
        }
        if (pathname === '/api/chat/send') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, await chatRunner.sendMessage(body));
          return;
        }
        if (pathname === '/api/chat/stop') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, { session: chatRunner.stopTurn(body.canvasId || storage.getActiveCanvasId()) });
          return;
        }
        if (pathname === '/api/chat/reset') {
          ensureActiveProject(body.projectId || null);
          sendJson(res, 200, { session: chatRunner.resetSession(body.canvasId || storage.getActiveCanvasId()) });
          return;
        }
      }

      sendJson(res, 404, { error: 'Not found' });
    } catch (err) {
      sendJson(res, 500, {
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

  // Warm up local CLI scan asynchronously so server startup responds instantly
  void discoverProviderCatalog({ forceRefresh: false, configStore }).catch(() => {});

  return {
    server,
    port: actualPort,
    origin,
    token,
    configStore,
    projectManager,
    broadcast,
    close: async () => {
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
    return process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isDirectMain) {
  const argv = process.argv.slice(2);
  const workspaceDir = parseArgValue(argv, 'workspace') || resolveDefaultWorkspaceDir();
  const port = Number(parseArgValue(argv, 'port') || process.env.MEON_CANVAS_PORT || 0);
  const token = parseArgValue(argv, 'token') || crypto.randomBytes(24).toString('hex');
  const htmlPath = parseArgValue(argv, 'html') || process.env.MEON_CANVAS_HTML || path.join(PROJECT_ROOT, 'dist', 'app.html');
  const appVersion = parseArgValue(argv, 'version') || '1.0.0';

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
  console.log(`[Meon Canvas] Local server listening at ${instance.origin}`);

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
}
