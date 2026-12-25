import {
  addEdge,
  applyEdgeChanges,
  applyNodeChanges,
  type Connection,
  type EdgeChange,
  type NodeChange,
  type Viewport,
} from '@xyflow/react';
import { create } from 'zustand';
import { autoLayoutNodesClient, resolveImageInputsPreview, resolvePromptPreview, validateEdgeClient } from '../lib/dag';
import { snapCoord, snapPosition } from '../lib/grid';
import { describeJobError } from '../lib/job-error';
import { mcpBridge, type HostCapabilitiesInfo } from '../lib/mcp-client';
import type {
  BootstrapPayload,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasSummary,
  ChatSession,
  GenerationJob,
  LightboxState,
  ProviderInfo,
  RuntimeInfo,
} from '../types';

const CLIENT_ID = `client-${Math.random().toString(36).slice(2, 10)}`;

interface ToastMessage {
  id: string;
  type: 'info' | 'success' | 'error';
  text: string;
}

interface GraphSnapshot {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

function cloneSnapshot(nodes: CanvasNode[], edges: CanvasEdge[]): GraphSnapshot {
  return {
    nodes: JSON.parse(JSON.stringify(nodes)) as CanvasNode[],
    edges: JSON.parse(JSON.stringify(edges)) as CanvasEdge[],
  };
}

interface CanvasStoreState {
  ready: boolean;
  loading: boolean;
  savingState: 'idle' | 'saving' | 'saved' | 'error';
  httpOrigin: string;
  token: string;
  canvases: CanvasSummary[];
  activeCanvasId: string | null;
  canvasName: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  viewport: Viewport;
  jobs: Record<string, GenerationJob>;
  providers: ProviderInfo[];
  capabilities: HostCapabilitiesInfo;
  lightbox: LightboxState | null;
  toasts: ToastMessage[];
  layoutTick: number;

  showMiniMap: boolean;
  interactionMode: 'select' | 'pan';
  refreshingProviders: boolean;
  shortcutsOpen: boolean;
  searchOpen: boolean;
  settingsOpen: boolean;
  runtimeInfo: RuntimeInfo | null;
  past: GraphSnapshot[];
  future: GraphSnapshot[];

  chatOpen: boolean;
  chatSession: ChatSession | null;
  chatFocusedNodeIds: string[];
  chatModel: string;

  initialize: () => Promise<void>;
  applyBootstrap: (payload: BootstrapPayload) => void;
  setCapabilities: (caps: HostCapabilitiesInfo) => void;
  handleSseCanvasUpdated: (canvas: CanvasDocument, source?: string) => void;
  handleSseJobUpdated: (job: GenerationJob) => void;
  handleSseChatUpdated: (session: ChatSession) => void;
  handleSseChatDelta: (delta: { canvasId: string; messageId: string; text: string }) => void;

  pushToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;

  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void;
  onConnect: (connection: Connection) => void;
  setViewport: (vp: Viewport) => void;

  addNode: (
    type: CanvasNode['type'],
    position: { x: number; y: number },
    initialData?: Record<string, unknown>
  ) => CanvasNode;
  updateNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
  deleteSelected: () => void;
  deleteNode: (nodeId: string) => void;
  duplicateSelected: () => void;
  duplicateNode: (nodeId: string) => void;
  cloneNodeInPlace: (nodeId: string) => CanvasNode | null;
  autoLayout: () => void;
  mergeConnectSelected: () => void;
  matrixConnectSelected: () => void;
  removeInlineRef: (nodeId: string, assetId: string) => void;
  removeEdges: (edgeIds: string[]) => void;
  pushHistory: () => void;
  undo: () => void;
  redo: () => void;

  switchCanvas: (canvasId: string) => Promise<void>;
  createCanvas: (name: string, fromTemplate?: 'blank' | 'starter') => Promise<void>;
  renameCanvas: (name: string) => Promise<void>;
  deleteCurrentCanvas: () => Promise<void>;

  uploadImageFile: (
    file: File,
    options?: {
      nodeId?: string;
      position?: { x: number; y: number };
      mode?: 'main' | 'inlineRef';
      connectToNodeId?: string;
    }
  ) => Promise<void>;
  runNodes: (nodeIds?: string[]) => Promise<void>;
  cancelJob: (jobId: string) => Promise<void>;
  sendNodeToAgentChat: (nodeId: string, customNote?: string) => Promise<void>;
  forwardNodeToHostChat: (nodeId: string, customNote?: string) => Promise<void>;
  syncSelectionToAgentContext: () => Promise<void>;

  openChatWithNode: (nodeId?: string) => void;
  toggleChat: () => void;
  setChatModel: (model: string) => void;
  attachSelectedNodesToChat: () => void;
  toggleChatNode: (nodeId: string) => void;
  detachChatNode: (nodeId: string) => void;
  sendChatMessage: (text: string) => Promise<void>;
  stopChatTurn: () => Promise<void>;
  resetChatSession: () => Promise<void>;

  toggleMiniMap: () => void;
  setInteractionMode: (mode: 'select' | 'pan') => void;
  toggleShortcuts: () => void;
  setShortcutsOpen: (open: boolean) => void;
  setSearchOpen: (open: boolean) => void;
  toggleSettings: () => void;
  setSettingsOpen: (open: boolean) => void;
  refreshProviders: () => Promise<void>;

  openLightbox: (state: LightboxState) => void;
  closeLightbox: () => void;

  analyzeImageNode: (imageNodeId: string) => Promise<void>;
  toggleAnalysisExpanded: (imageNodeId: string) => void;
  updateAnalysisDimension: (imageNodeId: string, key: string, prompt: string) => void;
  referenceAnalysisDimension: (imageNodeId: string, key: string) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let eventSource: EventSource | null = null;

const ANALYSIS_COLUMN_GAP = 450;

/** Find a free spot at column `x`, starting at `y`, below any overlapping node in that column. */
function findFreeSlot(nodes: CanvasNode[], x: number, y: number, height = 320): { x: number; y: number } {
  const spawnX = snapCoord(x);
  let spawnY = snapCoord(y);
  const column = nodes.filter((n) => Math.abs(n.position.x - spawnX) < 260);
  const overlaps = (top: number) =>
    column.some(
      (n) => n.position.y < top + height && n.position.y + (n.measured?.height ?? 280) > top - 40
    );
  if (overlaps(spawnY)) {
    spawnY = snapCoord(Math.max(...column.map((n) => n.position.y + (n.measured?.height ?? 280))) + 40);
  }
  return { x: spawnX, y: spawnY };
}

async function flushSaveNow(state: CanvasStoreState) {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!state.activeCanvasId) return;
  await mcpBridge.callTool('app_save_graph', {
    canvasId: state.activeCanvasId,
    nodes: state.nodes,
    edges: state.edges,
    viewport: state.viewport,
    clientId: CLIENT_ID,
  });
}

function scheduleSave(get: () => CanvasStoreState, set: (partial: Partial<CanvasStoreState>) => void) {
  if (saveTimer) clearTimeout(saveTimer);
  set({ savingState: 'saving' });
  saveTimer = setTimeout(async () => {
    const state = get();
    if (!state.activeCanvasId) return;
    try {
      const res = await mcpBridge.callTool<{ canvases?: CanvasSummary[] }>('app_save_graph', {
        canvasId: state.activeCanvasId,
        nodes: state.nodes,
        edges: state.edges,
        viewport: state.viewport,
        clientId: CLIENT_ID,
      });
      set({
        savingState: 'saved',
        ...(res.canvases ? { canvases: res.canvases } : {}),
      });
    } catch (err) {
      set({ savingState: 'error' });
      state.pushToast('error', `自动保存失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, 420);
}

function connectSse(
  httpOrigin: string,
  token: string,
  onCanvasUpdated: (canvas: CanvasDocument, source?: string) => void,
  onJobUpdated: (job: GenerationJob) => void,
  onChatUpdated: (session: ChatSession) => void,
  onChatDelta: (delta: { canvasId: string; messageId: string; text: string }) => void
) {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
  const url = `${httpOrigin}/api/events?token=${encodeURIComponent(token)}`;
  const es = new EventSource(url);
  es.addEventListener('canvas:updated', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data);
      if (parsed?.canvas) onCanvasUpdated(parsed.canvas, parsed.source);
    } catch {
      // ignore malformed event
    }
  });
  es.addEventListener('job:updated', (ev) => {
    try {
      const job = JSON.parse((ev as MessageEvent).data) as GenerationJob;
      if (job?.id) onJobUpdated(job);
    } catch {
      // ignore
    }
  });
  es.addEventListener('chat:updated', (ev) => {
    try {
      const session = JSON.parse((ev as MessageEvent).data) as ChatSession;
      if (session?.canvasId) onChatUpdated(session);
    } catch {
      // ignore
    }
  });
  es.addEventListener('chat:delta', (ev) => {
    try {
      const delta = JSON.parse((ev as MessageEvent).data) as {
        canvasId: string;
        messageId: string;
        text: string;
      };
      if (delta?.messageId) onChatDelta(delta);
    } catch {
      // ignore
    }
  });
  eventSource = es;
}

function makeDefaultNodeData(type: CanvasNode['type'], initialData: Record<string, unknown> = {}) {
  if (type === 'prompt') {
    return {
      title: '提示词',
      role: 'main',
      text: '',
      ...initialData,
    };
  }
  if (type === 'image') {
    return {
      title: '参考图',
      role: 'reference',
      assetId: null,
      url: null,
      filename: null,
      ...initialData,
    };
  }
  if (type === 'concat') {
    return {
      title: '提示词合并',
      separator: ', ',
      extraText: '',
      slotOrder: [],
      ...initialData,
    };
  }
  return {
    title: '图片',
    role: 'reference',
    provider: 'antigravity-cli',
    model: 'gemini-4-carbon-medium',
    aspectRatio: 'auto',
    count: 1,
    extraPrompt: '',
    inlineRefs: [],
    versions: [],
    activeVersionId: null,
    ...initialData,
  };
}

function normalizeLegacyImageNodes(nodes: CanvasNode[], defaultModel: string): CanvasNode[] {
  return nodes.map((n) => {
    const snappedPos = snapPosition(n.position);
    if (n.type !== 'image') {
      return { ...n, position: snappedPos };
    }
    const versions =
      n.data.assetId && n.data.url
        ? [
            {
              id: `ver-upload-${n.id}`,
              assetId: n.data.assetId,
              url: n.data.url,
              createdAt: new Date().toISOString(),
              provider: 'upload',
              model: n.data.filename || '本地上传',
              promptSnapshot: '',
            },
          ]
        : [];
    return {
      ...n,
      position: snappedPos,
      type: 'generate',
      data: {
        title: n.data.title || '图片',
        role: n.data.role || 'reference',
        provider: 'antigravity-cli',
        model: defaultModel,
        aspectRatio: 'auto',
        count: 1,
        extraPrompt: '',
        inlineRefs: [],
        versions,
        activeVersionId: versions[0]?.id || null,
      },
    } as CanvasNode;
  });
}

/**
 * v2.6 stored analysis as a separate `analysis` node. Fold it back into its source image node:
 * keep only transferable dimensions (drop subject/scene, which leaked the original subject),
 * rewire their edges onto the image node's `prompt-out-<key>` handles, and flag as legacy.
 */
function migrateLegacyAnalysisNodes(
  nodes: CanvasNode[],
  edges: CanvasEdge[]
): { nodes: CanvasNode[]; edges: CanvasEdge[]; changed: boolean } {
  type LegacyNode = { id: string; type: string; data: Record<string, unknown> };
  const legacy = (nodes as unknown as LegacyNode[]).filter((n) => n.type === 'analysis');
  if (legacy.length === 0) return { nodes, edges, changed: false };
  const KEEP = new Set(['style', 'composition', 'lighting', 'color']);
  const legacyIds = new Set(legacy.map((n) => n.id));
  const sourceOf = new Map<string, string>();
  const patches = new Map<string, Record<string, unknown>>();
  for (const a of legacy) {
    const srcId = String(a.data.sourceNodeId || edges.find((e) => e.target === a.id)?.source || '');
    if (!srcId) continue;
    sourceOf.set(a.id, srcId);
    const dims = (Array.isArray(a.data.dimensions) ? a.data.dimensions : []) as Array<{ key: string }>;
    patches.set(srcId, {
      status: 'done',
      dimensions: dims.filter((d) => KEEP.has(d.key)),
      legacy: true,
      expanded: false,
    });
  }
  const nextNodes = nodes
    .filter((n) => !legacyIds.has(n.id))
    .map((n) =>
      n.type === 'generate' && patches.has(n.id) && !n.data.analysis
        ? ({ ...n, data: { ...n.data, analysis: patches.get(n.id) } } as CanvasNode)
        : n
    );
  const nextEdges: CanvasEdge[] = [];
  for (const e of edges) {
    if (legacyIds.has(e.target)) continue;
    if (!legacyIds.has(e.source)) {
      nextEdges.push(e);
      continue;
    }
    const srcId = sourceOf.get(e.source);
    const handle = String(e.sourceHandle || '');
    const key = handle.startsWith('prompt-out-') ? handle.slice('prompt-out-'.length) : 'all';
    if (!srcId || (key !== 'all' && !KEEP.has(key))) continue;
    nextEdges.push({ ...e, id: `${e.id}-m`, source: srcId, sourceHandle: `prompt-out-${key}` });
  }
  return { nodes: nextNodes, edges: nextEdges, changed: true };
}

export const useCanvasStore = create<CanvasStoreState>((set, get) => ({
  ready: false,
  loading: true,
  savingState: 'idle',
  httpOrigin: '',
  token: '',
  canvases: [],
  activeCanvasId: null,
  canvasName: 'NodeCanvas',
  nodes: [],
  edges: [],
  viewport: { x: 40, y: 40, zoom: 0.92 },
  jobs: {},
  providers: [],
  capabilities: mcpBridge.getCapabilities(),
  lightbox: null,
  toasts: [],
  layoutTick: 0,

  showMiniMap: false,
  interactionMode: 'select',
  refreshingProviders: false,
  shortcutsOpen: false,
  searchOpen: false,
  settingsOpen: false,
  runtimeInfo: null,
  past: [],
  future: [],

  chatOpen: false,
  chatSession: null,
  chatFocusedNodeIds: [],
  chatModel: 'gemini-4-carbon-medium',

  pushToast: (type, text) => {
    const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    set((s) => ({ toasts: [...s.toasts.slice(-3), { id, type, text }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 3600);
  },

  dismissToast: (id) => {
    set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
  },

  setCapabilities: (capabilities) => {
    set({ capabilities });
  },

  applyBootstrap: (payload) => {
    const jobsMap: Record<string, GenerationJob> = {};
    for (const j of payload.jobs || []) {
      jobsMap[j.id] = j;
    }
    const prevOrigin = get().httpOrigin;
    const prevToken = get().token;
    const agyModels = (payload.providers || []).find((p) => p.id === 'antigravity-cli')?.models || [];
    const candidateChatModel =
      payload.chatSession?.model || get().chatModel || agyModels[0]?.id || 'gemini-4-carbon-medium';
    const resolvedChatModel =
      agyModels.length > 0 && !agyModels.some((m) => m.id === candidateChatModel)
        ? agyModels[0].id
        : candidateChatModel;

    const defaultAgyModel = agyModels[0]?.id || 'gemini-4-carbon-medium';
    const rawNodes = normalizeLegacyImageNodes(
      (payload.canvas?.nodes || []) as CanvasNode[],
      defaultAgyModel
    );
    const genNodeIds = new Set(rawNodes.filter((n) => n.type === 'generate').map((n) => n.id));
    const migrated = migrateLegacyAnalysisNodes(rawNodes, (payload.canvas?.edges || []) as CanvasEdge[]);
    const normalizedEdges = migrated.edges.map((e) =>
      genNodeIds.has(e.target) && (e.targetHandle === 'prompt-in' || e.targetHandle === 'image-in' || !e.targetHandle)
        ? { ...e, targetHandle: 'any-in' }
        : e
    );

    set({
      ready: true,
      loading: false,
      httpOrigin: payload.httpOrigin,
      token: payload.token,
      canvases: payload.canvases || [],
      activeCanvasId: payload.activeCanvasId,
      canvasName: payload.canvas?.name || '未命名画布',
      nodes: migrated.nodes,
      edges: normalizedEdges,
      viewport: payload.canvas?.viewport || { x: 40, y: 40, zoom: 0.92 },
      jobs: jobsMap,
      providers: payload.providers || [],
      savingState: 'idle',
      chatSession: payload.chatSession ?? null,
      chatModel: resolvedChatModel,
      chatFocusedNodeIds: [],
      runtimeInfo: payload.runtimeInfo ?? get().runtimeInfo,
      past: [],
      future: [],
    });

    if (migrated.changed) scheduleSave(get, set);

    if (payload.httpOrigin && payload.token && (payload.httpOrigin !== prevOrigin || payload.token !== prevToken)) {
      connectSse(
        payload.httpOrigin,
        payload.token,
        (canvas, source) => get().handleSseCanvasUpdated(canvas, source),
        (job) => get().handleSseJobUpdated(job),
        (session) => get().handleSseChatUpdated(session),
        (delta) => get().handleSseChatDelta(delta)
      );
    }
  },

  initialize: async () => {
    mcpBridge.onBootstrap((payload) => get().applyBootstrap(payload));
    mcpBridge.onCapabilityChange((caps) => get().setCapabilities(caps));
    try {
      await mcpBridge.init();
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `初始化失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  handleSseCanvasUpdated: (canvas, source) => {
    if (source === CLIENT_ID) return;
    const state = get();
    if (canvas.id !== state.activeCanvasId) return;
    // Preserve current selection flags on nodes
    const selectedSet = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id));
    const defaultAgyModel =
      state.providers.find((p) => p.id === 'antigravity-cli')?.models?.[0]?.id ||
      'gemini-4-carbon-medium';
    const mergedNodes = normalizeLegacyImageNodes(
      (canvas.nodes || []).map((n) => ({
        ...n,
        selected: selectedSet.has(n.id),
      })) as CanvasNode[],
      defaultAgyModel
    );
    const rawEdges = (canvas.edges || []) as CanvasEdge[];
    const genIds = new Set(mergedNodes.filter((n) => n.type === 'generate').map((n) => n.id));
    const normalizedEdges = rawEdges.map((e) =>
      genIds.has(e.target) && (e.targetHandle === 'prompt-in' || e.targetHandle === 'image-in' || !e.targetHandle)
        ? { ...e, targetHandle: 'any-in' }
        : e
    );
    set({
      canvasName: canvas.name || state.canvasName,
      nodes: mergedNodes,
      edges: normalizedEdges,
    });
  },

  handleSseJobUpdated: (job) => {
    set((s) => ({
      jobs: {
        ...s.jobs,
        [job.id]: job,
      },
    }));
    if (job.status === 'failed' && job.error) {
      get().pushToast('error', `「${job.nodeTitle}」生成失败：${describeJobError(job.error, job.finishedAt).title}`);
    } else if (job.status === 'succeeded') {
      get().pushToast('success', `「${job.nodeTitle}」生成完成`);
    }
  },

  handleSseChatUpdated: (session) => {
    if (session.canvasId !== get().activeCanvasId) return;
    set({ chatSession: session });
  },

  handleSseChatDelta: (delta) => {
    const state = get();
    if (delta.canvasId !== state.activeCanvasId || !state.chatSession) return;
    const messages = state.chatSession.messages.map((m) =>
      m.id === delta.messageId ? { ...m, text: delta.text } : m
    );
    set({
      chatSession: {
        ...state.chatSession,
        messages,
      },
    });
  },

  onNodesChange: (changes) => {
    const nextNodes = applyNodeChanges(changes, get().nodes);
    set({ nodes: nextNodes });
    const meaningful = changes.some((c) => c.type !== 'select' && c.type !== 'dimensions');
    if (meaningful) {
      scheduleSave(get, set);
    }
  },

  onEdgesChange: (changes) => {
    const nextEdges = applyEdgeChanges(changes, get().edges);
    set({ edges: nextEdges });
    const meaningful = changes.some((c) => c.type !== 'select');
    if (meaningful) {
      scheduleSave(get, set);
    }
  },

  onConnect: (connection) => {
    const state = get();
    if (!connection.source || !connection.target) return;
    const targetNode = state.nodes.find((n) => n.id === connection.target);
    const resolvedTargetHandle =
      targetNode?.type === 'generate' ? 'any-in' : connection.targetHandle;
    const check = validateEdgeClient(state.nodes, state.edges, {
      source: connection.source,
      sourceHandle: connection.sourceHandle,
      target: connection.target,
      targetHandle: resolvedTargetHandle,
    });
    if (!check.valid) {
      state.pushToast('error', check.reason || '连线无效');
      return;
    }
    state.pushHistory();
    const nextEdges = addEdge(
      {
        ...connection,
        targetHandle: resolvedTargetHandle,
        id: `edge-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        type: 'typed',
      },
      state.edges
    );
    set({ edges: nextEdges });
    scheduleSave(get, set);
  },

  setViewport: (viewport) => {
    set({ viewport });
  },

  pushHistory: () => {
    const state = get();
    const snap = cloneSnapshot(state.nodes, state.edges);
    set({
      past: [...state.past.slice(-39), snap],
      future: [],
    });
  },

  undo: () => {
    const state = get();
    if (state.past.length === 0) return;
    const prev = state.past[state.past.length - 1];
    const currentSnap = cloneSnapshot(state.nodes, state.edges);
    set({
      nodes: prev.nodes,
      edges: prev.edges,
      past: state.past.slice(0, -1),
      future: [currentSnap, ...state.future].slice(0, 40),
    });
    scheduleSave(get, set);
    state.pushToast('info', '已撤销上一步操作');
  },

  redo: () => {
    const state = get();
    if (state.future.length === 0) return;
    const next = state.future[0];
    const currentSnap = cloneSnapshot(state.nodes, state.edges);
    set({
      nodes: next.nodes,
      edges: next.edges,
      past: [...state.past.slice(-39), currentSnap],
      future: state.future.slice(1),
    });
    scheduleSave(get, set);
    state.pushToast('info', '已重做操作');
  },

  addNode: (type, position, initialData = {}) => {
    get().pushHistory();
    const id = `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const node = {
      id,
      type,
      position: snapPosition(position),
      data: makeDefaultNodeData(type, initialData),
    } as CanvasNode;
    set((s) => ({ nodes: [...s.nodes, node] }));
    scheduleSave(get, set);
    return node;
  },

  updateNodeData: (nodeId, patch) => {
    set((s) => ({
      nodes: s.nodes.map((n) =>
        n.id === nodeId ? ({ ...n, data: { ...n.data, ...patch } } as CanvasNode) : n
      ),
    }));
    scheduleSave(get, set);
  },

  deleteSelected: () => {
    const state = get();
    const selectedNodeIds = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id));
    const selectedEdgeIds = new Set(state.edges.filter((e) => e.selected).map((e) => e.id));
    if (selectedNodeIds.size === 0 && selectedEdgeIds.size === 0) return;

    state.pushHistory();
    const nextNodes = state.nodes.filter((n) => !selectedNodeIds.has(n.id));
    const nextEdges = state.edges.filter(
      (e) =>
        !selectedEdgeIds.has(e.id) &&
        !selectedNodeIds.has(e.source) &&
        !selectedNodeIds.has(e.target)
    );
    set({ nodes: nextNodes, edges: nextEdges });
    scheduleSave(get, set);
  },

  deleteNode: (nodeId) => {
    const state = get();
    const target = state.nodes.find((n) => n.id === nodeId);
    if (!target) return;
    if (target.selected && state.nodes.filter((n) => n.selected).length > 1) {
      state.deleteSelected();
      return;
    }
    state.pushHistory();
    set({
      nodes: state.nodes.filter((n) => n.id !== nodeId),
      edges: state.edges.filter((e) => e.source !== nodeId && e.target !== nodeId),
    });
    scheduleSave(get, set);
  },

  duplicateNode: (nodeId) => {
    const state = get();
    const target = state.nodes.find((n) => n.id === nodeId);
    if (!target) return;
    if (target.selected && state.nodes.filter((n) => n.selected).length > 1) {
      state.duplicateSelected();
      return;
    }
    state.pushHistory();
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const newId = `${target.type}-copy-${suffix}`;
    const cloned = JSON.parse(JSON.stringify(target)) as Record<string, unknown>;
    delete cloned.measured;
    const clonedData = (cloned.data || {}) as Record<string, unknown>;
    if (typeof clonedData.title === 'string' && clonedData.title.trim()) {
      clonedData.title = `${clonedData.title} 副本`;
    }
    const duplicate = {
      ...cloned,
      id: newId,
      position: snapPosition({ x: target.position.x + 60, y: target.position.y + 60 }),
      selected: true,
      data: clonedData,
    } as CanvasNode;

    set({
      nodes: [...state.nodes.map((n) => ({ ...n, selected: false })), duplicate] as CanvasNode[],
    });
    scheduleSave(get, set);
    state.pushToast('success', '已完整复制节点');
  },

  duplicateSelected: () => {
    const state = get();
    const selectedNodes = state.nodes.filter((n) => n.selected);
    if (selectedNodes.length === 0) {
      state.pushToast('info', '请先选中要复制的节点');
      return;
    }
    state.pushHistory();
    const idMap = new Map<string, string>();
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

    const clonedNodes = selectedNodes.map((n, idx) => {
      const newId = `${n.type}-copy-${suffix}-${idx}`;
      idMap.set(n.id, newId);
      const clonedData = JSON.parse(JSON.stringify(n.data)) as Record<string, unknown>;
      if (typeof clonedData.title === 'string' && clonedData.title.trim()) {
        clonedData.title = `${clonedData.title} 副本`;
      }
      return {
        ...JSON.parse(JSON.stringify(n)),
        id: newId,
        position: snapPosition({ x: n.position.x + 60, y: n.position.y + 60 }),
        selected: true,
        data: clonedData,
      } as CanvasNode;
    });

    const clonedEdges: CanvasEdge[] = [];
    for (const e of state.edges) {
      const mappedSource = idMap.get(e.source);
      const mappedTarget = idMap.get(e.target);
      if (mappedSource && mappedTarget) {
        clonedEdges.push({
          ...e,
          id: `edge-${mappedSource}-${mappedTarget}-${Math.random().toString(36).slice(2, 5)}`,
          source: mappedSource,
          target: mappedTarget,
          selected: false,
        });
      }
    }

    set({
      nodes: [...state.nodes.map((n) => ({ ...n, selected: false })), ...clonedNodes] as CanvasNode[],
      edges: [...state.edges, ...clonedEdges],
    });
    scheduleSave(get, set);
    state.pushToast('success', `已复制 ${clonedNodes.length} 个节点`);
  },

  cloneNodeInPlace: (nodeId) => {
    const state = get();
    const sourceNode = state.nodes.find((n) => n.id === nodeId);
    if (!sourceNode) return null;
    state.pushHistory();
    const newId = `${sourceNode.type}-clone-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const clonedData = JSON.parse(JSON.stringify(sourceNode.data)) as Record<string, unknown>;
    if (typeof clonedData.title === 'string' && clonedData.title.trim()) {
      clonedData.title = `${clonedData.title} 副本`;
    }
    const cloneNode: CanvasNode = {
      ...JSON.parse(JSON.stringify(sourceNode)),
      id: newId,
      position: { ...sourceNode.position },
      selected: false,
      data: clonedData,
    } as CanvasNode;
    set((s) => ({ nodes: [...s.nodes, cloneNode] }));
    scheduleSave(get, set);
    return cloneNode;
  },

  autoLayout: () => {
    const state = get();
    state.pushHistory();
    const laidOut = autoLayoutNodesClient(state.nodes, state.edges);
    set({ nodes: laidOut, layoutTick: state.layoutTick + 1 });
    scheduleSave(get, set);
    state.pushToast('info', '已自动整理节点布局');
  },

  mergeConnectSelected: () => {
    const state = get();
    const selected = state.nodes.filter((n) => n.selected);
    const sources = selected.filter(
      (n) => n.type === 'prompt' || n.type === 'concat' || n.type === 'image' || n.type === 'generate'
    );
    if (sources.length < 2) {
      state.pushToast('info', '请至少框选 2 个提示词或图片节点后再点击「多图聚合」');
      return;
    }

    const maxX = sources.reduce((m, n) => Math.max(m, n.position.x), 120);
    const avgY = sources.reduce((sum, n) => sum + n.position.y, 0) / sources.length;
    const genId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const imageCount = sources.filter((n) => n.type === 'image' || n.type === 'generate').length;
    const promptCount = sources.filter((n) => n.type === 'prompt' || n.type === 'concat').length;

    const genNode: CanvasNode = {
      id: genId,
      type: 'generate',
      position: snapPosition({ x: maxX + 440, y: Math.max(60, avgY - 40) }),
      selected: true,
      data: {
        title: imageCount > 1 ? `多图融合 (${imageCount}图)` : '聚合图片节点',
        provider: state.capabilities.canSendMessage ? 'antigravity-chat' : 'antigravity-cli',
        model: state.capabilities.canSendMessage ? '' : 'gemini-4-carbon-medium',
        aspectRatio: 'auto',
        count: 1,
        extraPrompt:
          imageCount > 1
            ? Array.from({ length: imageCount }, (_, i) => `@图${i + 1}`).join(' 与 ') + ' 融合成一张画面'
            : '',
        inlineRefs: [],
        versions: [],
        activeVersionId: null,
      },
    };

    const newEdges: CanvasEdge[] = sources.map((src) => ({
      id: `edge-${src.id}-${genId}`,
      source: src.id,
      sourceHandle: src.type === 'prompt' || src.type === 'concat' ? 'prompt-out' : 'image-out',
      target: genId,
      targetHandle: 'any-in',
      type: 'typed',
    }));

    state.pushHistory();
    set({
      nodes: [...state.nodes.map((n) => ({ ...n, selected: false })), genNode] as CanvasNode[],
      edges: [...state.edges, ...newEdges],
    });
    scheduleSave(get, set);
    state.pushToast(
      'success',
      `已将 ${promptCount} 个提示词 + ${imageCount} 张图片聚合连线到同一个生图节点`
    );
  },

  removeEdges: (edgeIds) => {
    const ids = new Set(edgeIds);
    if (ids.size === 0) return;
    get().pushHistory();
    set((s) => ({ edges: s.edges.filter((e) => !ids.has(e.id)) }));
    scheduleSave(get, set);
  },

  removeInlineRef: (nodeId, assetId) => {
    const node = get().nodes.find((n) => n.id === nodeId);
    if (!node || node.type !== 'generate') return;
    const nextRefs = (node.data.inlineRefs || []).filter((r) => r.assetId !== assetId);
    get().updateNodeData(nodeId, { inlineRefs: nextRefs });
  },

  matrixConnectSelected: () => {
    const state = get();
    const selected = state.nodes.filter((n) => n.selected);
    const promptNodes = selected.filter((n) => n.type === 'prompt' || n.type === 'concat');
    const imageNodes = selected.filter((n) => n.type === 'image' || n.type === 'generate');

    if (promptNodes.length === 0 && imageNodes.length === 0) {
      state.pushToast('info', '请先框选需要交叉组合的提示词节点与图片节点');
      return;
    }

    const pairs: Array<{ promptNode: CanvasNode | null; imageNode: CanvasNode | null }> = [];
    if (promptNodes.length > 0 && imageNodes.length > 0) {
      for (const p of promptNodes) {
        for (const img of imageNodes) {
          pairs.push({ promptNode: p, imageNode: img });
        }
      }
    } else if (promptNodes.length > 0) {
      for (const p of promptNodes) pairs.push({ promptNode: p, imageNode: null });
    } else {
      for (const img of imageNodes) pairs.push({ promptNode: null, imageNode: img });
    }

    if (pairs.length > 24) {
      state.pushToast('error', `组合数量过多（${pairs.length} 个），请控制在 24 个以内`);
      return;
    }

    const maxX = selected.reduce((m, n) => Math.max(m, n.position.x), 120);
    const minY = selected.reduce((m, n) => Math.min(m, n.position.y), 80);

    const newNodes: CanvasNode[] = [];
    const newEdges: CanvasEdge[] = [];

    pairs.forEach((pair, index) => {
      const col = Math.floor(index / 3);
      const row = index % 3;
      const genId = `generate-${Date.now().toString(36)}-${index}-${Math.random().toString(36).slice(2, 5)}`;
      const titleParts = [pair.promptNode?.data?.title, pair.imageNode?.data?.title].filter(Boolean);
      const genNode: CanvasNode = {
        id: genId,
        type: 'generate',
        position: snapPosition({
          x: maxX + 440 + col * 440,
          y: minY + row * 440,
        }),
        data: {
          title: titleParts.length > 0 ? titleParts.join(' × ') : `组合生图 #${index + 1}`,
          provider: state.capabilities.canSendMessage ? 'antigravity-chat' : 'antigravity-cli',
          model: state.capabilities.canSendMessage ? '' : 'gemini-4-carbon-medium',
          aspectRatio: 'auto',
          count: 1,
          extraPrompt: '',
          inlineRefs: [],
          versions: [],
          activeVersionId: null,
        },
      };
      newNodes.push(genNode);

      if (pair.promptNode) {
        newEdges.push({
          id: `edge-${pair.promptNode.id}-${genId}`,
          source: pair.promptNode.id,
          sourceHandle: 'prompt-out',
          target: genId,
          targetHandle: 'any-in',
          type: 'typed',
        });
      }
      if (pair.imageNode) {
        newEdges.push({
          id: `edge-${pair.imageNode.id}-${genId}`,
          source: pair.imageNode.id,
          sourceHandle: 'image-out',
          target: genId,
          targetHandle: 'any-in',
          type: 'typed',
        });
      }
    });

    state.pushHistory();
    set({
      nodes: [...state.nodes, ...newNodes],
      edges: [...state.edges, ...newEdges],
    });
    scheduleSave(get, set);
    state.pushToast('success', `已交叉生成 ${newNodes.length} 个连线生图节点`);
  },

  switchCanvas: async (canvasId) => {
    set({ loading: true });
    try {
      const payload = await mcpBridge.callTool<BootstrapPayload>('app_get_bootstrap', { canvasId });
      get().applyBootstrap(payload);
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `切换画布失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  createCanvas: async (name, fromTemplate = 'blank') => {
    set({ loading: true });
    try {
      const payload = await mcpBridge.callTool<BootstrapPayload>('app_create_canvas', {
        name,
        fromTemplate,
      });
      get().applyBootstrap(payload);
      get().pushToast('success', `已创建画布「${name}」`);
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `创建失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  renameCanvas: async (name) => {
    const id = get().activeCanvasId;
    if (!id || !name.trim()) return;
    try {
      const payload = await mcpBridge.callTool<BootstrapPayload>('app_rename_canvas', {
        canvasId: id,
        name: name.trim(),
      });
      get().applyBootstrap(payload);
    } catch (err) {
      get().pushToast('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  deleteCurrentCanvas: async () => {
    const id = get().activeCanvasId;
    if (!id) return;
    set({ loading: true });
    try {
      const payload = await mcpBridge.callTool<BootstrapPayload>('app_delete_canvas', {
        canvasId: id,
      });
      get().applyBootstrap(payload);
      get().pushToast('info', '已删除当前画布');
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `删除失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  uploadImageFile: async (file, options = {}) => {
    const state = get();
    if (!state.httpOrigin || !state.token) {
      state.pushToast('error', '本地图片服务尚未就绪');
      return;
    }
    try {
      const res = await fetch(
        `${state.httpOrigin}/api/assets/upload?token=${encodeURIComponent(state.token)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': file.type || 'image/png',
            'X-File-Name': encodeURIComponent(file.name || 'image.png'),
          },
          body: file,
        }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({ error: res.statusText }));
        throw new Error(errBody.error || res.statusText);
      }
      const uploaded = (await res.json()) as {
        assetId: string;
        url: string;
        filename: string;
      };

      const versionId = `ver-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const uploadedVersion = {
        id: versionId,
        assetId: uploaded.assetId,
        url: uploaded.url,
        createdAt: new Date().toISOString(),
        provider: 'upload' as const,
        model: uploaded.filename,
        promptSnapshot: '',
        summary: `本地上传 · ${uploaded.filename}`,
      };

      if (options.connectToNodeId) {
        const latest = get();
        const targetNode = latest.nodes.find((n) => n.id === options.connectToNodeId);
        const defaultAgyModel =
          latest.providers.find((p) => p.id === 'antigravity-cli')?.models?.[0]?.id ||
          'gemini-4-carbon-medium';
        const spawnX = snapCoord((targetNode?.position.x ?? 500) - 440);
        let spawnY = snapCoord(targetNode?.position.y ?? 180);
        const columnNodes = latest.nodes.filter((n) => Math.abs(n.position.x - spawnX) < 260);
        if (
          columnNodes.some(
            (n) => n.position.y < spawnY + 300 && n.position.y + (n.measured?.height ?? 280) > spawnY - 40
          )
        ) {
          spawnY = snapCoord(
            Math.max(...columnNodes.map((n) => n.position.y + (n.measured?.height ?? 280))) + 40
          );
        }
        const newId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        const newNode = {
          id: newId,
          type: 'generate',
          position: { x: spawnX, y: spawnY },
          selected: false,
          data: {
            title: uploaded.filename.replace(/\.[^.]+$/, '') || '图片',
            role: 'reference',
            provider: 'antigravity-cli',
            model: defaultAgyModel,
            aspectRatio: 'auto',
            count: 1,
            extraPrompt: '',
            inlineRefs: [],
            versions: [uploadedVersion],
            activeVersionId: versionId,
          },
        } as CanvasNode;
        const newEdge: CanvasEdge = {
          id: `edge-${newId}-${options.connectToNodeId}`,
          source: newId,
          sourceHandle: 'image-out',
          target: options.connectToNodeId,
          targetHandle: 'any-in',
          type: 'typed',
        };
        latest.pushHistory();
        set({
          nodes: [...latest.nodes, newNode],
          edges: [...latest.edges, newEdge],
        });
        scheduleSave(get, set);
      } else if (options.nodeId) {
        const target = state.nodes.find((n) => n.id === options.nodeId);
        if (target?.type === 'generate' && options.mode === 'inlineRef') {
          const existing = Array.isArray(target.data.inlineRefs) ? target.data.inlineRefs : [];
          if (!existing.some((r) => r.assetId === uploaded.assetId)) {
            state.updateNodeData(options.nodeId, {
              inlineRefs: [
                ...existing,
                {
                  assetId: uploaded.assetId,
                  url: uploaded.url,
                  filename: uploaded.filename,
                  role: 'reference',
                },
              ],
            });
          }
        } else if (target?.type === 'generate') {
          state.pushHistory();
          const prevVersions = Array.isArray(target.data.versions) ? target.data.versions : [];
          state.updateNodeData(options.nodeId, {
            versions: [...prevVersions, uploadedVersion],
            activeVersionId: versionId,
          });
        } else {
          state.updateNodeData(options.nodeId, {
            assetId: uploaded.assetId,
            url: uploaded.url,
            filename: uploaded.filename,
          });
        }
      } else {
        const pos = options.position || { x: 140, y: 180 };
        const defaultAgyModel =
          state.providers.find((p) => p.id === 'antigravity-cli')?.models?.[0]?.id ||
          'gemini-4-carbon-medium';
        state.addNode('generate', pos, {
          title: uploaded.filename.replace(/\.[^.]+$/, '') || '图片',
          role: 'reference',
          provider: 'antigravity-cli',
          model: defaultAgyModel,
          aspectRatio: 'auto',
          count: 1,
          extraPrompt: '',
          inlineRefs: [],
          versions: [uploadedVersion],
          activeVersionId: versionId,
        });
      }
      state.pushToast('success', `已导入图片「${uploaded.filename}」`);
    } catch (err) {
      state.pushToast('error', `上传图片失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  runNodes: async (nodeIds) => {
    const state = get();
    if (!state.activeCanvasId) return;

    // Flush pending unsaved changes immediately before execution
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }

    // In global full-screen mode (no bound host conversation), automatically route antigravity-chat nodes to antigravity-cli
    let currentNodes = state.nodes;
    if (!state.capabilities.canSendMessage) {
      const targetSet =
        Array.isArray(nodeIds) && nodeIds.length > 0
          ? new Set(nodeIds)
          : new Set(currentNodes.filter((n) => n.type === 'generate').map((n) => n.id));
      let switchedCount = 0;
      currentNodes = currentNodes.map((n) => {
        if (n.type === 'generate' && targetSet.has(n.id) && n.data.provider === 'antigravity-chat') {
          switchedCount += 1;
          return {
            ...n,
            data: {
              ...n.data,
              provider: 'antigravity-cli',
              model: n.data.model || 'gemini-4-carbon-medium',
            },
          } as CanvasNode;
        }
        return n;
      });
      if (switchedCount > 0) {
        set({ nodes: currentNodes });
        state.pushToast('info', '全屏模式已自动切换为 Antigravity 后台 CLI 生图');
      }
    }

    try {
      await mcpBridge.callTool('app_save_graph', {
        canvasId: state.activeCanvasId,
        nodes: currentNodes,
        edges: state.edges,
        viewport: state.viewport,
        clientId: CLIENT_ID,
      });

      const res = await mcpBridge.callTool<{
        jobs: GenerationJob[];
        awaitingAgentJobs: GenerationJob[];
      }>('app_run_nodes', {
        canvasId: state.activeCanvasId,
        nodeIds,
      });

      set((s) => {
        const nextJobs = { ...s.jobs };
        for (const j of res.jobs || []) nextJobs[j.id] = j;
        return { jobs: nextJobs };
      });

      const awaiting = res.awaitingAgentJobs || [];
      if (awaiting.length > 0) {
        if (state.capabilities.canSendMessage) {
          const jobIds = awaiting.map((j) => j.id);
          const summaryLines = awaiting.map(
            (j) =>
              `- 任务 ${j.id}（节点「${j.nodeTitle}」）：比例=${j.resolved?.aspectRatio || 'auto'}，参考图=${j.resolved?.referenceImages?.length || 0}张`
          );
          const msg = [
            `[NodeCanvas 生图请求] 请为我在画布中生成以下 ${awaiting.length} 个节点的图片：`,
            ...summaryLines,
            '',
            `请调用 \`canvas_get_job\` 获取完整提示词与参考图绝对路径（jobIds: ${jobIds.join(', ')}），调用内置 \`image-generator\` 子代理出图后，调用 \`canvas_complete_job\` 将图片写回对应画布节点。`,
          ].join('\n');
          await mcpBridge.sendChatMessage(msg);
          state.pushToast('info', `已发送 ${awaiting.length} 个生图任务给左侧 Antigravity 对话`);
        } else {
          state.pushToast(
            'error',
            '当前处于全屏侧栏模式（无绑定对话），请切换到“Antigravity 后台 CLI”或“Codex CLI”，或在对话侧边栏打开 NodeCanvas'
          );
        }
      }
    } catch (err) {
      state.pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  cancelJob: async (jobId) => {
    try {
      const res = await mcpBridge.callTool<{ job: GenerationJob }>('app_cancel_job', { jobId });
      if (res.job) get().handleSseJobUpdated(res.job);
    } catch (err) {
      get().pushToast('error', `取消失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  analyzeImageNode: async (imageNodeId) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === imageNodeId);
    if (!state.activeCanvasId || !node || node.type !== 'generate') return;
    get().updateNodeData(imageNodeId, {
      analysis: { ...(node.data.analysis || {}), status: 'analyzing', error: null, expanded: true },
    });
    try {
      await flushSaveNow(get());
      await mcpBridge.callTool('app_analyze_image', {
        canvasId: state.activeCanvasId,
        nodeId: imageNodeId,
      });
      get().pushToast('info', '正在分析图片，约需 1-2 分钟...');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const latest = get().nodes.find((n) => n.id === imageNodeId);
      if (latest?.type === 'generate') {
        get().updateNodeData(imageNodeId, {
          analysis: { ...(latest.data.analysis || {}), status: 'error', error: msg },
        });
      }
      get().pushToast('error', `图片分析失败: ${msg}`);
    }
  },

  toggleAnalysisExpanded: (imageNodeId) => {
    const node = get().nodes.find((n) => n.id === imageNodeId);
    if (!node || node.type !== 'generate' || !node.data.analysis) return;
    get().updateNodeData(imageNodeId, {
      analysis: { ...node.data.analysis, expanded: !node.data.analysis.expanded },
    });
  },

  updateAnalysisDimension: (imageNodeId, key, prompt) => {
    const node = get().nodes.find((n) => n.id === imageNodeId);
    if (!node || node.type !== 'generate' || !node.data.analysis) return;
    get().updateNodeData(imageNodeId, {
      analysis: {
        ...node.data.analysis,
        dimensions: (node.data.analysis.dimensions || []).map((d) => (d.key === key ? { ...d, prompt } : d)),
      },
    });
  },

  referenceAnalysisDimension: (imageNodeId, key) => {
    const state = get();
    const source = state.nodes.find((n) => n.id === imageNodeId);
    if (!source || source.type !== 'generate') return;
    const dim = source.data.analysis?.dimensions?.find((d) => d.key === key);
    const label = key === 'all' ? '全部维度' : dim?.label;
    if (!label) return;
    const defaultAgyModel =
      state.providers.find((p) => p.id === 'antigravity-cli')?.models?.[0]?.id || 'gemini-4-carbon-medium';
    const pos = findFreeSlot(state.nodes, source.position.x + ANALYSIS_COLUMN_GAP, source.position.y);
    const newId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const genNode = {
      id: newId,
      type: 'generate',
      position: pos,
      selected: true,
      data: makeDefaultNodeData('generate', { title: `引用 · ${label}`, model: defaultAgyModel }),
    } as CanvasNode;
    const edge: CanvasEdge = {
      id: `edge-${imageNodeId}-${key}-${newId}`,
      source: imageNodeId,
      sourceHandle: `prompt-out-${key}`,
      target: newId,
      targetHandle: 'any-in',
      type: 'typed',
    };
    state.pushHistory();
    set({
      nodes: [...get().nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), genNode],
      edges: [...get().edges, edge],
    });
    scheduleSave(get, set);
    state.pushToast('info', `已引用「${label}」，再连入一张主体图片即可生成`);
  },

  sendNodeToAgentChat: async (nodeId) => {
    get().openChatWithNode(nodeId);
  },

  forwardNodeToHostChat: async (nodeId, customNote) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === nodeId);
    if (!node) return;
    if (!state.capabilities.canSendMessage) {
      state.openChatWithNode(nodeId);
      return;
    }

    if (node.type === 'generate') {
      const promptInfo = resolvePromptPreview(state.nodes, state.edges, nodeId);
      const imgs = resolveImageInputsPreview(state.nodes, state.edges, nodeId);
      const activeVer =
        (node.data.versions || []).find((v) => v.id === node.data.activeVersionId) ||
        (node.data.versions || []).at(-1);

      const text = [
        `[NodeCanvas 协同改图] 我选中了生图节点「${node.data.title}」（nodeId: ${node.id}，画布: ${state.activeCanvasId}）。`,
        promptInfo.mergedPrompt ? `当前合并提示词：${promptInfo.mergedPrompt}` : '当前尚未连接提示词节点。',
        `已连接参考图：${imgs.length} 张；当前已有生成版本：${node.data.versions?.length || 0} 个${activeVer ? `（当前版本 ${activeVer.id}）` : ''}。`,
        customNote
          ? `我的修改想法：${customNote}`
          : '请先帮我查看这个节点的上游连线与当前出图（可调用 `canvas_get_graph`），然后告诉我你想如何调整，或直接按我的要求重新生图并用 `canvas_complete_job` / `canvas_mutate_graph` 更新画布。',
      ].join('\n');
      await mcpBridge.sendChatMessage(text);
      state.pushToast('success', `已将节点「${node.data.title}」发往左侧主对话`);
    } else if (node.type === 'image') {
      const text = `[NodeCanvas 图片讨论] 我选中了图片节点「${node.data.title}」（nodeId: ${node.id}），请调用 \`canvas_get_graph\` 读取它的本地图片路径，帮我分析构图并建议如何连线或修改提示词。`;
      await mcpBridge.sendChatMessage(text);
      state.pushToast('success', `已将图片「${node.data.title}」发往左侧主对话`);
    } else {
      const text = `[NodeCanvas 节点讨论] 我选中了节点「${node.data.title}」（nodeId: ${node.id}，type: ${node.type}），请调用 \`canvas_get_graph\` 查看上下文并协助修改。`;
      await mcpBridge.sendChatMessage(text);
      state.pushToast('success', `已将节点「${node.data.title}」发往左侧主对话`);
    }
  },

  openChatWithNode: (nodeId) => {
    set((s) => {
      const nextFocused = nodeId
        ? Array.from(new Set([...s.chatFocusedNodeIds, nodeId]))
        : s.chatFocusedNodeIds;
      return {
        chatOpen: true,
        chatFocusedNodeIds: nextFocused,
      };
    });
  },

  toggleChat: () => {
    set((s) => ({ chatOpen: !s.chatOpen }));
  },

  setChatModel: (chatModel) => {
    set({ chatModel });
  },

  attachSelectedNodesToChat: () => {
    const state = get();
    const selectedIds = state.nodes.filter((n) => n.selected).map((n) => n.id);
    if (selectedIds.length === 0) {
      state.pushToast('info', '请先在画布上选中至少一个节点');
      return;
    }
    set((s) => ({
      chatOpen: true,
      chatFocusedNodeIds: Array.from(new Set([...s.chatFocusedNodeIds, ...selectedIds])),
    }));
  },

  toggleChatNode: (nodeId) => {
    set((s) => {
      const exists = s.chatFocusedNodeIds.includes(nodeId);
      return {
        chatFocusedNodeIds: exists
          ? s.chatFocusedNodeIds.filter((id) => id !== nodeId)
          : [...s.chatFocusedNodeIds, nodeId],
      };
    });
  },

  detachChatNode: (nodeId) => {
    set((s) => ({
      chatFocusedNodeIds: s.chatFocusedNodeIds.filter((id) => id !== nodeId),
    }));
  },

  sendChatMessage: async (text) => {
    const state = get();
    if (!state.activeCanvasId || !text.trim()) return;
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    try {
      await mcpBridge.callTool('app_save_graph', {
        canvasId: state.activeCanvasId,
        nodes: state.nodes,
        edges: state.edges,
        viewport: state.viewport,
        clientId: CLIENT_ID,
      });
      const res = await mcpBridge.callTool<{ session: ChatSession }>('app_chat_send', {
        canvasId: state.activeCanvasId,
        text: text.trim(),
        model: state.chatModel,
        focusedNodeIds: state.chatFocusedNodeIds,
      });
      if (res.session) {
        set({ chatSession: res.session });
      }
    } catch (err) {
      state.pushToast('error', `发送失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  stopChatTurn: async () => {
    const id = get().activeCanvasId;
    if (!id) return;
    try {
      const res = await mcpBridge.callTool<{ session: ChatSession }>('app_chat_stop', {
        canvasId: id,
      });
      if (res.session) set({ chatSession: res.session });
    } catch (err) {
      get().pushToast('error', `停止失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  resetChatSession: async () => {
    const id = get().activeCanvasId;
    if (!id) return;
    try {
      const res = await mcpBridge.callTool<{ session: ChatSession }>('app_chat_reset', {
        canvasId: id,
      });
      if (res.session) set({ chatSession: res.session });
    } catch (err) {
      get().pushToast('error', `重置对话失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  syncSelectionToAgentContext: async () => {
    const state = get();
    if (!state.capabilities.canUpdateContext) {
      state.pushToast('info', '当前视图不支持挂载对话上下文');
      return;
    }
    const selected = state.nodes.filter((n) => n.selected);
    if (selected.length === 0) {
      await mcpBridge.clearContextPill();
      state.pushToast('info', '已清空挂载的画布节点上下文');
      return;
    }
    const summary = selected.map((n) => {
      if (n.type === 'prompt') return `- Prompt「${n.data.title}」(${n.id}): ${n.data.text}`;
      if (n.type === 'image') return `- Image「${n.data.title}」(${n.id}, asset=${n.data.assetId || '空'})`;
      if (n.type === 'concat') return `- Concat「${n.data.title}」(${n.id})`;
      return `- Generate「${n.data.title}」(${n.id}, versions=${n.data.versions?.length || 0})`;
    });
    const text = `[NodeCanvas 选中节点 (${selected.length}) | canvasId=${state.activeCanvasId}]\n${summary.join('\n')}\n请调用 canvas_get_graph 获取完整连线与本地图片路径。`;
    await mcpBridge.updateContextPill(`画布选中 ${selected.length} 个节点`, text);
    state.pushToast('success', `已挂载 ${selected.length} 个节点到下一条对话`);
  },

  toggleMiniMap: () => set((s) => ({ showMiniMap: !s.showMiniMap })),

  setInteractionMode: (interactionMode) => set({ interactionMode }),

  toggleShortcuts: () => set((s) => ({ shortcutsOpen: !s.shortcutsOpen })),
  setShortcutsOpen: (shortcutsOpen) => set({ shortcutsOpen }),
  setSearchOpen: (searchOpen) => set({ searchOpen }),
  toggleSettings: () => set((s) => ({ settingsOpen: !s.settingsOpen })),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),

  refreshProviders: async () => {
    set({ refreshingProviders: true });
    try {
      const res = await mcpBridge.callTool<{ providers?: ProviderInfo[] }>('app_refresh_providers', {});
      if (Array.isArray(res.providers)) {
        const agyCount = res.providers.find((p) => p.id === 'antigravity-cli')?.models?.length || 0;
        const codexCount = res.providers.find((p) => p.id === 'codex-cli')?.models?.length || 0;
        set({ providers: res.providers, refreshingProviders: false });
        get().pushToast('success', `已刷新本机模型（AGY ${agyCount} 个 · Codex ${codexCount} 个）`);
      } else {
        set({ refreshingProviders: false });
      }
    } catch (err) {
      set({ refreshingProviders: false });
      get().pushToast('error', `刷新模型失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  openLightbox: (lightbox) => set({ lightbox }),
  closeLightbox: () => set({ lightbox: null }),
}));
