#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod/v4';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { AgentChatRunner } from './agent-chat.mjs';
import { AnalysisRunner } from './analysis.mjs';
import {
  applyCanvasMutations,
  attachImageToNode,
  hydrateCanvasUrls,
  summarizeCanvasGraph,
} from './graph-mutations.mjs';
import { startLocalHttpServer } from './http-server.mjs';
import { JobRunner } from './job-runner.mjs';
import { discoverProviderCatalog, getProviderCatalog } from './providers/index.mjs';
import { CanvasStorage } from './storage.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const APP_URI = 'ui://node-canvas/app.html';

function parseDataDirArg(argv) {
  for (const arg of argv) {
    if (arg.startsWith('--data-dir=')) {
      return arg.slice('--data-dir='.length);
    }
  }
  const idx = argv.indexOf('--data-dir');
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  return path.join(os.homedir(), '.gemini', 'antigravity', 'plugin_data', 'node-canvas');
}

const DATA_DIR = parseDataDirArg(process.argv.slice(2));
const storage = new CanvasStorage(DATA_DIR);

let httpServer = null;
let jobRunner = null;
let chatRunner = null;
let analysisRunner = null;

function formatAssetUrl(assetId) {
  return httpServer.formatAssetUrl(assetId);
}

function buildBootstrapPayload(canvasId = null) {
  const targetId = canvasId && storage.canvasExists(canvasId) ? canvasId : storage.getActiveCanvasId();
  if (targetId) storage.setActiveCanvasId(targetId);
  const canvas = hydrateCanvasUrls(storage.loadCanvas(targetId), formatAssetUrl);
  return {
    httpOrigin: httpServer.origin,
    token: httpServer.token,
    canvases: storage.listCanvases(),
    activeCanvasId: targetId,
    canvas,
    jobs: storage.listJobs(targetId),
    providers: getProviderCatalog(),
    chatSession: targetId ? chatRunner.getSession(targetId) : null,
    runtimeInfo: {
      dataDir: DATA_DIR,
      mcpServerName: 'node-canvas_studio',
      httpOrigin: httpServer.origin,
    },
  };
}

function getAppHtmlPath() {
  return process.env.NODE_CANVAS_HTML || path.join(PROJECT_ROOT, 'dist', 'app.html');
}

async function handleAgentAction(action, body) {
  const targetId = body.canvasId || storage.getActiveCanvasId();
  const canvas = storage.loadCanvas(targetId);
  if (!canvas) throw new Error(`Canvas not found: ${targetId}`);

  if (action === 'graph') {
    return summarizeCanvasGraph(canvas, storage, formatAssetUrl);
  }
  if (action === 'mutate') {
    const { canvas: saved, applied } = applyCanvasMutations(
      canvas,
      body.operations || [],
      storage,
      formatAssetUrl
    );
    httpServer.broadcast('canvas:updated', { canvas: saved, source: 'agent-chat' });
    return {
      canvasId: saved.id,
      applied,
      nodeCount: saved.nodes.length,
      edgeCount: saved.edges.length,
    };
  }
  if (action === 'attach-image') {
    const result = attachImageToNode(canvas, body, storage, formatAssetUrl);
    httpServer.broadcast('canvas:updated', { canvas: result.canvas, source: 'agent-chat' });
    chatRunner.recordAttachedImage(result.canvas.id, {
      nodeId: result.nodeId,
      assetId: result.asset.assetId,
      url: result.asset.url,
      versionId: result.version.id,
      filename: result.asset.filename,
    });
    return {
      canvasId: result.canvas.id,
      nodeId: result.nodeId,
      versionId: result.version.id,
      assetId: result.asset.assetId,
      url: result.asset.url,
    };
  }
  throw new Error(`Unknown agent action: ${action}`);
}

async function handleDevAction(action, body) {
  switch (action) {
    case 'bootstrap':
      return buildBootstrapPayload(body.canvasId || null);
    case 'canvas/save': {
      const existing = storage.loadCanvas(body.canvasId);
      if (!existing) throw new Error(`Canvas not found: ${body.canvasId}`);
      const saved = hydrateCanvasUrls(
        storage.saveCanvas({
          ...existing,
          nodes: body.nodes ?? existing.nodes,
          edges: body.edges ?? existing.edges,
          viewport: body.viewport ?? existing.viewport,
        }),
        formatAssetUrl
      );
      httpServer.broadcast('canvas:updated', { canvas: saved, source: body.clientId || 'dev' });
      return { canvas: saved };
    }
    case 'canvas/create': {
      const created = hydrateCanvasUrls(
        storage.createCanvas(body.name || '新创意画布', body.fromTemplate || 'blank'),
        formatAssetUrl
      );
      return buildBootstrapPayload(created.id);
    }
    case 'canvas/rename': {
      storage.renameCanvas(body.canvasId, body.name);
      return buildBootstrapPayload(body.canvasId);
    }
    case 'canvas/delete': {
      const nextId = storage.deleteCanvas(body.canvasId);
      return buildBootstrapPayload(nextId);
    }
    case 'run':
      return jobRunner.runNodes(body.canvasId, body.nodeIds);
    case 'cancel':
      return { job: jobRunner.cancelJob(body.jobId) };
    case 'analyze':
      return analysisRunner.start({ canvasId: body.canvasId, nodeId: body.nodeId });
    case 'chat/get':
      return { session: chatRunner.getSession(body.canvasId || storage.getActiveCanvasId()) };
    case 'chat/send':
      return chatRunner.sendMessage(body);
    case 'chat/stop':
      return { session: chatRunner.stopTurn(body.canvasId || storage.getActiveCanvasId()) };
    case 'chat/reset':
      return { session: chatRunner.resetSession(body.canvasId || storage.getActiveCanvasId()) };
    case 'providers/refresh':
      return { providers: await discoverProviderCatalog({ forceRefresh: true }) };
    default:
      throw new Error(`Unknown dev action: ${action}`);
  }
}

httpServer = await startLocalHttpServer({
  storage,
  htmlPath: getAppHtmlPath(),
  onDevAction: handleDevAction,
  onAgentAction: handleAgentAction,
});

jobRunner = new JobRunner({
  storage,
  broadcast: (event, data) => httpServer.broadcast(event, data),
  formatAssetUrl,
});

analysisRunner = new AnalysisRunner({
  storage,
  broadcast: (event, data) => httpServer.broadcast(event, data),
  formatAssetUrl,
  hydrate: hydrateCanvasUrls,
});

chatRunner = new AgentChatRunner({
  storage,
  httpOrigin: httpServer.origin,
  token: httpServer.token,
  broadcast: (event, data) => httpServer.broadcast(event, data),
  formatAssetUrl,
});

const server = new McpServer({
  name: 'NodeCanvas',
  version: '1.0.0',
});

const RESOURCE_UI_META = {
  prefersBorder: false,
  csp: {
    resourceDomains: [httpServer.origin],
    connectDomains: [httpServer.origin],
  },
};

registerAppResource(
  server,
  'NodeCanvas Studio',
  APP_URI,
  {
    description: 'Interactive LibTV-style node-based infinite canvas for multi-prompt & multi-image generation',
    mimeType: RESOURCE_MIME_TYPE,
    _meta: { ui: RESOURCE_UI_META },
  },
  async () => {
    const htmlPath = getAppHtmlPath();
    const html = fs.existsSync(htmlPath)
      ? fs.readFileSync(htmlPath, 'utf8')
      : '<!doctype html><html><body><h3>NodeCanvas UI bundle not built yet. Run npm run build.</h3></body></html>';
    return {
      contents: [
        {
          uri: APP_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: html,
          _meta: { ui: RESOURCE_UI_META },
        },
      ],
    };
  }
);

function jsonResult(text, structuredContent) {
  return {
    content: [{ type: 'text', text }],
    structuredContent,
  };
}

// 1. Entrypoint tool (global sidebar + aux_pane side-pane)
registerAppTool(
  server,
  'open_node_canvas',
  {
    title: 'NodeCanvas',
    description:
      'Open the NodeCanvas node-based infinite canvas for multi-prompt & multi-image AI generation in the sidebar or side pane.',
    inputSchema: {
      canvasId: z.string().optional(),
    },
    _meta: {
      ui: {
        resourceUri: APP_URI,
        visibility: ['model', 'app'],
      },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'global', title: 'NodeCanvas' },
          { type: 'aux_pane', title: 'NodeCanvas' },
        ],
      },
    },
  },
  async ({ canvasId } = {}) => {
    const payload = buildBootstrapPayload(canvasId || null);
    return jsonResult(
      `NodeCanvas opened (canvas: "${payload.canvas?.name}", ${payload.canvas?.nodes?.length || 0} nodes).`,
      payload
    );
  }
);

// 2. App-only tools
registerAppTool(
  server,
  'app_get_bootstrap',
  {
    title: 'Get Canvas Bootstrap',
    description: 'Load canvases list, active canvas graph, jobs, and local provider status.',
    inputSchema: {
      canvasId: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId } = {}) => {
    const payload = buildBootstrapPayload(canvasId || null);
    return jsonResult('ok', payload);
  }
);

registerAppTool(
  server,
  'app_create_canvas',
  {
    title: 'Create Canvas',
    description: 'Create a new canvas and switch to it.',
    inputSchema: {
      name: z.string().optional(),
      fromTemplate: z.enum(['blank', 'starter']).optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ name, fromTemplate } = {}) => {
    const created = storage.createCanvas(name || '新创意画布', fromTemplate || 'blank');
    const payload = buildBootstrapPayload(created.id);
    return jsonResult(`Created canvas ${created.id}`, payload);
  }
);

registerAppTool(
  server,
  'app_rename_canvas',
  {
    title: 'Rename Canvas',
    description: 'Rename an existing canvas.',
    inputSchema: {
      canvasId: z.string(),
      name: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId, name }) => {
    storage.renameCanvas(canvasId, name);
    const payload = buildBootstrapPayload(canvasId);
    return jsonResult(`Renamed canvas ${canvasId}`, payload);
  }
);

registerAppTool(
  server,
  'app_delete_canvas',
  {
    title: 'Delete Canvas',
    description: 'Delete a canvas and switch to the next available canvas.',
    inputSchema: {
      canvasId: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId }) => {
    const nextId = storage.deleteCanvas(canvasId);
    const payload = buildBootstrapPayload(nextId);
    return jsonResult(`Deleted canvas ${canvasId}`, payload);
  }
);

registerAppTool(
  server,
  'app_save_graph',
  {
    title: 'Save Canvas Graph',
    description: 'Persist updated nodes, edges, and viewport atomically.',
    inputSchema: {
      canvasId: z.string(),
      nodes: z.array(z.any()),
      edges: z.array(z.any()),
      viewport: z.any().optional(),
      clientId: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId, nodes, edges, viewport, clientId }) => {
    const existing = storage.loadCanvas(canvasId);
    if (!existing) {
      throw new Error(`Canvas not found: ${canvasId}`);
    }
    const saved = hydrateCanvasUrls(
      storage.saveCanvas({
        ...existing,
        nodes,
        edges,
        viewport: viewport ?? existing.viewport,
      }),
      formatAssetUrl
    );
    httpServer.broadcast('canvas:updated', {
      canvas: saved,
      source: clientId || 'app',
    });
    return jsonResult('saved', {
      canvasId: saved.id,
      updatedAt: saved.updatedAt,
      canvases: storage.listCanvases(),
    });
  }
);

registerAppTool(
  server,
  'app_import_local_file',
  {
    title: 'Import Local Image File',
    description: 'Import a local image file into managed canvas assets.',
    inputSchema: {
      filePath: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ filePath }) => {
    const rec = storage.importAssetFromFile(filePath, { source: 'local-file' });
    return jsonResult('imported', {
      assetId: rec.assetId,
      url: httpServer.formatAssetUrl(rec.assetId),
      filePath: rec.filePath,
      filename: rec.filename,
      mimeType: rec.mimeType,
      size: rec.size,
    });
  }
);

registerAppTool(
  server,
  'app_run_nodes',
  {
    title: 'Run Generate Nodes',
    description: 'Queue and execute one or more Generate nodes in topological order.',
    inputSchema: {
      canvasId: z.string(),
      nodeIds: z.array(z.string()).optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId, nodeIds }) => {
    const result = await jobRunner.runNodes(canvasId, nodeIds || []);
    return jsonResult(
      `Queued ${result.jobs.length} job(s) (${result.awaitingAgentJobs.length} awaiting agent).`,
      result
    );
  }
);

registerAppTool(
  server,
  'app_analyze_image',
  {
    title: 'Analyze Image Into Prompts',
    description:
      'Analyze the active image of an image node and store transferable, subject-agnostic reference prompts (pose, art style, linework, composition, lighting, color) on it, exposed via prompt-out-<key> handles. Runs in background; result arrives via canvas update.',
    inputSchema: {
      canvasId: z.string(),
      nodeId: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId, nodeId }) => {
    const result = analysisRunner.start({ canvasId, nodeId });
    return jsonResult(`Analysis started for ${nodeId}`, result);
  }
);

registerAppTool(
  server,
  'app_cancel_job',
  {
    title: 'Cancel Generation Job',
    description: 'Cancel a running or queued generation job.',
    inputSchema: {
      jobId: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ jobId }) => {
    const job = jobRunner.cancelJob(jobId);
    return jsonResult(`Cancelled ${jobId}`, { job });
  }
);

registerAppTool(
  server,
  'app_get_jobs',
  {
    title: 'List Jobs',
    description: 'List generation jobs for the canvas.',
    inputSchema: {
      canvasId: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId } = {}) => {
    const jobs = storage.listJobs(canvasId || storage.getActiveCanvasId());
    return jsonResult('ok', { jobs });
  }
);

registerAppTool(
  server,
  'app_chat_get',
  {
    title: 'Get In-Canvas Agent Chat Session',
    description: 'Load chat history and active status for a canvas.',
    inputSchema: {
      canvasId: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId } = {}) => {
    const targetId = canvasId || storage.getActiveCanvasId();
    return jsonResult('ok', { session: chatRunner.getSession(targetId) });
  }
);

registerAppTool(
  server,
  'app_chat_send',
  {
    title: 'Send Message to In-Canvas Agent',
    description: 'Send a chat prompt with optional focused nodes to the streaming Agent Chat runner.',
    inputSchema: {
      canvasId: z.string(),
      text: z.string(),
      model: z.string().optional(),
      focusedNodeIds: z.array(z.string()).optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId, text, model, focusedNodeIds }) => {
    const result = await chatRunner.sendMessage({ canvasId, text, model, focusedNodeIds });
    return jsonResult('sent', result);
  }
);

registerAppTool(
  server,
  'app_chat_stop',
  {
    title: 'Stop Active Agent Chat Turn',
    description: 'Abort the currently streaming chat turn on a canvas.',
    inputSchema: {
      canvasId: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId }) => {
    const session = chatRunner.stopTurn(canvasId);
    return jsonResult('stopped', { session });
  }
);

registerAppTool(
  server,
  'app_chat_reset',
  {
    title: 'Reset In-Canvas Agent Chat Session',
    description: 'Clear chat history and start a fresh Agent conversation for this canvas.',
    inputSchema: {
      canvasId: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async ({ canvasId }) => {
    const session = chatRunner.resetSession(canvasId);
    return jsonResult('reset', { session });
  }
);

registerAppTool(
  server,
  'app_refresh_providers',
  {
    title: 'Refresh Local CLI Models',
    description: 'Re-discover all available models from local agy CLI and Codex CLI.',
    inputSchema: {},
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['app'] },
    },
  },
  async () => {
    const providers = await discoverProviderCatalog({ forceRefresh: true });
    return jsonResult('refreshed', { providers });
  }
);

// 3. Model + App tools (used by Antigravity Agent when collaborating with user)
registerAppTool(
  server,
  'canvas_get_graph',
  {
    title: 'Inspect Canvas Graph',
    description:
      'Read the current NodeCanvas graph, including prompt texts, reference image file paths, generate node resolved inputs, and pending awaiting_agent jobs.',
    inputSchema: {
      canvasId: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['model', 'app'] },
    },
  },
  async ({ canvasId } = {}) => {
    const targetId = canvasId || storage.getActiveCanvasId();
    const canvas = storage.loadCanvas(targetId);
    if (!canvas) throw new Error(`Canvas not found: ${targetId}`);
    const payload = summarizeCanvasGraph(canvas, storage, formatAssetUrl);
    return jsonResult(JSON.stringify(payload, null, 2), payload);
  }
);

registerAppTool(
  server,
  'canvas_mutate_graph',
  {
    title: 'Mutate Canvas Graph',
    description:
      'Add, update, delete, connect, disconnect, or auto-layout nodes on the live NodeCanvas. Changes immediately appear on the open canvas.',
    inputSchema: {
      canvasId: z.string().optional(),
      operations: z.array(
        z.object({
          op: z.enum(['add_node', 'update_node', 'delete_node', 'connect', 'disconnect', 'auto_layout']),
          id: z.string().optional(),
          type: z.enum(['prompt', 'image', 'concat', 'generate']).optional(),
          position: z.object({ x: z.number(), y: z.number() }).optional(),
          data: z.record(z.string(), z.any()).optional(),
          source: z.string().optional(),
          sourceHandle: z.string().optional(),
          target: z.string().optional(),
          targetHandle: z.string().optional(),
          edgeId: z.string().optional(),
        })
      ),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['model', 'app'] },
    },
  },
  async ({ canvasId, operations }) => {
    const targetId = canvasId || storage.getActiveCanvasId();
    const canvas = storage.loadCanvas(targetId);
    if (!canvas) throw new Error(`Canvas not found: ${targetId}`);

    const { canvas: saved, applied } = applyCanvasMutations(
      canvas,
      operations,
      storage,
      formatAssetUrl
    );
    httpServer.broadcast('canvas:updated', { canvas: saved, source: 'agent' });
    return jsonResult(`Applied ${applied.length} operation(s).`, {
      canvasId: saved.id,
      applied,
      nodeCount: saved.nodes.length,
      edgeCount: saved.edges.length,
    });
  }
);

registerAppTool(
  server,
  'canvas_get_job',
  {
    title: 'Get Generation Job Details',
    description:
      'Retrieve resolved prompt, negative constraints, aspect ratio, and reference image file paths for a pending generation job (or all awaiting_agent jobs).',
    inputSchema: {
      jobId: z.string().optional(),
      canvasId: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['model', 'app'] },
    },
  },
  async ({ jobId, canvasId } = {}) => {
    if (jobId) {
      const job = storage.getJob(jobId);
      if (!job) throw new Error(`Job not found: ${jobId}`);
      return jsonResult(JSON.stringify(job, null, 2), { job });
    }
    const targetCanvasId = canvasId || storage.getActiveCanvasId();
    const awaiting = storage
      .listJobs(targetCanvasId)
      .filter((j) => j.status === 'awaiting_agent');
    return jsonResult(JSON.stringify({ awaiting }, null, 2), { awaiting });
  }
);

registerAppTool(
  server,
  'canvas_complete_job',
  {
    title: 'Complete Generation Job',
    description:
      'Attach a generated local image file to a pending NodeCanvas job, saving a new version on the target Generate node and updating the live canvas.',
    inputSchema: {
      jobId: z.string(),
      imagePath: z.string(),
      summary: z.string().optional(),
      modelLabel: z.string().optional(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['model', 'app'] },
    },
  },
  async ({ jobId, imagePath, summary, modelLabel }) => {
    const job = await jobRunner.completeJobWithImageFile(jobId, imagePath, {
      summary: summary || '',
      modelLabel: modelLabel || 'Antigravity image-generator',
    });
    return jsonResult(`Job ${jobId} completed and attached to node ${job.nodeId}.`, { job });
  }
);

registerAppTool(
  server,
  'canvas_fail_job',
  {
    title: 'Fail Generation Job',
    description: 'Mark a pending NodeCanvas job as failed with an error message.',
    inputSchema: {
      jobId: z.string(),
      error: z.string(),
    },
    _meta: {
      ui: { resourceUri: APP_URI, visibility: ['model', 'app'] },
    },
  },
  async ({ jobId, error }) => {
    const job = jobRunner.failJob(jobId, error);
    return jsonResult(`Job ${jobId} marked failed.`, { job });
  }
);

// Warm up local CLI model catalog (non-blocking race so startup never stalls > 6s)
await Promise.race([
  discoverProviderCatalog(),
  new Promise((resolve) => setTimeout(resolve, 6000)),
]);

const transport = new StdioServerTransport();
await server.connect(transport);
