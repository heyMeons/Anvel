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
import {
  autoLayoutNodesClient,
  validateEdgeClient,
} from '../lib/dag';
import { desktopClient } from '../lib/desktop-client';
import { snapCoord, snapPosition } from '../lib/grid';
import { describeJobError } from '../lib/job-error';
import type {
  AppConfig,
  BootstrapPayload,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasSummary,
  ChatSession,
  DesktopView,
  DevRuntimeInfo,
  GenerationJob,
  LightboxState,
  ProjectSummary,
  ProjectsPayload,
  ProviderCapabilities,
  ProviderId,
  ProviderInfo,
  ProviderTestResult,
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

export function resolveDefaultProvider(
  providers: ProviderInfo[],
  capability: keyof ProviderCapabilities,
  preferredId?: ProviderId | string | null
): { provider: ProviderId | ''; model: string } {
  const isReady = (p: ProviderInfo) =>
    Boolean(p.connected && p.installed && p.capabilities?.[capability]);

  if (preferredId) {
    const exact = providers.find((p) => p.id === preferredId && isReady(p));
    if (exact) {
      return { provider: exact.id, model: exact.models?.[0]?.id || '' };
    }
  }
  const first = providers.find(isReady);
  if (first) {
    return { provider: first.id, model: first.models?.[0]?.id || '' };
  }
  return { provider: '', model: '' };
}

interface CanvasStoreState {
  // Desktop shell & 3-stage navigation
  view: DesktopView;
  initialized: boolean;
  serviceState: 'stopped' | 'starting' | 'running' | 'error';
  serviceError: string | null;
  isFullscreen: boolean;
  theme: 'dark' | 'light';
  devRuntime: DevRuntimeInfo | null;
  serverChangedHint: string | null;

  // Workspace & projects
  workspaceDir: string;
  projects: ProjectSummary[];
  activeProject: ProjectSummary | null;
  projectsLoading: boolean;
  config: AppConfig | null;

  // Canvas session state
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
  lightbox: LightboxState | null;
  toasts: ToastMessage[];
  layoutTick: number;

  showMiniMap: boolean;
  interactionMode: 'select' | 'pan';
  refreshingProviders: boolean;
  testingProviderId: ProviderId | null;
  lastTestResult: Record<string, ProviderTestResult | undefined>;
  shortcutsOpen: boolean;
  searchOpen: boolean;
  settingsOpen: boolean;
  runtimeInfo: RuntimeInfo | null;
  past: GraphSnapshot[];
  future: GraphSnapshot[];

  chatOpen: boolean;
  chatSession: ChatSession | null;
  chatFocusedNodeIds: string[];
  chatProvider: ProviderId | '';
  chatModel: string;

  // Desktop lifecycle actions
  initialize: () => Promise<void>;
  startService: () => Promise<void>;
  stopService: () => Promise<void>;
  restartService: () => Promise<void>;
  toggleFullscreen: () => Promise<void>;
  setTheme: (theme: 'dark' | 'light') => void;
  toggleTheme: () => void;
  setDevSourceDir: (dirPath: string | null) => Promise<void>;
  reloadWindow: () => Promise<void>;

  // Workspace & project actions
  loadProjects: () => Promise<void>;
  createProject: (name: string) => Promise<void>;
  openProject: (projectId: string, canvasId?: string | null) => Promise<void>;
  renameProject: (projectId: string, name: string) => Promise<void>;
  deleteProject: (projectId: string) => Promise<void>;
  backToProjects: () => Promise<void>;
  changeWorkspaceDir: (dirPath?: string) => Promise<void>;
  openInFileManager: (targetPath: string) => Promise<void>;

  // Provider / CLI actions
  refreshProviders: () => Promise<void>;
  connectProvider: (providerId: ProviderId, customPath?: string | null) => Promise<boolean>;
  disconnectProvider: (providerId: ProviderId) => Promise<void>;
  connectAllProviders: () => Promise<void>;
  testProvider: (providerId: ProviderId, customPath?: string | null) => Promise<ProviderTestResult | null>;

  // Canvas actions
  applyProjectsPayload: (payload: ProjectsPayload) => void;
  applyBootstrap: (payload: BootstrapPayload) => void;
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
  createCanvas: (name: string) => Promise<void>;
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
  sendNodeToAgentChat: (nodeId: string) => Promise<void>;

  openChatWithNode: (nodeId?: string) => void;
  toggleChat: () => void;
  setChatModel: (model: string, provider?: ProviderId) => void;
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

  openLightbox: (state: LightboxState) => void;
  closeLightbox: () => void;

  analyzeImageNode: (imageNodeId: string) => Promise<void>;
  toggleAnalysisExpanded: (imageNodeId: string) => void;
  updateAnalysisDimension: (imageNodeId: string, key: string, prompt: string) => void;
  referenceAnalysisDimension: (imageNodeId: string, key: string) => void;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let eventSource: EventSource | null = null;
let unsubs: Array<() => void> = [];

const ANALYSIS_COLUMN_GAP = 450;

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

function disconnectSse() {
  if (eventSource) {
    eventSource.close();
    eventSource = null;
  }
}

function connectSse(
  httpOrigin: string,
  token: string,
  onCanvasUpdated: (canvas: CanvasDocument, source?: string) => void,
  onJobUpdated: (job: GenerationJob) => void,
  onChatUpdated: (session: ChatSession) => void,
  onChatDelta: (delta: { canvasId: string; messageId: string; text: string }) => void
) {
  disconnectSse();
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

async function flushSaveNow(state: CanvasStoreState) {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!state.activeCanvasId || !state.activeProject) return;
  await desktopClient.request('POST', '/api/canvas/save', {
    projectId: state.activeProject.id,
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
    if (!state.activeCanvasId || !state.activeProject) return;
    try {
      const res = await desktopClient.request<{ canvases?: CanvasSummary[] }>('POST', '/api/canvas/save', {
        projectId: state.activeProject.id,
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

function makeDefaultNodeData(
  type: CanvasNode['type'],
  providers: ProviderInfo[],
  config: AppConfig | null,
  initialData: Record<string, unknown> = {}
) {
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
  const picked = resolveDefaultProvider(providers, 'imageGen', config?.defaultProvider);
  const pickedModel =
    picked.provider && picked.provider === config?.defaultProvider && config?.defaultModel
      ? config.defaultModel
      : picked.model;
  return {
    title: '空白图片',
    role: 'reference',
    provider: picked.provider,
    model: pickedModel,
    aspectRatio: 'auto',
    count: 1,
    extraPrompt: '',
    inlineRefs: [],
    versions: [],
    activeVersionId: null,
    ...initialData,
  };
}

function normalizeLegacyImageNodes(nodes: CanvasNode[], defaultGen: { provider: ProviderId | ''; model: string }): CanvasNode[] {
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
        provider: defaultGen.provider,
        model: defaultGen.model,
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

function applyThemeToDom(theme: 'dark' | 'light') {
  document.documentElement.setAttribute('data-theme', theme);
}

export const useCanvasStore = create<CanvasStoreState>((set, get) => ({
  view: 'launcher',
  initialized: false,
  serviceState: 'stopped',
  serviceError: null,
  isFullscreen: false,
  theme: 'dark',
  devRuntime: null,
  serverChangedHint: null,

  workspaceDir: '',
  projects: [],
  activeProject: null,
  projectsLoading: false,
  config: null,

  ready: false,
  loading: false,
  savingState: 'idle',
  httpOrigin: '',
  token: '',
  canvases: [],
  activeCanvasId: null,
  canvasName: 'Meon Canvas',
  nodes: [],
  edges: [],
  viewport: { x: 0, y: 0, zoom: 1 },
  jobs: {},
  providers: [],
  lightbox: null,
  toasts: [],
  layoutTick: 0,

  showMiniMap: false,
  interactionMode: 'select',
  refreshingProviders: false,
  testingProviderId: null,
  lastTestResult: {},
  shortcutsOpen: false,
  searchOpen: false,
  settingsOpen: false,
  runtimeInfo: null,
  past: [],
  future: [],

  chatOpen: false,
  chatSession: null,
  chatFocusedNodeIds: [],
  chatProvider: '',
  chatModel: '',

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

  setTheme: (theme) => {
    applyThemeToDom(theme);
    set({ theme });
    if (get().serviceState === 'running') {
      void desktopClient.request('POST', '/api/config/update', { theme }).catch(() => {});
    }
  },

  toggleTheme: () => {
    const next = get().theme === 'dark' ? 'light' : 'dark';
    get().setTheme(next);
  },

  toggleFullscreen: async () => {
    const next = await desktopClient.toggleFullscreen();
    set({ isFullscreen: next });
  },

  setDevSourceDir: async (dirPath) => {
    try {
      const info = await desktopClient.setDevSourceDir(dirPath);
      set({ devRuntime: info });
      if (dirPath) {
        get().pushToast('success', '已绑定本机热更新目录，修改前端/构建将自动刷新');
      } else {
        get().pushToast('info', '已恢复使用应用内置版本');
      }
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  reloadWindow: async () => {
    await desktopClient.reloadWindow();
  },

  initialize: async () => {
    // Cleanup any previous listeners
    for (const u of unsubs) u();
    unsubs = [];

    document.documentElement.setAttribute('data-platform', desktopClient.platform);
    const fsNow = await desktopClient.getFullscreen();
    document.documentElement.setAttribute('data-fullscreen', fsNow ? 'true' : 'false');
    set({ isFullscreen: fsNow });

    unsubs.push(
      desktopClient.onFullscreenChanged((isFs) => {
        document.documentElement.setAttribute('data-fullscreen', isFs ? 'true' : 'false');
        set({ isFullscreen: isFs });
      }),
      desktopClient.onServerChanged((info) => {
        set({ serverChangedHint: info.file });
      })
    );

    const devInfo = await desktopClient.getDevRuntimeInfo();
    const status = await desktopClient.getServiceStatus();
    set({ devRuntime: devInfo, initialized: true });

    // If Electron already has an awakened running service (e.g. reopened window on macOS), enter ProjectHub directly
    if (status.running && status.httpOrigin && status.token) {
      set({
        serviceState: 'running',
        httpOrigin: status.httpOrigin,
        token: status.token,
        workspaceDir: status.workspaceDir || '',
        view: 'projects',
      });
      await get().loadProjects();
    } else {
      set({
        serviceState: 'stopped',
        workspaceDir: status.workspaceDir || '',
        view: 'launcher',
      });
    }
  },

  startService: async () => {
    set({ serviceState: 'starting', serviceError: null });
    try {
      const status = await desktopClient.startService();
      if (!status.running || !status.httpOrigin || !status.token) {
        throw new Error('本地服务未返回有效连接地址');
      }
      const devInfo = await desktopClient.getDevRuntimeInfo();
      set({
        serviceState: 'running',
        serviceError: null,
        httpOrigin: status.httpOrigin,
        token: status.token,
        workspaceDir: status.workspaceDir || '',
        devRuntime: devInfo,
        view: 'projects',
      });
      await get().loadProjects();
      // Trigger a fresh CLI scan in background after entering ProjectHub
      void get().refreshProviders();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ serviceState: 'error', serviceError: msg });
    }
  },

  stopService: async () => {
    disconnectSse();
    await desktopClient.stopService();
    set({
      serviceState: 'stopped',
      view: 'launcher',
      settingsOpen: false,
      ready: false,
      httpOrigin: '',
      token: '',
      activeProject: null,
      activeCanvasId: null,
      nodes: [],
      edges: [],
      serverChangedHint: null,
    });
  },

  restartService: async () => {
    set({ serviceState: 'starting', serverChangedHint: null });
    disconnectSse();
    try {
      const status = await desktopClient.restartService();
      if (!status.running || !status.httpOrigin || !status.token) {
        throw new Error('重启本地服务失败');
      }
      const devInfo = await desktopClient.getDevRuntimeInfo();
      set({
        serviceState: 'running',
        httpOrigin: status.httpOrigin,
        token: status.token,
        devRuntime: devInfo,
      });
      const currentProj = get().activeProject;
      const currentCanvas = get().activeCanvasId;
      if (currentProj && get().view === 'canvas') {
        await get().openProject(currentProj.id, currentCanvas);
      } else {
        await get().loadProjects();
      }
      get().pushToast('success', '本地服务已热重启');
    } catch (err) {
      set({ serviceState: 'error', serviceError: err instanceof Error ? err.message : String(err) });
      get().pushToast('error', `重启失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  applyProjectsPayload: (payload) => {
    const theme = payload.config?.theme === 'light' ? 'light' : 'dark';
    applyThemeToDom(theme);
    const defaultChat = resolveDefaultProvider(
      payload.providers || [],
      'chat',
      payload.config?.chatProvider
    );
    set({
      workspaceDir: payload.workspaceDir,
      projects: payload.projects || [],
      config: payload.config,
      providers: payload.providers || [],
      runtimeInfo: payload.runtimeInfo,
      theme,
      projectsLoading: false,
      chatProvider: defaultChat.provider,
      chatModel:
        defaultChat.provider && defaultChat.provider === payload.config?.chatProvider && payload.config?.chatModel
          ? payload.config.chatModel
          : defaultChat.model,
    });
  },

  loadProjects: async () => {
    set({ projectsLoading: true });
    try {
      const payload = await desktopClient.request<ProjectsPayload>('GET', '/api/projects');
      get().applyProjectsPayload(payload);
    } catch (err) {
      set({ projectsLoading: false });
      get().pushToast('error', `读取项目失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  createProject: async (name) => {
    set({ loading: true });
    try {
      const payload = await desktopClient.request<BootstrapPayload>('POST', '/api/projects/create', {
        name: name.trim() || '新项目',
      });
      get().applyBootstrap(payload);
      set({ view: 'canvas' });
      get().pushToast('success', `已创建项目「${payload.project.name}」`);
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `新建项目失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  openProject: async (projectId, canvasId = null) => {
    set({ loading: true });
    try {
      const payload = await desktopClient.request<BootstrapPayload>('POST', '/api/projects/open', {
        projectId,
        canvasId,
      });
      get().applyBootstrap(payload);
      set({ view: 'canvas' });
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `打开项目失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  renameProject: async (projectId, name) => {
    try {
      const payload = await desktopClient.request<ProjectsPayload & { project: ProjectSummary }>(
        'POST',
        '/api/projects/rename',
        { projectId, name }
      );
      get().applyProjectsPayload(payload);
      if (get().activeProject?.id === projectId) {
        set({ activeProject: payload.project });
      }
      get().pushToast('success', `已重命名为「${payload.project.name}」`);
    } catch (err) {
      get().pushToast('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  deleteProject: async (projectId) => {
    try {
      const payload = await desktopClient.request<ProjectsPayload>('POST', '/api/projects/delete', {
        projectId,
      });
      get().applyProjectsPayload(payload);
      if (get().activeProject?.id === projectId) {
        disconnectSse();
        set({ activeProject: null, activeCanvasId: null, view: 'projects', nodes: [], edges: [] });
      }
      get().pushToast('info', '已删除项目文件夹');
    } catch (err) {
      get().pushToast('error', `删除项目失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  backToProjects: async () => {
    if (get().view === 'canvas') {
      try {
        await flushSaveNow(get());
      } catch {
        // ignore save error on exit
      }
    }
    disconnectSse();
    set({
      view: 'projects',
      chatOpen: false,
      searchOpen: false,
      shortcutsOpen: false,
      lightbox: null,
    });
    await get().loadProjects();
  },

  changeWorkspaceDir: async (dirPath) => {
    try {
      let nextPath = dirPath || null;
      if (!nextPath) {
        nextPath = await desktopClient.pickDirectory({
          title: '选择 Meon Canvas 项目存储根目录',
          defaultPath: get().workspaceDir || undefined,
        });
      }
      if (!nextPath) return;
      const payload = await desktopClient.request<ProjectsPayload>('POST', '/api/workspace/set', {
        workspaceDir: nextPath,
      });
      disconnectSse();
      get().applyProjectsPayload(payload);
      set({ activeProject: null, activeCanvasId: null, view: 'projects', nodes: [], edges: [] });
      get().pushToast('success', '已切换本地工作目录');
    } catch (err) {
      get().pushToast('error', `切换目录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  openInFileManager: async (targetPath) => {
    if (!targetPath) return;
    if (!desktopClient.isElectron) {
      try {
        await navigator.clipboard.writeText(targetPath);
        get().pushToast('info', `已复制路径：${targetPath}`);
      } catch {
        get().pushToast('info', targetPath);
      }
      return;
    }
    const err = await desktopClient.openPathInOs(targetPath);
    if (err) {
      get().pushToast('error', `无法打开目录: ${err}`);
    }
  },

  applyBootstrap: (payload) => {
    const jobsMap: Record<string, GenerationJob> = {};
    for (const j of payload.jobs || []) {
      jobsMap[j.id] = j;
    }
    const prevOrigin = get().httpOrigin;
    const prevToken = get().token;
    const providers = payload.providers || [];
    const defaultGen = resolveDefaultProvider(providers, 'imageGen', payload.config?.defaultProvider);
    const defaultChat = resolveDefaultProvider(
      providers,
      'chat',
      payload.chatSession?.engine || payload.config?.chatProvider
    );
    const chosenChatModels =
      providers.find((p) => p.id === defaultChat.provider)?.models || [];
    const sessionModel = payload.chatSession?.model || get().chatModel;
    const resolvedChatModel =
      chosenChatModels.some((m) => m.id === sessionModel)
        ? sessionModel
        : chosenChatModels[0]?.id || defaultChat.model;

    const rawNodes = normalizeLegacyImageNodes(
      (payload.canvas?.nodes || []) as CanvasNode[],
      defaultGen
    );
    const genNodeIds = new Set(rawNodes.filter((n) => n.type === 'generate').map((n) => n.id));
    const migrated = migrateLegacyAnalysisNodes(rawNodes, (payload.canvas?.edges || []) as CanvasEdge[]);
    const normalizedEdges = migrated.edges.map((e) =>
      genNodeIds.has(e.target) && (e.targetHandle === 'prompt-in' || e.targetHandle === 'image-in' || !e.targetHandle)
        ? { ...e, targetHandle: 'any-in' }
        : e
    );

    const theme = payload.config?.theme === 'light' ? 'light' : 'dark';
    applyThemeToDom(theme);

    set({
      ready: true,
      loading: false,
      httpOrigin: payload.httpOrigin,
      token: payload.token,
      activeProject: payload.project,
      projects: payload.projects || get().projects,
      workspaceDir: payload.runtimeInfo?.workspaceDir || get().workspaceDir,
      config: payload.config || get().config,
      theme,
      canvases: payload.canvases || [],
      activeCanvasId: payload.activeCanvasId,
      canvasName: payload.canvas?.name || '主画布',
      nodes: migrated.nodes,
      edges: normalizedEdges,
      viewport: payload.canvas?.viewport || { x: 0, y: 0, zoom: 1 },
      jobs: jobsMap,
      providers,
      savingState: 'idle',
      chatSession: payload.chatSession ?? null,
      chatProvider: defaultChat.provider,
      chatModel: resolvedChatModel,
      chatFocusedNodeIds: [],
      runtimeInfo: payload.runtimeInfo ?? get().runtimeInfo,
      past: [],
      future: [],
    });

    if (migrated.changed) scheduleSave(get, set);

    if (
      payload.httpOrigin &&
      payload.token &&
      (!eventSource || payload.httpOrigin !== prevOrigin || payload.token !== prevToken)
    ) {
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

  handleSseCanvasUpdated: (canvas, source) => {
    if (source === CLIENT_ID) return;
    const state = get();
    if (canvas.id !== state.activeCanvasId) return;
    const selectedSet = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id));
    const defaultGen = resolveDefaultProvider(state.providers, 'imageGen', state.config?.defaultProvider);
    const mergedNodes = normalizeLegacyImageNodes(
      (canvas.nodes || []).map((n) => ({
        ...n,
        selected: selectedSet.has(n.id),
      })) as CanvasNode[],
      defaultGen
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

  setViewport: (viewport) => set({ viewport }),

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
    const state = get();
    state.pushHistory();
    const id = `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const node = {
      id,
      type,
      position: snapPosition(position),
      data: makeDefaultNodeData(type, state.providers, state.config, initialData),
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
    state.pushToast('success', '已复制节点');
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
    state.pushToast('info', '已整理节点布局');
  },

  mergeConnectSelected: () => {
    const state = get();
    const selected = state.nodes.filter((n) => n.selected);
    const sources = selected.filter(
      (n) => n.type === 'prompt' || n.type === 'concat' || n.type === 'image' || n.type === 'generate'
    );
    if (sources.length < 2) {
      state.pushToast('info', '请至少框选 2 个提示词或图片节点');
      return;
    }

    const maxX = sources.reduce((m, n) => Math.max(m, n.position.x), 120);
    const avgY = sources.reduce((sum, n) => sum + n.position.y, 0) / sources.length;
    const genId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const imageCount = sources.filter((n) => n.type === 'image' || n.type === 'generate').length;
    const promptCount = sources.filter((n) => n.type === 'prompt' || n.type === 'concat').length;
    const defaultGen = resolveDefaultProvider(state.providers, 'imageGen', state.config?.defaultProvider);

    const genNode: CanvasNode = {
      id: genId,
      type: 'generate',
      position: snapPosition({ x: maxX + 440, y: Math.max(60, avgY - 40) }),
      selected: true,
      data: {
        title: imageCount > 1 ? `多图融合 (${imageCount}图)` : '聚合图片节点',
        provider: defaultGen.provider,
        model: defaultGen.model,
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
    state.pushToast('success', `已聚合 ${promptCount} 个提示词与 ${imageCount} 张图片`);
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
      state.pushToast('info', '请先框选需要交叉组合的提示词或图片节点');
      return;
    }

    const pairs: Array<{ promptNode: CanvasNode | null; imageNode: CanvasNode | null }> = [];
    if (promptNodes.length > 0 && imageNodes.length > 0) {
      for (const p of promptNodes) {
        for (const img of imageNodes) pairs.push({ promptNode: p, imageNode: img });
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
    const defaultGen = resolveDefaultProvider(state.providers, 'imageGen', state.config?.defaultProvider);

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
          provider: defaultGen.provider,
          model: defaultGen.model,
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
    state.pushToast('success', `已生成 ${newNodes.length} 个组合节点`);
  },

  switchCanvas: async (canvasId) => {
    const project = get().activeProject;
    if (!project) return;
    set({ loading: true });
    try {
      const payload = await desktopClient.request<BootstrapPayload>('POST', '/api/canvas/bootstrap', {
        projectId: project.id,
        canvasId,
      });
      get().applyBootstrap(payload);
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `切换画布失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  createCanvas: async (name) => {
    const project = get().activeProject;
    if (!project) return;
    set({ loading: true });
    try {
      const payload = await desktopClient.request<BootstrapPayload>('POST', '/api/canvas/create', {
        projectId: project.id,
        name,
      });
      get().applyBootstrap(payload);
      get().pushToast('success', `已创建空白画布「${name}」`);
    } catch (err) {
      set({ loading: false });
      get().pushToast('error', `创建失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  renameCanvas: async (name) => {
    const project = get().activeProject;
    const id = get().activeCanvasId;
    if (!project || !id || !name.trim()) return;
    try {
      const payload = await desktopClient.request<BootstrapPayload>('POST', '/api/canvas/rename', {
        projectId: project.id,
        canvasId: id,
        name: name.trim(),
      });
      get().applyBootstrap(payload);
    } catch (err) {
      get().pushToast('error', `重命名失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  deleteCurrentCanvas: async () => {
    const project = get().activeProject;
    const id = get().activeCanvasId;
    if (!project || !id) return;
    set({ loading: true });
    try {
      const payload = await desktopClient.request<BootstrapPayload>('POST', '/api/canvas/delete', {
        projectId: project.id,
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
    if (!state.activeProject) {
      state.pushToast('error', '请先打开一个项目');
      return;
    }
    try {
      const uploaded = await desktopClient.uploadImage(file, state.activeProject.id);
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
      const defaultGen = resolveDefaultProvider(state.providers, 'imageGen', state.config?.defaultProvider);

      if (options.connectToNodeId) {
        const latest = get();
        const targetNode = latest.nodes.find((n) => n.id === options.connectToNodeId);
        const pos = findFreeSlot(
          latest.nodes,
          (targetNode?.position.x ?? 500) - 440,
          targetNode?.position.y ?? 180
        );
        const newId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
        const newNode = {
          id: newId,
          type: 'generate',
          position: pos,
          selected: false,
          data: {
            title: uploaded.filename.replace(/\.[^.]+$/, '') || '图片',
            role: 'reference',
            provider: defaultGen.provider,
            model: defaultGen.model,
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
        state.addNode('generate', pos, {
          title: uploaded.filename.replace(/\.[^.]+$/, '') || '图片',
          role: 'reference',
          provider: defaultGen.provider,
          model: defaultGen.model,
          aspectRatio: 'auto',
          count: 1,
          extraPrompt: '',
          inlineRefs: [],
          versions: [uploadedVersion],
          activeVersionId: versionId,
        });
      }
      state.pushToast('success', `已导入「${uploaded.filename}」`);
    } catch (err) {
      state.pushToast('error', `上传图片失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  runNodes: async (nodeIds) => {
    const state = get();
    if (!state.activeCanvasId || !state.activeProject) return;

    const readyImageGen = state.providers.some(
      (p) => p.connected && p.installed && p.capabilities.imageGen
    );
    if (!readyImageGen) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先在设置中一键接入 Antigravity CLI 或 Codex CLI');
      return;
    }

    try {
      await flushSaveNow(get());
      const res = await desktopClient.request<{ jobs: GenerationJob[] }>('POST', '/api/run', {
        projectId: state.activeProject.id,
        canvasId: state.activeCanvasId,
        nodeIds,
      });
      set((s) => {
        const nextJobs = { ...s.jobs };
        for (const j of res.jobs || []) nextJobs[j.id] = j;
        return { jobs: nextJobs };
      });
    } catch (err) {
      state.pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  cancelJob: async (jobId) => {
    try {
      const res = await desktopClient.request<{ job: GenerationJob }>('POST', '/api/cancel', {
        projectId: get().activeProject?.id,
        jobId,
      });
      if (res.job) get().handleSseJobUpdated(res.job);
    } catch (err) {
      get().pushToast('error', `取消失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  analyzeImageNode: async (imageNodeId) => {
    const state = get();
    const node = state.nodes.find((n) => n.id === imageNodeId);
    if (!state.activeCanvasId || !state.activeProject || !node || node.type !== 'generate') return;
    if (!state.providers.some((p) => p.connected && p.installed && p.capabilities.analysis)) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先接入至少一个本地 CLI 以启用画面分析');
      return;
    }
    get().updateNodeData(imageNodeId, {
      analysis: { ...(node.data.analysis || {}), status: 'analyzing', error: null, expanded: true },
    });
    try {
      await flushSaveNow(get());
      await desktopClient.request('POST', '/api/analyze', {
        projectId: state.activeProject.id,
        canvasId: state.activeCanvasId,
        nodeId: imageNodeId,
      });
      get().pushToast('info', '正在分析图片，约需 1-2 分钟');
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
        dimensions: (node.data.analysis.dimensions || []).map((d) =>
          d.key === key ? { ...d, prompt } : d
        ),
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
    const defaultGen = resolveDefaultProvider(state.providers, 'imageGen', state.config?.defaultProvider);
    const pos = findFreeSlot(state.nodes, source.position.x + ANALYSIS_COLUMN_GAP, source.position.y);
    const newId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const genNode = {
      id: newId,
      type: 'generate',
      position: pos,
      selected: true,
      data: makeDefaultNodeData('generate', state.providers, state.config, {
        title: `引用 · ${label}`,
        provider: defaultGen.provider,
        model: defaultGen.model,
      }),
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
    state.pushToast('info', `已引用「${label}」，连入主体图片即可生成`);
  },

  sendNodeToAgentChat: async (nodeId) => {
    get().openChatWithNode(nodeId);
  },

  openChatWithNode: (nodeId) => {
    set((s) => ({
      chatOpen: true,
      chatFocusedNodeIds: nodeId
        ? Array.from(new Set([...s.chatFocusedNodeIds, nodeId]))
        : s.chatFocusedNodeIds,
    }));
  },

  toggleChat: () => set((s) => ({ chatOpen: !s.chatOpen })),

  setChatModel: (chatModel, provider) => {
    const nextProvider = provider || get().chatProvider;
    set({ chatModel, ...(nextProvider ? { chatProvider: nextProvider } : {}) });
    if (get().serviceState === 'running') {
      void desktopClient
        .request('POST', '/api/config/update', {
          chatProvider: nextProvider || null,
          chatModel,
        })
        .catch(() => {});
    }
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
    set((s) => ({
      chatFocusedNodeIds: s.chatFocusedNodeIds.includes(nodeId)
        ? s.chatFocusedNodeIds.filter((id) => id !== nodeId)
        : [...s.chatFocusedNodeIds, nodeId],
    }));
  },

  detachChatNode: (nodeId) => {
    set((s) => ({
      chatFocusedNodeIds: s.chatFocusedNodeIds.filter((id) => id !== nodeId),
    }));
  },

  sendChatMessage: async (text) => {
    const state = get();
    if (!state.activeCanvasId || !state.activeProject || !text.trim()) return;
    const chatTarget = resolveDefaultProvider(state.providers, 'chat', state.chatProvider);
    if (!chatTarget.provider) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先在设置中一键接入一个本地 Agent CLI');
      return;
    }
    try {
      await flushSaveNow(get());
      const res = await desktopClient.request<{ session: ChatSession }>('POST', '/api/chat/send', {
        projectId: state.activeProject.id,
        canvasId: state.activeCanvasId,
        text: text.trim(),
        provider: chatTarget.provider,
        model: state.chatModel || chatTarget.model,
        focusedNodeIds: state.chatFocusedNodeIds,
      });
      if (res.session) set({ chatSession: res.session });
    } catch (err) {
      state.pushToast('error', `发送失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  stopChatTurn: async () => {
    const id = get().activeCanvasId;
    if (!id) return;
    try {
      const res = await desktopClient.request<{ session: ChatSession }>('POST', '/api/chat/stop', {
        projectId: get().activeProject?.id,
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
      const res = await desktopClient.request<{ session: ChatSession }>('POST', '/api/chat/reset', {
        projectId: get().activeProject?.id,
        canvasId: id,
      });
      if (res.session) set({ chatSession: res.session });
    } catch (err) {
      get().pushToast('error', `重置对话失败: ${err instanceof Error ? err.message : String(err)}`);
    }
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
      const res = await desktopClient.request<{ providers: ProviderInfo[]; config: AppConfig }>(
        'POST',
        '/api/providers/refresh',
        {}
      );
      const installed = res.providers.filter((p) => p.installed).length;
      const chatDef = resolveDefaultProvider(res.providers, 'chat', get().chatProvider);
      set({
        providers: res.providers,
        config: res.config,
        refreshingProviders: false,
        chatProvider: chatDef.provider,
        chatModel: chatDef.provider === get().chatProvider && get().chatModel ? get().chatModel : chatDef.model,
      });
      if (get().settingsOpen) {
        get().pushToast('success', `扫描完成，检测到 ${installed} 个本地 Agent CLI`);
      }
    } catch (err) {
      set({ refreshingProviders: false });
      get().pushToast('error', `扫描失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  connectProvider: async (providerId, customPath) => {
    set({ testingProviderId: providerId });
    try {
      const res = await desktopClient.request<{
        providers: ProviderInfo[];
        config: AppConfig;
        test: ProviderTestResult;
      }>('POST', '/api/providers/connect', {
        providerId,
        ...(customPath !== undefined ? { customPath } : {}),
      });
      const chatDef = resolveDefaultProvider(res.providers, 'chat', get().chatProvider);
      set((s) => ({
        providers: res.providers,
        config: res.config,
        testingProviderId: null,
        lastTestResult: { ...s.lastTestResult, [providerId]: res.test },
        chatProvider: chatDef.provider,
        chatModel: s.chatProvider === chatDef.provider && s.chatModel ? s.chatModel : chatDef.model,
      }));
      const pName = res.providers.find((p) => p.id === providerId)?.name || providerId;
      get().pushToast('success', `已接入 ${pName}`);
      return true;
    } catch (err) {
      set({ testingProviderId: null });
      get().pushToast('error', err instanceof Error ? err.message : String(err));
      return false;
    }
  },

  disconnectProvider: async (providerId) => {
    try {
      const res = await desktopClient.request<{ providers: ProviderInfo[]; config: AppConfig }>(
        'POST',
        '/api/providers/disconnect',
        { providerId }
      );
      const chatDef = resolveDefaultProvider(res.providers, 'chat', get().chatProvider);
      set({
        providers: res.providers,
        config: res.config,
        chatProvider: chatDef.provider,
        chatModel: chatDef.provider === get().chatProvider ? get().chatModel : chatDef.model,
      });
      const pName = res.providers.find((p) => p.id === providerId)?.name || providerId;
      get().pushToast('info', `已断开 ${pName}`);
    } catch (err) {
      get().pushToast('error', `断开失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  connectAllProviders: async () => {
    try {
      const res = await desktopClient.request<{ providers: ProviderInfo[]; config: AppConfig }>(
        'POST',
        '/api/providers/connect-all',
        {}
      );
      const connectedCount = res.providers.filter((p) => p.connected).length;
      const chatDef = resolveDefaultProvider(res.providers, 'chat', get().chatProvider);
      set({
        providers: res.providers,
        config: res.config,
        chatProvider: chatDef.provider,
        chatModel: chatDef.provider === get().chatProvider && get().chatModel ? get().chatModel : chatDef.model,
      });
      get().pushToast('success', `已一键接入 ${connectedCount} 个本地 CLI`);
    } catch (err) {
      get().pushToast('error', `一键接入失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  testProvider: async (providerId, customPath) => {
    set({ testingProviderId: providerId });
    try {
      const res = await desktopClient.request<{
        test: ProviderTestResult;
        providers: ProviderInfo[];
        config: AppConfig;
      }>('POST', '/api/providers/test', {
        providerId,
        ...(customPath !== undefined ? { customPath } : {}),
      });
      set((s) => ({
        testingProviderId: null,
        providers: res.providers,
        config: res.config,
        lastTestResult: { ...s.lastTestResult, [providerId]: res.test },
      }));
      get().pushToast(res.test.ok ? 'success' : 'error', res.test.message);
      return res.test;
    } catch (err) {
      set({ testingProviderId: null });
      get().pushToast('error', err instanceof Error ? err.message : String(err));
      return null;
    }
  },

  openLightbox: (lightbox) => set({ lightbox }),
  closeLightbox: () => set({ lightbox: null }),
}));
