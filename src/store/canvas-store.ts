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
  isImageToPromptSkillNode,
  isSlotHandle,
  resolveImageInputsPreview,
  validateEdgeClient,
} from '../lib/dag';
import { desktopClient, type PrepareCloseReport } from '../lib/desktop-client';
import { appendVersionWithNumber, stampVersionNumbers } from '../lib/versions';
import { snapCoord, snapPosition } from '../lib/grid';
import {
  buildMultiCharacterReplacePrompt,
  formatExpressionParamsSummary,
  getImagePreset,
  type SlotSkillPromptBinding,
} from '../lib/image-presets';
import { describeJobError } from '../lib/job-error';
import type {
  AppConfig,
  BoardActivitySummary,
  BoardBootstrapPayload,
  BoardSummary,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  ChatSession,
  DesktopView,
  DetectedPersonSubject,
  DevRuntimeInfo,
  FolderSummary,
  FsBreadcrumb,
  FsListPayload,
  FsTreePayload,
  GenerateInputSlot,
  GenerationJob,
  ImagePresetKind,
  LightboxState,
  LocalRuntimeStatus,
  ModelRole,
  ProviderId,
  ProviderInfo,
  ProviderSetupState,
  ProviderTestResult,
  RuntimeInfo,
  SettingsTab,
  SkillCatalogItem,
  SkillRegistryMeta,
  UpdateState,
  WorkspaceTab,
  WorkspaceTreeNode,
} from '../types';

function syncAutoCharacterPrompts(nodes: CanvasNode[], edges: CanvasEdge[]): CanvasNode[] {
  let changed = false;
  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const next = nodes.map((node) => {
    if (node.type !== 'generate') return node;
    const subjects = node.data.subjectDetection?.subjects;
    if (!subjects || subjects.length === 0 || node.data.promptAutoManaged === false) {
      return node;
    }
    const refs = resolveImageInputsPreview(nodes, edges, node.id);
    const linkedIndexByHandle = new Map<string, number>();
    for (const r of refs) {
      if (r.slotHandle) linkedIndexByHandle.set(r.slotHandle, r.index);
    }
    const linkedSkillByHandle = new Map<string, SlotSkillPromptBinding>();
    for (const e of edges) {
      if (e.target !== node.id || !isSlotHandle(e.targetHandle)) continue;
      const src = nodeMap.get(e.source);
      if (!src || src.type !== 'skill') continue;
      const summary =
        src.data.skillId === 'expression-adjust'
          ? formatExpressionParamsSummary(src.data.params || {}).directive
          : src.data.description || src.data.skillName || '定向调节';
      linkedSkillByHandle.set(String(e.targetHandle), {
        skillId: src.data.skillId,
        skillName: src.data.skillName || src.data.title || 'Skill',
        summary,
      });
    }
    const compiled = buildMultiCharacterReplacePrompt(
      subjects,
      linkedIndexByHandle,
      linkedSkillByHandle
    );
    if (compiled === node.data.extraPrompt) return node;
    changed = true;
    return {
      ...node,
      data: {
        ...node.data,
        extraPrompt: compiled,
      },
    };
  });
  return changed ? next : nodes;
}

const CLIENT_ID = `client-${Math.random().toString(36).slice(2, 10)}`;

type ActionResult = { ok: boolean; error?: string };

let centerFlowPosGetter: (() => { x: number; y: number }) | null = null;

export function setCenterFlowPosGetter(fn: (() => { x: number; y: number }) | null) {
  centerFlowPosGetter = fn;
}

export function getCenterFlowPos(): { x: number; y: number } {
  return snapPosition(centerFlowPosGetter ? centerFlowPosGetter() : { x: 240, y: 180 });
}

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

const ROLE_MODEL_PRIORITY: Record<ModelRole, RegExp[]> = {
  chat: [
    /neon-high/i,
    /neon-xhigh/i,
    /carbon-high/i,
    /opus.*high/i,
    /opus/i,
    /gpt-6\.3-astra/i,
    /gpt-6\.2-astra/i,
    /astra/i,
    /2\.5-pro/i,
    /sonnet.*high/i,
    /carbon-medium/i,
  ],
  analysis: [
    /hydrogen-low/i,
    /hydrogen-medium/i,
    /carbon-low/i,
    /helium-low/i,
    /sonnet.*low/i,
    /gpt-6\.1-terra/i,
    /gpt-6\.2-sol/i,
    /gpt-6-luna/i,
    /luna/i,
    /haiku/i,
    /flash/i,
    /\blow\b|-low$/i,
  ],
  imageGen: [
    /seedream_5\.5/i,
    /seedream_5\.0_pro/i,
    /hydrogen-low/i,
    /hydrogen-medium/i,
    /carbon-medium/i,
    /gpt-6\.1-terra/i,
    /gpt-6\.2-sol/i,
    /gpt-6-luna/i,
    /gpt-6\.3-astra/i,
    /sol/i,
    /medium/i,
  ],
};

export function pickRecommendedModelClient(provider: ProviderInfo, role: ModelRole): string {
  const models = Array.isArray(provider?.models) ? provider.models : [];
  if (models.length === 0) return '';
  const patterns = ROLE_MODEL_PRIORITY[role] || ROLE_MODEL_PRIORITY.chat;
  for (const pattern of patterns) {
    const matched = models.find((m) => pattern.test(String(m?.id || '')));
    if (matched?.id) return matched.id;
  }
  return models[0]?.id || '';
}

export function resolveDefaultProvider(
  providers: ProviderInfo[],
  capability: ModelRole,
  preferredId?: ProviderId | string | null,
  preferredModel?: string | null
): { provider: ProviderId | ''; model: string } {
  const isReady = (p: ProviderInfo) =>
    Boolean(p.connected && p.installed && p.capabilities?.[capability]);

  const pickModel = (p: ProviderInfo) => {
    const models = Array.isArray(p.models) ? p.models : [];
    if (preferredModel && models.some((m) => m.id === preferredModel)) {
      return preferredModel;
    }
    return pickRecommendedModelClient(p, capability);
  };

  if (preferredId) {
    const exact = providers.find((p) => p.id === preferredId && isReady(p));
    if (exact) {
      return { provider: exact.id, model: pickModel(exact) };
    }
  }
  const first = providers.find(isReady);
  if (first) {
    return { provider: first.id, model: pickRecommendedModelClient(first, capability) };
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
  updateState: UpdateState | null;
  dismissedUpdateVersion: string | null;
  updateRestartDeferredReason: string | null;

  // Workspace & nested folder / board navigation
  workspaceDir: string;
  currentDirPath: string;
  breadcrumbs: FsBreadcrumb[];
  folders: FolderSummary[];
  boards: BoardSummary[];
  looseImagesCount: number;
  folderCoverBoardPath: string | null;
  folderCoverBoardPaths: string[];
  activeBoard: BoardSummary | null;
  siblingBoards: BoardSummary[];
  projectsLoading: boolean;
  syncingBoardFiles: boolean;
  config: AppConfig | null;

  // Sidebar tree, multi-board concurrency & workspace tabs
  workspaceTree: WorkspaceTreeNode[];
  workspaceTreeLoading: boolean;
  boardActivities: Record<string, BoardActivitySummary>;
  unreadCompletedBoards: Record<string, { at: string; summary?: string }>;
  sidebarOpen: boolean;
  sidebarWidth: number;
  workspaceTab: WorkspaceTab;
  expandedFolderPaths: Record<string, boolean>;
  pendingFocusNodeId: string | null;

  // Canvas session state
  ready: boolean;
  loading: boolean;
  loadingLabel: string | null;
  loadingHint: string | null;
  savingState: 'idle' | 'saving' | 'saved' | 'error';
  httpOrigin: string;
  token: string;
  activeCanvasId: string | null;
  canvasName: string;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  dismissedFiles: string[];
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
  providerSetupStates: Partial<Record<ProviderId, ProviderSetupState>>;
  shortcutsOpen: boolean;
  searchOpen: boolean;
  settingsOpen: boolean;
  settingsTab: SettingsTab;
  skillsCatalog: SkillCatalogItem[];
  skillsLoading: boolean;
  skillsRegistryMeta: SkillRegistryMeta | null;
  skillStoreOpen: boolean;
  skillStoreSpawnPos: { x: number; y: number } | null;
  localRuntimes: LocalRuntimeStatus[];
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
  checkForUpdates: (manual?: boolean) => Promise<void>;
  startAppUpdate: () => Promise<void>;
  cancelAppUpdate: () => Promise<void>;
  restartToApplyUpdate: () => Promise<void>;
  dismissUpdateCard: () => void;
  setUpdateSource: (source: string) => Promise<boolean>;
  openUpdateReleaseUrl: (url?: string) => Promise<void>;

  // Nested folder & board actions
  listDir: (dirPath?: string) => Promise<void>;
  fetchWorkspaceTree: () => Promise<void>;
  togglePinRoot: (entryPath: string, pinned?: boolean) => Promise<ActionResult>;
  toggleSidebar: () => void;
  setSidebarOpen: (open: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setWorkspaceTab: (tab: WorkspaceTab) => void;
  toggleFolderExpanded: (folderPath: string) => void;
  setFolderExpanded: (folderPath: string, expanded: boolean) => void;
  expandAncestorsOfPath: (entryPath: string) => void;
  markBoardRead: (boardPath: string) => void;
  focusCanvasNode: (nodeId: string) => void;
  clearPendingFocusNode: () => void;
  openFolderInHub: (folderPath?: string) => Promise<void>;
  createFolder: (
    name: string,
    parentPath?: string,
    baseDir?: string
  ) => Promise<ActionResult & { createdPath?: string }>;
  createBoard: (name: string, parentPath?: string, baseDir?: string) => Promise<ActionResult>;
  importRoot: (dirPath?: string) => Promise<ActionResult & { alreadyExisted?: boolean }>;
  convertFolderToBoard: (dirPath?: string) => Promise<ActionResult>;
  openBoard: (boardPath: string, options?: { skipFlush?: boolean }) => Promise<void>;
  syncBoardFiles: () => Promise<void>;
  setBoardCover: (file: string) => Promise<void>;
  setFolderCoverFromBoard: (
    boardPath: string,
    mode?: 'toggle' | 'add' | 'remove' | 'promote'
  ) => Promise<void>;
  renameEntry: (entryPath: string, name: string) => Promise<ActionResult>;
  moveEntry: (
    sourcePath: string,
    targetFolderPath: string
  ) => Promise<ActionResult & { nextPath?: string; moved?: boolean }>;
  deleteEntry: (entryPath: string, deleteFromDisk?: boolean) => Promise<ActionResult>;
  backToFolder: () => Promise<void>;
  changeWorkspaceDir: (dirPath?: string) => Promise<void>;
  openInFileManager: (targetPath: string) => Promise<void>;

  // Provider / CLI actions
  refreshProviders: () => Promise<void>;
  connectProvider: (providerId: ProviderId, customPath?: string | null) => Promise<boolean>;
  disconnectProvider: (providerId: ProviderId) => Promise<void>;
  connectAllProviders: () => Promise<void>;
  testProvider: (providerId: ProviderId, customPath?: string | null) => Promise<ProviderTestResult | null>;
  fetchProviderSetupStatus: () => Promise<void>;
  startProviderSetup: (providerId: ProviderId, customPath?: string | null) => Promise<void>;
  cancelProviderSetup: (providerId: ProviderId) => Promise<void>;
  verifyProviderSetup: (providerId: ProviderId, customPath?: string | null) => Promise<void>;
  openProviderTerminalLogin: (providerId: ProviderId, customPath?: string | null) => Promise<void>;
  handleSseProviderSetup: (payload: {
    setup?: ProviderSetupState;
    providers?: ProviderInfo[];
    config?: AppConfig;
  }) => void;

  // Canvas actions
  applyFsListPayload: (payload: FsListPayload) => void;
  applyBoardBootstrap: (
    payload: BoardBootstrapPayload,
    options?: { keepLoading?: boolean }
  ) => void;
  handleSseCanvasUpdated: (canvas: CanvasDocument, source?: string, boardPath?: string) => void;
  handleSseJobUpdated: (job: GenerationJob, boardPath?: string) => void;
  handleSseChatUpdated: (session: ChatSession, boardPath?: string) => void;
  handleSseChatDelta: (
    delta: { canvasId: string; messageId: string; text: string; boardPath?: string },
    boardPath?: string
  ) => void;
  handleSseBoardsActivity: (payload: {
    boards?: Record<string, BoardActivitySummary>;
    activeBoardPath?: string | null;
  }) => void;
  handleSseWorkspaceUpdated: (payload: {
    reason?: string;
    tree?: WorkspaceTreeNode[];
  }) => void;

  pushToast: (type: ToastMessage['type'], text: string) => void;
  dismissToast: (id: string) => void;

  onNodesChange: (changes: NodeChange<CanvasNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<CanvasEdge>[]) => void;
  onConnect: (connection: Connection) => void;
  setViewport: (vp: Viewport) => void;
  saveViewport: (vp: Viewport) => void;
  prepareForClose: () => Promise<PrepareCloseReport>;

  addNode: (
    type: CanvasNode['type'],
    position: { x: number; y: number },
    initialData?: Record<string, unknown>,
    options?: { select?: boolean }
  ) => CanvasNode;
  updateNodeData: (nodeId: string, patch: Record<string, unknown>) => void;
  toggleNodeStar: (nodeId: string, versionId?: string | null) => void;
  deleteNodeVersion: (
    nodeId: string,
    versionId: string
  ) => { deleted: boolean; deletedNumber: number | null; nextVersionId: string | null };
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

  renameCurrentBoard: (name: string) => Promise<ActionResult>;
  deleteCurrentBoard: (deleteFromDisk?: boolean) => Promise<ActionResult>;

  uploadImageFile: (
    file: File,
    options?: {
      nodeId?: string;
      position?: { x: number; y: number };
      mode?: 'main' | 'inlineRef';
      connectToNodeId?: string;
      targetHandle?: string;
      select?: boolean;
    }
  ) => Promise<void>;
  spawnImagePresetNode: (sourceNodeId: string, kind: ImagePresetKind) => void;
  detectNodeSubjects: (
    targetNodeId: string,
    sourceNodeId?: string,
    assetId?: string | null,
    force?: boolean
  ) => Promise<void>;
  runNodes: (nodeIds?: string[]) => Promise<void>;
  runAnnotatedEdit: (params: {
    nodeId: string;
    sourceAssetId?: string | null;
    sourceVersionId?: string | null;
    prompt: string;
    annotatedImageBase64?: string | null;
    annotationMode?: 'none' | 'annotate' | 'erase';
    annotationsMeta?: {
      count: number;
      regions: Array<{ x: number; y: number; w: number; h: number; mode: 'annotate' | 'erase' }>;
      strokes: Array<{ mode: 'annotate' | 'erase'; widthNorm: number; points: Array<[number, number]> }>;
    } | null;
    provider?: string | null;
    model?: string | null;
  }) => Promise<GenerationJob | null>;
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
  setSettingsTab: (tab: SettingsTab) => void;
  openSettingsTab: (tab?: SettingsTab) => void;
  setRoleModel: (
    role: ModelRole,
    provider: ProviderId | null,
    model: string | null
  ) => Promise<void>;
  applyDefaultImageModelToBoard: () => void;

  openLightbox: (state: LightboxState) => void;
  closeLightbox: () => void;

  fetchSkillsCatalog: (forceRemote?: boolean) => Promise<void>;
  fetchLocalRuntimes: () => Promise<void>;
  prepareLocalRuntime: (runtimeId?: string) => Promise<void>;
  cancelLocalRuntime: (runtimeId?: string) => Promise<void>;
  handleSseRuntimesUpdated: (runtimes: LocalRuntimeStatus[]) => void;
  openSkillStore: (spawnPos?: { x: number; y: number } | null) => void;
  closeSkillStore: () => void;
  addSkillNodeFromCatalog: (skill: SkillCatalogItem, pos?: { x: number; y: number } | null) => CanvasNode;

  analyzeImageNode: (imageNodeId: string) => Promise<void>;
  toggleAnalysisExpanded: (imageNodeId: string) => void;
  updateAnalysisDimension: (imageNodeId: string, key: string, prompt: string) => void;
  referenceAnalysisDimension: (imageNodeId: string, key: string) => void;

  runReversePromptSkill: (
    skillNodeId: string,
    options?: { sourceNodeId?: string; createNewOutput?: boolean }
  ) => Promise<void>;
  cancelReversePromptSkill: (skillNodeId: string) => Promise<void>;
}

let saveTimer: ReturnType<typeof setTimeout> | null = null;
let inflightSavePromise: Promise<void> | null = null;
let hasPendingDirty = false;
let lastSavedViewport: Viewport | null = null;
let eventSource: EventSource | null = null;
let connectedSseKey = '';
let setupPollTimer: ReturnType<typeof setInterval> | null = null;
let unsubs: Array<() => void> = [];

const SIDEBAR_OPEN_STORAGE_KEY = 'anvel.sidebarOpen';
const SIDEBAR_WIDTH_STORAGE_KEY = 'anvel.sidebarWidth';
const MIN_SIDEBAR_WIDTH = 216;
const MAX_SIDEBAR_WIDTH = 360;
const DEFAULT_SIDEBAR_WIDTH = 256;

function readInitialSidebarOpen(): boolean {
  try {
    const raw = window.localStorage?.getItem(SIDEBAR_OPEN_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // ignore storage errors
  }
  return true;
}

function readInitialSidebarWidth(): number {
  try {
    const raw = Number(window.localStorage?.getItem(SIDEBAR_WIDTH_STORAGE_KEY));
    if (Number.isFinite(raw) && raw >= MIN_SIDEBAR_WIDTH && raw <= MAX_SIDEBAR_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_SIDEBAR_WIDTH;
}

function persistSidebarOpen(open: boolean) {
  try {
    window.localStorage?.setItem(SIDEBAR_OPEN_STORAGE_KEY, open ? '1' : '0');
  } catch {
    // ignore
  }
}

function persistSidebarWidth(width: number) {
  try {
    window.localStorage?.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(Math.round(width)));
  } catch {
    // ignore
  }
}

function ancestorPathsOf(entryPath: string): string[] {
  const clean = String(entryPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean) return [];
  const parts = clean.split('/');
  const out: string[] = [];
  let acc = '';
  for (let i = 0; i < parts.length - 1; i += 1) {
    acc = acc ? `${acc}/${parts[i]}` : parts[i];
    out.push(acc);
  }
  return out;
}

const ACTIVE_SETUP_PHASES = new Set([
  'checking',
  'installing',
  'awaiting_qr',
  'awaiting_login',
  'verifying',
]);

function hasAnyActiveSetup(states: Partial<Record<ProviderId, ProviderSetupState>>): boolean {
  return Object.values(states || {}).some((st) => Boolean(st && ACTIVE_SETUP_PHASES.has(st.phase)));
}

function stopSetupPolling() {
  if (setupPollTimer) {
    clearInterval(setupPollTimer);
    setupPollTimer = null;
  }
}
let boardTransitionSeq = 0;

function waitForCanvasReadyFrame(minDurationMs: number, startedAt: number): Promise<void> {
  const remaining = Math.max(0, minDurationMs - (Date.now() - startedAt));
  return new Promise((resolve) => {
    const finishAfterPaint = () => {
      if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
        window.requestAnimationFrame(() => {
          window.requestAnimationFrame(() => resolve());
        });
      } else {
        resolve();
      }
    };
    if (remaining > 0) {
      setTimeout(finishAfterPaint, remaining);
    } else {
      finishAfterPaint();
    }
  });
}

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
  connectedSseKey = '';
}

function connectSse(
  httpOrigin: string,
  token: string,
  handlers: {
    onCanvasUpdated: (canvas: CanvasDocument, source?: string, boardPath?: string) => void;
    onJobUpdated: (job: GenerationJob, boardPath?: string) => void;
    onChatUpdated: (session: ChatSession, boardPath?: string) => void;
    onChatDelta: (
      delta: { canvasId: string; messageId: string; text: string; boardPath?: string },
      boardPath?: string
    ) => void;
    onProviderSetup?: (payload: {
      setup?: ProviderSetupState;
      providers?: ProviderInfo[];
      config?: AppConfig;
    }) => void;
    onRuntimesUpdated?: (runtimes: LocalRuntimeStatus[]) => void;
    onBoardsActivity?: (payload: {
      boards?: Record<string, BoardActivitySummary>;
      activeBoardPath?: string | null;
    }) => void;
    onWorkspaceUpdated?: (payload: {
      reason?: string;
      tree?: WorkspaceTreeNode[];
    }) => void;
  }
) {
  const key = `${httpOrigin}::${token}`;
  if (eventSource && connectedSseKey === key) return;
  disconnectSse();
  connectedSseKey = key;
  const url = `${httpOrigin}/api/events?token=${encodeURIComponent(token)}`;
  const es = new EventSource(url);
  es.addEventListener('canvas:updated', (ev) => {
    try {
      const parsed = JSON.parse((ev as MessageEvent).data);
      if (parsed?.canvas) handlers.onCanvasUpdated(parsed.canvas, parsed.source, parsed.boardPath);
    } catch {
      // ignore malformed event
    }
  });
  es.addEventListener('job:updated', (ev) => {
    try {
      const job = JSON.parse((ev as MessageEvent).data) as GenerationJob;
      if (job?.id) handlers.onJobUpdated(job, job.boardPath);
    } catch {
      // ignore
    }
  });
  es.addEventListener('chat:updated', (ev) => {
    try {
      const session = JSON.parse((ev as MessageEvent).data) as ChatSession;
      if (session?.canvasId || session?.boardPath) {
        handlers.onChatUpdated(session, session.boardPath);
      }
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
        boardPath?: string;
      };
      if (delta?.messageId) handlers.onChatDelta(delta, delta.boardPath);
    } catch {
      // ignore
    }
  });
  es.addEventListener('provider:setup', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as {
        setup?: ProviderSetupState;
        providers?: ProviderInfo[];
        config?: AppConfig;
      };
      if (payload?.setup) handlers.onProviderSetup?.(payload);
    } catch {
      // ignore
    }
  });
  es.addEventListener('runtime:updated', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as {
        runtimes?: LocalRuntimeStatus[];
      };
      if (Array.isArray(payload?.runtimes)) handlers.onRuntimesUpdated?.(payload.runtimes);
    } catch {
      // ignore
    }
  });
  es.addEventListener('boards:activity', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as {
        boards?: Record<string, BoardActivitySummary>;
        activeBoardPath?: string | null;
      };
      if (payload && typeof payload === 'object') handlers.onBoardsActivity?.(payload);
    } catch {
      // ignore
    }
  });
  es.addEventListener('workspace:updated', (ev) => {
    try {
      const payload = JSON.parse((ev as MessageEvent).data) as {
        reason?: string;
        tree?: WorkspaceTreeNode[];
      };
      if (payload && typeof payload === 'object') handlers.onWorkspaceUpdated?.(payload);
    } catch {
      // ignore
    }
  });
  eventSource = es;
}

function clearPendingSave() {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
}

function parentPathOf(relPath: string): string {
  const clean = String(relPath || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const idx = clean.lastIndexOf('/');
  return idx === -1 ? '' : clean.slice(0, idx);
}

function collectNodeFiles(nodes: CanvasNode[]): Set<string> {
  const set = new Set<string>();
  for (const n of nodes) {
    if (n.type === 'generate') {
      for (const v of n.data.versions || []) {
        const key = String(v.file || v.assetId || '').trim();
        if (key) set.add(key);
      }
      for (const r of n.data.inlineRefs || []) {
        const key = String(r.file || r.assetId || '').trim();
        if (key) set.add(key);
      }
    } else if (n.type === 'image') {
      const key = String(n.data.assetId || '').trim();
      if (key) set.add(key);
    }
  }
  return set;
}

function mergeDismissedAfterDelete(
  currentDismissed: string[],
  removedNodes: CanvasNode[],
  remainingNodes: CanvasNode[]
): string[] {
  const remainingRefs = collectNodeFiles(remainingNodes);
  const removedRefs = collectNodeFiles(removedNodes);
  const next = new Set(currentDismissed);
  for (const file of removedRefs) {
    if (!remainingRefs.has(file)) next.add(file);
  }
  return Array.from(next);
}

function pruneRestoredDismissed(currentDismissed: string[], nodes: CanvasNode[]): string[] {
  const activeRefs = collectNodeFiles(nodes);
  return currentDismissed.filter((f) => !activeRefs.has(f));
}

async function flushSaveNow(state: CanvasStoreState) {
  clearPendingSave();
  if (inflightSavePromise) {
    await inflightSavePromise.catch(() => {});
  }
  if (!state.activeBoard || !state.httpOrigin || !state.token) {
    hasPendingDirty = false;
    return;
  }
  const run = desktopClient
    .request('POST', '/api/board/save', {
      path: state.activeBoard.path,
      nodes: state.nodes,
      edges: state.edges,
      viewport: state.viewport,
      dismissedFiles: state.dismissedFiles,
      clientId: CLIENT_ID,
    })
    .then(() => {
      hasPendingDirty = false;
      lastSavedViewport = state.viewport ? { ...state.viewport } : null;
    });
  inflightSavePromise = run;
  try {
    await run;
  } finally {
    if (inflightSavePromise === run) {
      inflightSavePromise = null;
    }
  }
}

function flushSaveKeepalive(state: CanvasStoreState) {
  if (!saveTimer && !hasPendingDirty) return;
  clearPendingSave();
  if (!state.activeBoard || !state.httpOrigin || !state.token) return;
  try {
    void fetch(`${state.httpOrigin}/api/board/save`, {
      method: 'POST',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        'X-Canvas-Token': state.token,
      },
      body: JSON.stringify({
        path: state.activeBoard.path,
        nodes: state.nodes,
        edges: state.edges,
        viewport: state.viewport,
        dismissedFiles: state.dismissedFiles,
        clientId: CLIENT_ID,
      }),
    });
  } catch {
    // ignore unload save failure
  }
}

function countActiveWork(state: CanvasStoreState) {
  const localJobs = Object.values(state.jobs).filter(
    (j) => j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_agent'
  ).length;
  const localAnalyses = state.nodes.filter(
    (n) =>
      (n.type === 'generate' && n.data.analysis?.status === 'analyzing') ||
      (n.type === 'skill' && n.data.reversePrompt?.status === 'running')
  ).length;
  const localChatStreaming = Boolean(
    state.chatSession?.messages?.some((m) => m.status === 'streaming')
  );

  let serverJobs = 0;
  let serverAnalyses = 0;
  let serverChatStreaming = false;
  for (const act of Object.values(state.boardActivities || {})) {
    serverJobs += act.runningJobs || 0;
    serverAnalyses += act.runningAnalyses || 0;
    if (act.chatStreaming) serverChatStreaming = true;
  }

  return {
    activeJobs: Math.max(localJobs, serverJobs),
    activeAnalyses: Math.max(localAnalyses, serverAnalyses),
    chatStreaming: localChatStreaming || serverChatStreaming,
  };
}

const TRANSIENT_UI_RESET = {
  chatOpen: false,
  chatSession: null as ChatSession | null,
  chatFocusedNodeIds: [] as string[],
  lightbox: null as LightboxState | null,
  shortcutsOpen: false,
  searchOpen: false,
  skillStoreOpen: false,
  skillStoreSpawnPos: null as { x: number; y: number } | null,
  past: [] as GraphSnapshot[],
  future: [] as GraphSnapshot[],
  jobs: {} as Record<string, GenerationJob>,
};

function backfillEmptyGenerateNodes(
  nodes: CanvasNode[],
  providers: ProviderInfo[],
  config: AppConfig | null
): { nodes: CanvasNode[]; changed: boolean } {
  const picked = resolveDefaultProvider(
    providers,
    'imageGen',
    config?.defaultProvider,
    config?.defaultModel
  );
  if (!picked.provider) return { nodes, changed: false };
  let changed = false;
  const nextNodes = nodes.map((n) => {
    if (n.type === 'generate' && !n.data.provider) {
      changed = true;
      return {
        ...n,
        data: {
          ...n.data,
          provider: picked.provider,
          model: n.data.model || picked.model,
        },
      } as CanvasNode;
    }
    return n;
  });
  return { nodes: nextNodes, changed };
}

function scheduleSave(get: () => CanvasStoreState, set: (partial: Partial<CanvasStoreState>) => void) {
  if (saveTimer) clearTimeout(saveTimer);
  hasPendingDirty = true;
  set({ savingState: 'saving' });
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    const state = get();
    if (!state.activeBoard) {
      hasPendingDirty = false;
      return;
    }
    const req = desktopClient
      .request<{
        board?: BoardSummary;
        siblingBoards?: BoardSummary[];
      }>('POST', '/api/board/save', {
        path: state.activeBoard.path,
        nodes: state.nodes,
        edges: state.edges,
        viewport: state.viewport,
        dismissedFiles: state.dismissedFiles,
        clientId: CLIENT_ID,
      })
      .then((res) => {
        if (!saveTimer) {
          hasPendingDirty = false;
          lastSavedViewport = state.viewport ? { ...state.viewport } : null;
        }
        set({
          savingState: saveTimer ? 'saving' : 'saved',
          ...(res.board ? { activeBoard: res.board } : {}),
          ...(res.siblingBoards ? { siblingBoards: res.siblingBoards } : {}),
        });
      })
      .catch((err) => {
        set({ savingState: 'error' });
        state.pushToast('error', `自动保存失败: ${err instanceof Error ? err.message : String(err)}`);
      });
    inflightSavePromise = req;
    try {
      await req;
    } finally {
      if (inflightSavePromise === req) {
        inflightSavePromise = null;
      }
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
  if (type === 'skill') {
    return {
      title: 'Skill',
      skillId: '',
      skillName: 'Skill',
      mode: 'prompt',
      category: 'repair',
      description: '',
      params: {},
      installed: true,
      skillDir: null,
      ...initialData,
    };
  }
  const picked = resolveDefaultProvider(
    providers,
    'imageGen',
    config?.defaultProvider,
    config?.defaultModel
  );
  return {
    title: '空白图片',
    role: 'reference',
    provider: picked.provider,
    model: picked.model,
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
  updateState: null,
  dismissedUpdateVersion: null,
  updateRestartDeferredReason: null,

  workspaceDir: '',
  currentDirPath: '',
  breadcrumbs: [{ name: '全部项目', path: '' }],
  folders: [],
  boards: [],
  looseImagesCount: 0,
  folderCoverBoardPath: null,
  folderCoverBoardPaths: [],
  activeBoard: null,
  siblingBoards: [],
  projectsLoading: false,
  syncingBoardFiles: false,
  config: null,

  workspaceTree: [],
  workspaceTreeLoading: false,
  boardActivities: {},
  unreadCompletedBoards: {},
  sidebarOpen: readInitialSidebarOpen(),
  sidebarWidth: readInitialSidebarWidth(),
  workspaceTab: 'canvas',
  expandedFolderPaths: {},
  pendingFocusNodeId: null,

  ready: false,
  loading: false,
  loadingLabel: null,
  loadingHint: null,
  savingState: 'idle',
  httpOrigin: '',
  token: '',
  activeCanvasId: null,
  canvasName: 'Anvel',
  nodes: [],
  edges: [],
  dismissedFiles: [],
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
  providerSetupStates: {},
  shortcutsOpen: false,
  searchOpen: false,
  settingsOpen: false,
  settingsTab: 'models',
  skillsCatalog: [],
  skillsLoading: false,
  skillsRegistryMeta: null,
  skillStoreOpen: false,
  skillStoreSpawnPos: null,
  localRuntimes: [],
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
    await flushSaveNow(get()).catch(() => {});
    await desktopClient.reloadWindow();
  },

  checkForUpdates: async (manual = true) => {
    if (!desktopClient.isElectron) {
      get().pushToast('info', '仅桌面端支持在线检查与自动更新');
      return;
    }
    try {
      const next = await desktopClient.checkForUpdates({ manual });
      if (!next) return;
      set((s) => ({
        updateState: next,
        dismissedUpdateVersion:
          manual && (next.status === 'available' || next.status === 'shell-upgrade-required' || next.status === 'ready-to-restart')
            ? null
            : s.dismissedUpdateVersion,
      }));
      if (manual) {
        if (next.status === 'up-to-date') {
          get().pushToast('success', `当前已是最新版本 v${next.currentVersion}`);
        } else if (next.status === 'error' && next.error) {
          get().pushToast('error', next.error);
        }
      }
    } catch (err) {
      if (manual) {
        get().pushToast('error', err instanceof Error ? err.message : String(err));
      }
    }
  },

  startAppUpdate: async () => {
    if (!desktopClient.isElectron) return;
    set({ dismissedUpdateVersion: null, updateRestartDeferredReason: null });
    try {
      await flushSaveNow(get()).catch(() => {});
      const res = await desktopClient.downloadAndInstallUpdate({ autoRestart: true });
      if (!res) return;
      set({
        updateState: res.state,
        updateRestartDeferredReason: res.deferred && res.reason ? res.reason : null,
      });
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  cancelAppUpdate: async () => {
    const next = await desktopClient.cancelUpdateDownload();
    if (next) set({ updateState: next });
  },

  restartToApplyUpdate: async () => {
    try {
      await flushSaveNow(get()).catch(() => {});
      await desktopClient.restartToApplyUpdate();
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  dismissUpdateCard: () => {
    const cur = get().updateState;
    const key = cur?.latestVersion || cur?.stagedVersion || '__error__';
    set({ dismissedUpdateVersion: key });
  },

  setUpdateSource: async (source: string) => {
    try {
      const next = await desktopClient.setUpdateSource(source.trim() || null);
      if (next) {
        set({ updateState: next, dismissedUpdateVersion: null });
      }
      get().pushToast(
        'success',
        source.trim() ? '已保存 GitHub 更新源' : '已恢复默认更新源'
      );
      return true;
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
      return false;
    }
  },

  openUpdateReleaseUrl: async (url?: string) => {
    try {
      await desktopClient.openUpdateReleaseUrl(url);
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  initialize: async () => {
    // Cleanup any previous listeners
    for (const u of unsubs) u();
    unsubs = [];

    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const state = get();
      flushSaveKeepalive(state);
      if (!desktopClient.isElectron) {
        const work = countActiveWork(state);
        const busy = work.activeJobs > 0 || work.activeAnalyses > 0 || work.chatStreaming;
        const dirty = hasPendingDirty || state.savingState === 'saving' || state.savingState === 'error';
        if (busy || dirty) {
          e.preventDefault();
          e.returnValue = '';
        }
      }
    };
    const onPageHide = () => {
      flushSaveKeepalive(get());
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    window.addEventListener('pagehide', onPageHide);
    unsubs.push(
      () => window.removeEventListener('beforeunload', onBeforeUnload),
      () => window.removeEventListener('pagehide', onPageHide)
    );

    document.documentElement.setAttribute('data-platform', desktopClient.platform);
    document.documentElement.setAttribute('data-electron', desktopClient.isElectron ? 'true' : 'false');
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
      }),
      desktopClient.onUpdateState((nextState) => {
        set((s) => {
          const prevVer = s.updateState?.latestVersion;
          const versionChanged = Boolean(nextState.latestVersion && nextState.latestVersion !== prevVer);
          return {
            updateState: nextState,
            dismissedUpdateVersion: versionChanged ? null : s.dismissedUpdateVersion,
          };
        });
      }),
      desktopClient.onPrepareClose(() => get().prepareForClose())
    );

    const [devInfo, status, initialUpdateState] = await Promise.all([
      desktopClient.getDevRuntimeInfo(),
      desktopClient.getServiceStatus(),
      desktopClient.getUpdateState(),
    ]);
    set({
      devRuntime: devInfo,
      updateState: initialUpdateState,
      initialized: true,
    });
    if (initialUpdateState?.rolledBackFrom) {
      get().pushToast(
        'info',
        `已自动回退至稳定版本 v${initialUpdateState.currentVersion}（v${initialUpdateState.rolledBackFrom} 启动异常）`
      );
    }

    // If Electron already has an awakened running service (e.g. reopened window on macOS), enter ProjectHub directly
    if (status.running && status.httpOrigin && status.token) {
      set({
        serviceState: 'running',
        httpOrigin: status.httpOrigin,
        token: status.token,
        workspaceDir: status.workspaceDir || '',
        view: 'projects',
      });
      connectSse(status.httpOrigin, status.token, {
        onCanvasUpdated: (canvas, source, bp) => get().handleSseCanvasUpdated(canvas, source, bp),
        onJobUpdated: (job, bp) => get().handleSseJobUpdated(job, bp),
        onChatUpdated: (session, bp) => get().handleSseChatUpdated(session, bp),
        onChatDelta: (delta, bp) => get().handleSseChatDelta(delta, bp),
        onProviderSetup: (setupPayload) => get().handleSseProviderSetup(setupPayload),
        onRuntimesUpdated: (runtimes) => get().handleSseRuntimesUpdated(runtimes),
        onBoardsActivity: (payload) => get().handleSseBoardsActivity(payload),
        onWorkspaceUpdated: (payload) => get().handleSseWorkspaceUpdated(payload),
      });
      await Promise.all([get().listDir(''), get().fetchWorkspaceTree()]);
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
      connectSse(status.httpOrigin, status.token, {
        onCanvasUpdated: (canvas, source, bp) => get().handleSseCanvasUpdated(canvas, source, bp),
        onJobUpdated: (job, bp) => get().handleSseJobUpdated(job, bp),
        onChatUpdated: (session, bp) => get().handleSseChatUpdated(session, bp),
        onChatDelta: (delta, bp) => get().handleSseChatDelta(delta, bp),
        onProviderSetup: (setupPayload) => get().handleSseProviderSetup(setupPayload),
        onRuntimesUpdated: (runtimes) => get().handleSseRuntimesUpdated(runtimes),
        onBoardsActivity: (payload) => get().handleSseBoardsActivity(payload),
        onWorkspaceUpdated: (payload) => get().handleSseWorkspaceUpdated(payload),
      });
      await Promise.all([get().listDir(''), get().fetchWorkspaceTree()]);
      // Trigger a fresh CLI scan in background after entering ProjectHub
      void get().refreshProviders();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({ serviceState: 'error', serviceError: msg });
    }
  },

  stopService: async () => {
    await flushSaveNow(get()).catch(() => {});
    const status = await desktopClient.stopService();
    if (status?.canceled) return;
    boardTransitionSeq += 1;
    clearPendingSave();
    disconnectSse();
    set({
      ...TRANSIENT_UI_RESET,
      serviceState: 'stopped',
      view: 'launcher',
      settingsOpen: false,
      ready: false,
      loading: false,
      loadingLabel: null,
      loadingHint: null,
      httpOrigin: '',
      token: '',
      activeBoard: null,
      activeCanvasId: null,
      siblingBoards: [],
      dismissedFiles: [],
      nodes: [],
      edges: [],
      serverChangedHint: null,
    });
  },

  restartService: async () => {
    await flushSaveNow(get()).catch(() => {});
    clearPendingSave();
    try {
      const status = await desktopClient.restartService();
      if (status?.canceled) return;
      set({ serviceState: 'starting', serverChangedHint: null });
      disconnectSse();
      if (!status.running || !status.httpOrigin || !status.token) {
        throw new Error('重启本地服务失败');
      }
      const devInfo = await desktopClient.getDevRuntimeInfo();
      set({
        serviceState: 'running',
        serviceError: null,
        httpOrigin: status.httpOrigin,
        token: status.token,
        devRuntime: devInfo,
      });
      connectSse(status.httpOrigin, status.token, {
        onCanvasUpdated: (canvas, source, bp) => get().handleSseCanvasUpdated(canvas, source, bp),
        onJobUpdated: (job, bp) => get().handleSseJobUpdated(job, bp),
        onChatUpdated: (session, bp) => get().handleSseChatUpdated(session, bp),
        onChatDelta: (delta, bp) => get().handleSseChatDelta(delta, bp),
        onProviderSetup: (setupPayload) => get().handleSseProviderSetup(setupPayload),
        onRuntimesUpdated: (runtimes) => get().handleSseRuntimesUpdated(runtimes),
        onBoardsActivity: (payload) => get().handleSseBoardsActivity(payload),
        onWorkspaceUpdated: (payload) => get().handleSseWorkspaceUpdated(payload),
      });
      const currentBoard = get().activeBoard;
      if (currentBoard && get().view === 'canvas') {
        await Promise.all([get().openBoard(currentBoard.path), get().fetchWorkspaceTree()]);
      } else {
        await Promise.all([get().listDir(get().currentDirPath), get().fetchWorkspaceTree()]);
      }
      get().pushToast('success', desktopClient.isElectron ? '本地服务已热重启' : '已重新连接本地服务');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set({
        ...TRANSIENT_UI_RESET,
        serviceState: 'error',
        serviceError: msg,
        view: 'launcher',
        settingsOpen: false,
      });
      get().pushToast('error', `重启失败: ${msg}`);
    }
  },

  applyFsListPayload: (payload) => {
    const theme = payload.config?.theme === 'light' ? 'light' : 'dark';
    applyThemeToDom(theme);
    const defaultChat = resolveDefaultProvider(
      payload.providers || [],
      'chat',
      payload.config?.chatProvider,
      payload.config?.chatModel
    );
    set({
      workspaceDir: payload.workspaceDir,
      currentDirPath: payload.currentPath || '',
      breadcrumbs:
        payload.breadcrumbs && payload.breadcrumbs.length > 0
          ? payload.breadcrumbs
          : [{ name: '全部项目', path: '' }],
      folders: payload.folders || [],
      boards: payload.boards || [],
      looseImagesCount: payload.looseImagesCount || 0,
      folderCoverBoardPath: payload.folderCoverBoardPath ?? null,
      folderCoverBoardPaths: Array.isArray(payload.folderCoverBoardPaths)
        ? payload.folderCoverBoardPaths
        : payload.folderCoverBoardPath
          ? [payload.folderCoverBoardPath]
          : [],
      config: payload.config,
      providers: payload.providers || [],
      runtimeInfo: payload.runtimeInfo,
      localRuntimes: Array.isArray(payload.localRuntimes)
        ? payload.localRuntimes
        : get().localRuntimes,
      theme,
      projectsLoading: false,
      chatProvider: defaultChat.provider,
      chatModel: defaultChat.model,
    });
  },

  listDir: async (dirPath) => {
    const target = dirPath ?? get().currentDirPath ?? '';
    set({ projectsLoading: true });
    try {
      const payload = await desktopClient.request<FsListPayload>(
        'GET',
        `/api/fs/list?path=${encodeURIComponent(target)}`
      );
      get().applyFsListPayload(payload);
    } catch (err) {
      set({ projectsLoading: false });
      get().pushToast('error', `读取目录失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  fetchWorkspaceTree: async () => {
    if (!get().httpOrigin || !get().token) return;
    set({ workspaceTreeLoading: true });
    try {
      const payload = await desktopClient.request<FsTreePayload>('GET', '/api/fs/tree');
      set((s) => ({
        workspaceTreeLoading: false,
        workspaceTree: Array.isArray(payload.tree) ? payload.tree : s.workspaceTree,
        boardActivities: payload.activities || s.boardActivities,
      }));
    } catch {
      set({ workspaceTreeLoading: false });
    }
  },

  togglePinRoot: async (entryPath, pinned) => {
    try {
      const payload = await desktopClient.request<
        FsListPayload & {
          path: string;
          pinned: boolean;
          pinnedAt: string | null;
          tree?: WorkspaceTreeNode[];
        }
      >('POST', '/api/fs/toggle-pin', {
        path: entryPath,
        ...(typeof pinned === 'boolean' ? { pinned } : {}),
      });
      if (!get().currentDirPath) {
        get().applyFsListPayload(payload);
      }
      set((s) => ({
        workspaceTree: Array.isArray(payload.tree) ? payload.tree : s.workspaceTree,
      }));
      get().pushToast('info', payload.pinned ? '已置顶至最顶部' : '已取消置顶');
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast('error', `置顶操作失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  toggleSidebar: () => {
    const next = !get().sidebarOpen;
    persistSidebarOpen(next);
    set({ sidebarOpen: next });
  },

  setSidebarOpen: (open) => {
    persistSidebarOpen(open);
    set({ sidebarOpen: open });
  },

  setSidebarWidth: (width) => {
    const clamped = Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.round(width)));
    persistSidebarWidth(clamped);
    set({ sidebarWidth: clamped });
  },

  setWorkspaceTab: (workspaceTab) => {
    set({ workspaceTab });
  },

  toggleFolderExpanded: (folderPath) => {
    set((s) => ({
      expandedFolderPaths: {
        ...s.expandedFolderPaths,
        [folderPath]: !s.expandedFolderPaths[folderPath],
      },
    }));
  },

  setFolderExpanded: (folderPath, expanded) => {
    set((s) => ({
      expandedFolderPaths: {
        ...s.expandedFolderPaths,
        [folderPath]: expanded,
      },
    }));
  },

  expandAncestorsOfPath: (entryPath) => {
    const ancestors = ancestorPathsOf(entryPath);
    if (ancestors.length === 0) return;
    set((s) => {
      const next = { ...s.expandedFolderPaths };
      for (const p of ancestors) next[p] = true;
      return { expandedFolderPaths: next };
    });
  },

  markBoardRead: (boardPath) => {
    if (!boardPath || !get().unreadCompletedBoards[boardPath]) return;
    set((s) => {
      const next = { ...s.unreadCompletedBoards };
      delete next[boardPath];
      return { unreadCompletedBoards: next };
    });
  },

  focusCanvasNode: (nodeId) => {
    if (!nodeId) return;
    set((s) => ({
      workspaceTab: 'canvas',
      pendingFocusNodeId: nodeId,
      nodes: s.nodes.map((n) => ({ ...n, selected: n.id === nodeId })) as CanvasNode[],
    }));
  },

  clearPendingFocusNode: () => {
    if (get().pendingFocusNodeId !== null) {
      set({ pendingFocusNodeId: null });
    }
  },

  openFolderInHub: async (folderPath = '') => {
    boardTransitionSeq += 1;
    if (get().view === 'canvas') {
      await flushSaveNow(get()).catch(() => {});
    }
    set({
      view: 'projects',
      loading: false,
      loadingLabel: null,
      loadingHint: null,
      activeBoard: null,
      activeCanvasId: null,
      chatOpen: false,
      searchOpen: false,
      shortcutsOpen: false,
      lightbox: null,
      currentDirPath: folderPath,
    });
    await Promise.all([get().listDir(folderPath), get().fetchWorkspaceTree()]);
  },

  createFolder: async (name, parentPath, baseDir) => {
    const targetParent = parentPath ?? get().currentDirPath;
    const cleanBase = baseDir?.trim();
    try {
      const payload = await desktopClient.request<FsListPayload & { created: FolderSummary }>(
        'POST',
        '/api/fs/create-folder',
        {
          parentPath: targetParent,
          name: name.trim(),
          ...(targetParent === '' && cleanBase ? { baseDir: cleanBase } : {}),
        }
      );
      get().applyFsListPayload(payload);
      get().pushToast('success', `已创建文件夹「${payload.created?.name || name.trim()}」`);
      return { ok: true, createdPath: payload.created?.path };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast('error', `新建文件夹失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  createBoard: async (name, parentPath, baseDir) => {
    const targetParent =
      parentPath !== undefined
        ? parentPath
        : get().view === 'canvas' && get().activeBoard
          ? parentPathOf(get().activeBoard!.path)
          : get().currentDirPath;
    const cleanBase = baseDir?.trim();
    const displayName = name.trim() || '新画板';
    const seq = ++boardTransitionSeq;
    const startedAt = Date.now();
    await flushSaveNow(get()).catch(() => {});
    set({
      loading: true,
      loadingLabel: `正在创建画板「${displayName}」`,
      loadingHint: '正在初始化画板目录与空白画布…',
    });
    try {
      const payload = await desktopClient.request<BoardBootstrapPayload>(
        'POST',
        '/api/fs/create-board',
        {
          parentPath: targetParent,
          name: displayName,
          ...(targetParent === '' && cleanBase ? { baseDir: cleanBase } : {}),
        }
      );
      if (seq !== boardTransitionSeq) return { ok: true };
      get().applyBoardBootstrap(payload, { keepLoading: true });
      set({ view: 'canvas' });
      await waitForCanvasReadyFrame(160, startedAt);
      if (seq === boardTransitionSeq) {
        set({ loading: false, loadingLabel: null, loadingHint: null });
      }
      get().pushToast('success', `已创建画板「${payload.board.name}」`);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (seq === boardTransitionSeq) {
        set({ loading: false, loadingLabel: null, loadingHint: null });
      }
      get().pushToast('error', `新建画板失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  importRoot: async (dirPath) => {
    let targetDir = dirPath?.trim() || '';
    if (!targetDir) {
      if (!desktopClient.isElectron) {
        return { ok: false, error: '请输入要导入的本地文件夹绝对路径' };
      }
      const picked = await desktopClient.pickDirectory({
        title: '选择要导入的项目或画板文件夹',
        defaultPath: get().workspaceDir || undefined,
      });
      if (!picked) return { ok: false };
      targetDir = picked.trim();
    }
    try {
      const payload = await desktopClient.request<
        FsListPayload & {
          imported?: FolderSummary | BoardSummary;
          alreadyExisted?: boolean;
        }
      >('POST', '/api/fs/import-root', { dirPath: targetDir });
      get().applyFsListPayload(payload);
      if (payload.alreadyExisted) {
        get().pushToast('info', '该文件夹已在项目列表中');
      } else {
        get().pushToast('success', `已导入「${payload.imported?.name || targetDir}」`);
      }
      return { ok: true, alreadyExisted: payload.alreadyExisted };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast('error', `导入文件夹失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  convertFolderToBoard: async (dirPath) => {
    const target = dirPath ?? get().currentDirPath;
    const seq = ++boardTransitionSeq;
    const startedAt = Date.now();
    set({
      loading: true,
      loadingLabel: '正在将文件夹转为画板',
      loadingHint: '正在扫描目录图片并生成画板数据…',
    });
    try {
      const payload = await desktopClient.request<BoardBootstrapPayload>(
        'POST',
        '/api/fs/convert-to-board',
        { path: target }
      );
      if (seq !== boardTransitionSeq) return { ok: true };
      get().applyBoardBootstrap(payload, { keepLoading: true });
      set({ view: 'canvas' });
      await waitForCanvasReadyFrame(180, startedAt);
      if (seq === boardTransitionSeq) {
        set({ loading: false, loadingLabel: null, loadingHint: null });
      }
      const imported = payload.newlyImportedCount || 0;
      get().pushToast(
        'success',
        imported > 0 ? `已转为画板并读取 ${imported} 张图片` : `已将「${payload.board.name}」转为画板`
      );
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (seq === boardTransitionSeq) {
        set({ loading: false, loadingLabel: null, loadingHint: null });
      }
      get().pushToast('error', `转换画板失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  openBoard: async (boardPath, options) => {
    const state = get();
    const matchedName =
      state.boards.find((b) => b.path === boardPath)?.name ||
      state.siblingBoards.find((b) => b.path === boardPath)?.name ||
      boardPath.split('/').filter(Boolean).pop() ||
      '画板';
    const seq = ++boardTransitionSeq;
    const startedAt = Date.now();
    if (!options?.skipFlush && state.view === 'canvas' && state.activeBoard) {
      await flushSaveNow(get()).catch(() => {});
    }
    set({
      loading: true,
      loadingLabel: `正在读取画板「${matchedName}」`,
      loadingHint: '正在加载 canvas.json 节点数据与同步目录图片…',
    });
    try {
      const payload = await desktopClient.request<BoardBootstrapPayload>(
        'POST',
        '/api/board/open',
        { path: boardPath }
      );
      if (seq !== boardTransitionSeq) return;
      get().applyBoardBootstrap(payload, { keepLoading: true });
      set({ view: 'canvas' });
      await waitForCanvasReadyFrame(180, startedAt);
      if (seq === boardTransitionSeq) {
        set({ loading: false, loadingLabel: null, loadingHint: null });
      }
      const imported = payload.newlyImportedCount || 0;
      if (imported > 0) {
        get().pushToast('success', `已从文件夹读取 ${imported} 张新图片`);
      }
    } catch (err) {
      if (seq === boardTransitionSeq) {
        set({ loading: false, loadingLabel: null, loadingHint: null });
      }
      get().pushToast('error', `打开画板失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  syncBoardFiles: async () => {
    const board = get().activeBoard;
    if (!board) return;
    set({ syncingBoardFiles: true });
    try {
      await flushSaveNow(get()).catch(() => {});
      const res = await desktopClient.request<{
        canvas: CanvasDocument;
        newlyImportedCount: number;
        board: BoardSummary;
      }>('POST', '/api/board/sync-files', { path: board.path });
      const state = get();
      const selectedSet = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id));
      const defaultGen = resolveDefaultProvider(
        state.providers,
        'imageGen',
        state.config?.defaultProvider,
        state.config?.defaultModel
      );
      const nextNodes = normalizeLegacyImageNodes(
        (res.canvas?.nodes || []).map((n) => ({
          ...n,
          selected: selectedSet.has(n.id),
        })) as CanvasNode[],
        defaultGen
      );
      set({
        syncingBoardFiles: false,
        nodes: nextNodes,
        edges: (res.canvas?.edges || []) as CanvasEdge[],
        dismissedFiles: res.canvas?.dismissedFiles || state.dismissedFiles,
        activeBoard: res.board || state.activeBoard,
      });
      const count = res.newlyImportedCount || 0;
      get().pushToast(count > 0 ? 'success' : 'info', count > 0 ? `已从文件夹读取 ${count} 张新图片` : '文件夹已同步，暂无新图片');
    } catch (err) {
      set({ syncingBoardFiles: false });
      get().pushToast('error', `同步失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  setBoardCover: async (file) => {
    const board = get().activeBoard;
    const cleanFile = String(file || '').trim();
    if (!board || !cleanFile) return;
    try {
      await flushSaveNow(get()).catch(() => {});
      const res = await desktopClient.request<{
        board?: BoardSummary;
        siblingBoards?: BoardSummary[];
      }>('POST', '/api/board/set-cover', {
        path: board.path,
        file: cleanFile,
        clientId: CLIENT_ID,
      });
      set((s) => ({
        ...(res.board ? { activeBoard: res.board } : {}),
        ...(res.siblingBoards ? { siblingBoards: res.siblingBoards } : {}),
        boards: res.board
          ? s.boards.map((b) => (b.path === res.board!.path ? res.board! : b))
          : s.boards,
      }));
      get().pushToast('success', '已设为当前画板封面');
    } catch (err) {
      get().pushToast('error', `设置封面失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  setFolderCoverFromBoard: async (boardPath, mode = 'toggle') => {
    const cleanPath = String(boardPath || '').trim();
    if (!cleanPath) return;
    try {
      const payload = await desktopClient.request<
        FsListPayload & {
          action?: 'added' | 'removed' | 'promoted';
          replacedOldest?: boolean;
          parentName?: string;
          coverBoardPaths?: string[];
        }
      >('POST', '/api/fs/set-folder-cover', { boardPath: cleanPath, mode });
      get().applyFsListPayload(payload);
      const targetName = payload.parentName || '上一层文件夹';
      const count = Array.isArray(payload.coverBoardPaths) ? payload.coverBoardPaths.length : 0;
      if (payload.action === 'removed') {
        get().pushToast('info', `已从「${targetName}」封面中移除（${count}/3）`);
      } else if (payload.action === 'promoted') {
        get().pushToast('success', `已设为「${targetName}」首张封面（${count}/3）`);
      } else if (payload.replacedOldest) {
        get().pushToast('success', `已设为「${targetName}」封面，已替换最早一项（${count}/3）`);
      } else {
        get().pushToast('success', `已设为「${targetName}」封面（${count}/3）`);
      }
    } catch (err) {
      get().pushToast('error', `设置文件夹封面失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  renameEntry: async (entryPath, name) => {
    const isActiveBoard = get().activeBoard?.path === entryPath;
    if (isActiveBoard) {
      await flushSaveNow(get()).catch(() => {});
    }
    try {
      const payload = await desktopClient.request<
        FsListPayload & { nextPath: string; folderRenamed: boolean }
      >('POST', '/api/fs/rename', { path: entryPath, name: name.trim() });
      get().applyFsListPayload(payload);
      if (isActiveBoard && payload.nextPath) {
        clearPendingSave();
        if (get().view === 'canvas') {
          await get().openBoard(payload.nextPath, { skipFlush: true });
        }
      }
      get().pushToast('success', `已重命名为「${name.trim()}」`);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast('error', `重命名失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  moveEntry: async (sourcePath, targetFolderPath) => {
    const cleanSource = String(sourcePath || '').replace(/\/+$/, '');
    const cleanTarget = String(targetFolderPath || '').replace(/\/+$/, '');
    if (!cleanSource) return { ok: false, error: '无效的源路径' };

    const activeBoard = get().activeBoard;
    const affectsActiveBoard = Boolean(
      activeBoard &&
        (activeBoard.path === cleanSource || activeBoard.path.startsWith(`${cleanSource}/`))
    );
    if (affectsActiveBoard) {
      await flushSaveNow(get()).catch(() => {});
    }

    try {
      const payload = await desktopClient.request<
        FsListPayload & {
          moved: boolean;
          kind: 'folder' | 'board';
          name: string;
          sourcePath: string;
          nextPath: string;
          sourceParentPath: string;
          targetParentPath: string;
          targetName: string;
        }
      >('POST', '/api/fs/move', {
        sourcePath: cleanSource,
        targetPath: cleanTarget,
        currentDir: get().currentDirPath,
      });

      if (!payload.moved) {
        return { ok: true, nextPath: payload.nextPath, moved: false };
      }

      const remapPath = (p: string): string => {
        if (p === cleanSource) return payload.nextPath;
        if (p.startsWith(`${cleanSource}/`)) {
          return `${payload.nextPath}${p.slice(cleanSource.length)}`;
        }
        return p;
      };

      get().applyFsListPayload(payload);

      // Remap expanded folder paths, unread badges & board activities, and auto-expand destination ancestors
      set((state) => {
        const nextExpanded: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(state.expandedFolderPaths)) {
          if (v) nextExpanded[remapPath(k)] = true;
        }
        if (cleanTarget) {
          const segs = cleanTarget.split('/').filter(Boolean);
          let acc = '';
          for (const seg of segs) {
            acc = acc ? `${acc}/${seg}` : seg;
            nextExpanded[acc] = true;
          }
        }

        const nextUnread: typeof state.unreadCompletedBoards = {};
        for (const [k, v] of Object.entries(state.unreadCompletedBoards)) {
          nextUnread[remapPath(k)] = v;
        }

        const nextActs: typeof state.boardActivities = {};
        for (const [k, v] of Object.entries(state.boardActivities)) {
          const nk = remapPath(k);
          nextActs[nk] = nk === k ? v : { ...v, boardPath: nk };
        }

        return {
          expandedFolderPaths: nextExpanded,
          unreadCompletedBoards: nextUnread,
          boardActivities: nextActs,
        };
      });

      if (affectsActiveBoard && activeBoard) {
        clearPendingSave();
        const nextActivePath = remapPath(activeBoard.path);
        if (get().view === 'canvas') {
          await get().openBoard(nextActivePath, { skipFlush: true });
        } else {
          set((s) => ({
            activeBoard: s.activeBoard ? { ...s.activeBoard, path: nextActivePath } : null,
          }));
        }
      }

      get().pushToast(
        'success',
        payload.targetParentPath
          ? `已将「${payload.name}」移入「${payload.targetName}」`
          : `已将「${payload.name}」移至「全部项目」根目录`
      );
      return { ok: true, nextPath: payload.nextPath, moved: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast('error', `移动失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  deleteEntry: async (entryPath, deleteFromDisk = false) => {
    const isRootEntry = !entryPath.includes('/');
    const activeBoard = get().activeBoard;
    const affectsActiveBoard = Boolean(
      activeBoard && (activeBoard.path === entryPath || activeBoard.path.startsWith(`${entryPath}/`))
    );
    if (affectsActiveBoard) {
      clearPendingSave();
    }
    try {
      const payload = await desktopClient.request<FsListPayload>('POST', '/api/fs/delete', {
        path: entryPath,
        ...(isRootEntry ? { deleteFromDisk: Boolean(deleteFromDisk) } : {}),
      });
      get().applyFsListPayload(payload);
      if (affectsActiveBoard) {
        boardTransitionSeq += 1;
        set({
          ...TRANSIENT_UI_RESET,
          loading: false,
          loadingLabel: null,
          loadingHint: null,
          activeBoard: null,
          activeCanvasId: null,
          siblingBoards: [],
          dismissedFiles: [],
          view: 'projects',
          nodes: [],
          edges: [],
        });
      }
      void get().fetchWorkspaceTree();
      get().pushToast(
        'info',
        isRootEntry && !deleteFromDisk
          ? '已从项目列表移除（保留本地原文件夹）'
          : '已永久移除本地文件夹'
      );
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      get().pushToast('error', `删除失败: ${msg}`);
      return { ok: false, error: msg };
    }
  },

  backToFolder: async () => {
    boardTransitionSeq += 1;
    const targetParent = get().activeBoard ? parentPathOf(get().activeBoard!.path) : get().currentDirPath;
    if (get().view === 'canvas') {
      await flushSaveNow(get()).catch(() => {});
    }
    set({
      view: 'projects',
      loading: false,
      loadingLabel: null,
      loadingHint: null,
      activeBoard: null,
      activeCanvasId: null,
      chatOpen: false,
      searchOpen: false,
      shortcutsOpen: false,
      lightbox: null,
      currentDirPath: targetParent,
    });
    await Promise.all([get().listDir(targetParent), get().fetchWorkspaceTree()]);
  },

  changeWorkspaceDir: async (dirPath) => {
    try {
      let nextPath = dirPath || null;
      if (!nextPath) {
        if (!desktopClient.isElectron) {
          get().pushToast('info', '网页预览模式不支持系统目录选择，请在设置中输入本地路径切换');
          return;
        }
        nextPath = await desktopClient.pickDirectory({
          title: '选择 Anvel 项目存储根目录',
          defaultPath: get().workspaceDir || undefined,
        });
      }
      if (!nextPath) return;
      await flushSaveNow(get()).catch(() => {});
      clearPendingSave();
      const res = await desktopClient.request<{ workspaceDir?: string }>('POST', '/api/workspace/set', {
        workspaceDir: nextPath,
      });
      const resolvedDir = res.workspaceDir || nextPath;
      const devInfo = await desktopClient.syncWorkspaceDir(resolvedDir).catch(() => null);
      boardTransitionSeq += 1;
      disconnectSse();
      set({
        ...TRANSIENT_UI_RESET,
        loading: false,
        loadingLabel: null,
        loadingHint: null,
        workspaceDir: resolvedDir,
        currentDirPath: '',
        activeBoard: null,
        activeCanvasId: null,
        siblingBoards: [],
        dismissedFiles: [],
        view: 'projects',
        nodes: [],
        edges: [],
        ...(devInfo ? { devRuntime: devInfo } : {}),
      });
      await Promise.all([get().listDir(''), get().fetchWorkspaceTree()]);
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

  applyBoardBootstrap: (payload, options) => {
    const jobsMap: Record<string, GenerationJob> = {};
    for (const j of payload.jobs || []) {
      jobsMap[j.id] = j;
    }
    const prevOrigin = get().httpOrigin;
    const prevToken = get().token;
    const providers = payload.providers || [];
    const defaultGen = resolveDefaultProvider(
      providers,
      'imageGen',
      payload.config?.defaultProvider,
      payload.config?.defaultModel
    );
    const defaultChat = resolveDefaultProvider(
      providers,
      'chat',
      payload.config?.chatProvider || payload.chatSession?.engine,
      payload.config?.chatModel || payload.chatSession?.model
    );
    const chosenChatModels =
      providers.find((p) => p.id === defaultChat.provider)?.models || [];
    const sessionModel =
      defaultChat.provider === payload.config?.chatProvider && payload.config?.chatModel
        ? payload.config.chatModel
        : defaultChat.provider === payload.chatSession?.engine && payload.chatSession?.model
          ? payload.chatSession.model
          : defaultChat.model || get().chatModel;
    const resolvedChatModel =
      chosenChatModels.some((m) => m.id === sessionModel)
        ? sessionModel
        : defaultChat.model;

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
    const initialVp = payload.canvas?.viewport || { x: 0, y: 0, zoom: 1 };
    lastSavedViewport = { ...initialVp };
    hasPendingDirty = false;

    const prevUnread = { ...get().unreadCompletedBoards };
    delete prevUnread[payload.board.path];
    const nextExpanded = { ...get().expandedFolderPaths };
    for (const anc of ancestorPathsOf(payload.board.path)) {
      nextExpanded[anc] = true;
    }

    set({
      ready: true,
      loading: options?.keepLoading ? get().loading : false,
      ...(options?.keepLoading ? {} : { loadingLabel: null, loadingHint: null }),
      httpOrigin: payload.httpOrigin,
      token: payload.token,
      activeBoard: payload.board,
      currentDirPath: payload.parentPath ?? parentPathOf(payload.board.path),
      breadcrumbs:
        payload.breadcrumbs && payload.breadcrumbs.length > 0
          ? payload.breadcrumbs
          : get().breadcrumbs,
      siblingBoards: payload.siblingBoards || [payload.board],
      workspaceDir: payload.runtimeInfo?.workspaceDir || get().workspaceDir,
      config: payload.config || get().config,
      theme,
      activeCanvasId: payload.canvas?.id || payload.board.path,
      canvasName: payload.board.name || payload.canvas?.name || '画板',
      nodes: migrated.nodes,
      edges: normalizedEdges,
      dismissedFiles: payload.canvas?.dismissedFiles || [],
      viewport: payload.canvas?.viewport || { x: 0, y: 0, zoom: 1 },
      jobs: jobsMap,
      providers,
      savingState: 'idle',
      chatSession: payload.chatSession ?? null,
      chatProvider: defaultChat.provider,
      chatModel: resolvedChatModel,
      chatFocusedNodeIds: [],
      runtimeInfo: payload.runtimeInfo ?? get().runtimeInfo,
      localRuntimes: Array.isArray(payload.localRuntimes)
        ? payload.localRuntimes
        : get().localRuntimes,
      boardActivities: payload.boardActivities || get().boardActivities,
      unreadCompletedBoards: prevUnread,
      expandedFolderPaths: nextExpanded,
      past: [],
      future: [],
    });

    if (migrated.changed) scheduleSave(get, set);

    // Proactively download local super-resolution engine if board uses hd-upscale and cache isn't ready
    const hasHdUpscale = migrated.nodes.some(
      (n) => n.type === 'skill' && (n.data as { skillId?: string })?.skillId === 'hd-upscale'
    );
    const currentRuntimes = Array.isArray(payload.localRuntimes)
      ? payload.localRuntimes
      : get().localRuntimes;
    const esrganRt = currentRuntimes.find((r) => r.id === 'realesrgan');
    if (hasHdUpscale && esrganRt && esrganRt.status === 'idle') {
      void get().prepareLocalRuntime('realesrgan');
    }

    if (
      payload.httpOrigin &&
      payload.token &&
      (!eventSource || payload.httpOrigin !== prevOrigin || payload.token !== prevToken)
    ) {
      connectSse(payload.httpOrigin, payload.token, {
        onCanvasUpdated: (canvas, source, bp) => get().handleSseCanvasUpdated(canvas, source, bp),
        onJobUpdated: (job, bp) => get().handleSseJobUpdated(job, bp),
        onChatUpdated: (session, bp) => get().handleSseChatUpdated(session, bp),
        onChatDelta: (delta, bp) => get().handleSseChatDelta(delta, bp),
        onProviderSetup: (setupPayload) => get().handleSseProviderSetup(setupPayload),
        onRuntimesUpdated: (runtimes) => get().handleSseRuntimesUpdated(runtimes),
        onBoardsActivity: (actPayload) => get().handleSseBoardsActivity(actPayload),
        onWorkspaceUpdated: (wsPayload) => get().handleSseWorkspaceUpdated(wsPayload),
      });
    }
    if (get().workspaceTree.length === 0) {
      void get().fetchWorkspaceTree();
    }
  },

  handleSseCanvasUpdated: (canvas, source, boardPath) => {
    if (source === CLIENT_ID) return;
    const state = get();
    if (state.view !== 'canvas' || !state.activeBoard) return;
    if (boardPath && boardPath !== state.activeBoard.path) {
      return;
    }
    if (
      !boardPath &&
      canvas.id &&
      state.activeCanvasId &&
      canvas.id !== state.activeCanvasId &&
      canvas.id !== state.activeBoard.path
    ) {
      return;
    }
    const selectedSet = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id));
    const defaultGen = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );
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
    const prevNodes = state.nodes;
    set({
      canvasName: canvas.name || state.canvasName,
      nodes: mergedNodes,
      edges: normalizedEdges,
      ...(Array.isArray(canvas.dismissedFiles) ? { dismissedFiles: canvas.dismissedFiles } : {}),
    });
    if (source === 'reverse-prompt') {
      for (const next of mergedNodes) {
        if (next.type !== 'skill') continue;
        const prev = prevNodes.find((n) => n.id === next.id);
        if (prev?.type === 'skill' && prev.data.reversePrompt?.status === 'running') {
          if (next.data.reversePrompt?.status === 'done') {
            get().pushToast('success', '提示词反推完成，已输出到文本节点');
          } else if (next.data.reversePrompt?.status === 'error') {
            get().pushToast(
              'error',
              `反推提示词失败：${describeJobError(next.data.reversePrompt?.error).title}`
            );
          }
        }
      }
    }
  },

  handleSseJobUpdated: (job, boardPath) => {
    const state = get();
    const effectiveBoardPath = boardPath || job.boardPath || null;
    const isCurrentBoard =
      state.view === 'canvas' &&
      Boolean(state.activeBoard) &&
      (!effectiveBoardPath || effectiveBoardPath === state.activeBoard?.path);

    if (isCurrentBoard) {
      set((s) => ({
        jobs: {
          ...s.jobs,
          [job.id]: job,
        },
      }));
    }

    const boardPrefix =
      !isCurrentBoard && job.boardName ? `「${job.boardName}」的` : '';
    if (job.status === 'failed' && job.error) {
      get().pushToast(
        'error',
        `${boardPrefix}「${job.nodeTitle}」生成失败：${describeJobError(job.error, job.finishedAt).title}`
      );
    } else if (job.status === 'succeeded') {
      if (!isCurrentBoard && effectiveBoardPath) {
        set((s) => ({
          unreadCompletedBoards: {
            ...s.unreadCompletedBoards,
            [effectiveBoardPath]: {
              at: job.finishedAt || new Date().toISOString(),
              summary: `「${job.nodeTitle}」生成完成`,
            },
          },
        }));
      }
      get().pushToast('success', `${boardPrefix}「${job.nodeTitle}」生成完成`);
    }
  },

  handleSseChatUpdated: (session, boardPath) => {
    const state = get();
    if (state.view !== 'canvas' || !state.activeBoard) return;
    const effectiveBoardPath = boardPath || session.boardPath || null;
    if (effectiveBoardPath && effectiveBoardPath !== state.activeBoard.path) {
      return;
    }
    if (
      !effectiveBoardPath &&
      session.canvasId &&
      state.activeCanvasId &&
      session.canvasId !== state.activeCanvasId &&
      session.canvasId !== state.activeBoard.path
    ) {
      return;
    }
    set({ chatSession: session });
  },

  handleSseChatDelta: (delta, boardPath) => {
    const state = get();
    if (state.view !== 'canvas' || !state.activeBoard || !state.chatSession) return;
    const effectiveBoardPath = boardPath || delta.boardPath || null;
    if (effectiveBoardPath && effectiveBoardPath !== state.activeBoard.path) {
      return;
    }
    if (
      !effectiveBoardPath &&
      delta.canvasId &&
      state.activeCanvasId &&
      delta.canvasId !== state.activeCanvasId &&
      delta.canvasId !== state.activeBoard.path
    ) {
      return;
    }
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

  handleSseBoardsActivity: (payload) => {
    const nextBoards = payload?.boards || {};
    const state = get();
    const prevBoards = state.boardActivities || {};
    const nextUnread = { ...state.unreadCompletedBoards };
    const viewingBoardPath = state.view === 'canvas' ? state.activeBoard?.path || null : null;

    for (const [bPath, act] of Object.entries(nextBoards)) {
      if (bPath === viewingBoardPath) {
        delete nextUnread[bPath];
        continue;
      }
      const prevCompleted = prevBoards[bPath]?.lastCompletedAt || null;
      if (act.lastCompletedAt && act.lastCompletedAt !== prevCompleted) {
        nextUnread[bPath] = {
          at: act.lastCompletedAt,
          summary: act.lastSummary || '后台任务已完成',
        };
      }
    }

    set({
      boardActivities: nextBoards,
      unreadCompletedBoards: nextUnread,
    });
  },

  handleSseWorkspaceUpdated: (payload) => {
    if (Array.isArray(payload?.tree)) {
      set({ workspaceTree: payload.tree });
    }
    if (get().view === 'projects') {
      void get().listDir(get().currentDirPath);
    }
  },

  onNodesChange: (changes) => {
    const prevNodes = get().nodes;
    const nextNodes = applyNodeChanges(changes, prevNodes);
    const removedIds = new Set(
      changes.filter((c) => c.type === 'remove').map((c) => c.id)
    );
    if (removedIds.size > 0) {
      const removedNodes = prevNodes.filter((n) => removedIds.has(n.id));
      const nextDismissed = mergeDismissedAfterDelete(
        get().dismissedFiles,
        removedNodes,
        nextNodes
      );
      set({ nodes: nextNodes, dismissedFiles: nextDismissed });
    } else {
      set({ nodes: nextNodes });
    }
    const meaningful = changes.some((c) => c.type !== 'select' && c.type !== 'dimensions');
    if (meaningful) {
      scheduleSave(get, set);
    }
  },

  onEdgesChange: (changes) => {
    const state = get();
    const nextEdges = applyEdgeChanges(changes, state.edges);
    const meaningful = changes.some((c) => c.type !== 'select');
    if (meaningful) {
      set({
        nodes: syncAutoCharacterPrompts(state.nodes, nextEdges),
        edges: nextEdges,
      });
      scheduleSave(get, set);
    } else {
      set({ edges: nextEdges });
    }
  },

  onConnect: (connection) => {
    const state = get();
    if (!connection.source || !connection.target) return;
    const targetNode = state.nodes.find((n) => n.id === connection.target);
    const keepSlotHandle = isSlotHandle(connection.targetHandle);
    const isTargetReverseSkill = isImageToPromptSkillNode(targetNode);
    const resolvedTargetHandle =
      targetNode?.type === 'generate'
        ? keepSlotHandle
          ? connection.targetHandle
          : 'any-in'
        : isTargetReverseSkill
          ? 'image-in'
          : connection.targetHandle;
    // Dedicated replacement slot holds 1 replacement image; swapping replaces the old slot wire
    const baseEdges = keepSlotHandle
      ? state.edges.filter(
          (e) => !(e.target === connection.target && e.targetHandle === resolvedTargetHandle)
        )
      : state.edges;
    const check = validateEdgeClient(state.nodes, baseEdges, {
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
      baseEdges
    );
    const nextNodes = syncAutoCharacterPrompts(state.nodes, nextEdges);
    set({ nodes: nextNodes, edges: nextEdges });
    if (isTargetReverseSkill) {
      void get().runReversePromptSkill(targetNode!.id, {
        sourceNodeId: connection.source,
        createNewOutput: true,
      });
      return;
    }
    scheduleSave(get, set);
  },

  setViewport: (viewport) => set({ viewport }),

  saveViewport: (viewport) => {
    set({ viewport });
    if (!get().activeBoard) return;
    const prev = lastSavedViewport;
    const moved =
      !prev ||
      Math.abs(prev.x - viewport.x) > 1 ||
      Math.abs(prev.y - viewport.y) > 1 ||
      Math.abs(prev.zoom - viewport.zoom) > 0.005;
    if (moved) {
      scheduleSave(get, set);
    }
  },

  prepareForClose: async () => {
    const state = get();
    let saveError: string | null = null;
    let flushed = true;

    const needsFlush =
      Boolean(saveTimer) ||
      Boolean(inflightSavePromise) ||
      hasPendingDirty ||
      state.savingState === 'saving' ||
      state.savingState === 'error';

    if (needsFlush && state.activeBoard && state.httpOrigin && state.token) {
      try {
        await flushSaveNow(get());
        set({ savingState: 'saved' });
      } catch (err) {
        flushed = false;
        saveError = err instanceof Error ? err.message : String(err);
        set({ savingState: 'error' });
      }
    }

    const latest = get();
    const work = countActiveWork(latest);
    return {
      ok: flushed && !saveError,
      flushed,
      saveError,
      activeJobs: work.activeJobs,
      activeAnalyses: work.activeAnalyses,
      chatStreaming: work.chatStreaming,
      activeBoardName: latest.activeBoard?.name || latest.canvasName || null,
    };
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
      dismissedFiles: pruneRestoredDismissed(state.dismissedFiles, prev.nodes),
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
      dismissedFiles: pruneRestoredDismissed(state.dismissedFiles, next.nodes),
      past: [...state.past.slice(-39), currentSnap],
      future: state.future.slice(1),
    });
    scheduleSave(get, set);
    state.pushToast('info', '已重做操作');
  },

  addNode: (type, position, initialData = {}, options = {}) => {
    const state = get();
    const shouldSelect = options.select !== false;
    state.pushHistory();
    const id = `${type}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const node = {
      id,
      type,
      position: snapPosition(position),
      selected: shouldSelect,
      data: makeDefaultNodeData(type, state.providers, state.config, initialData),
    } as CanvasNode;
    set((s) => ({
      nodes: shouldSelect
        ? ([...s.nodes.map((n) => (n.selected ? { ...n, selected: false } : n)), node] as CanvasNode[])
        : ([...s.nodes, node] as CanvasNode[]),
    }));
    scheduleSave(get, set);
    return node;
  },

  updateNodeData: (nodeId, patch) => {
    set((s) => {
      const updated = s.nodes.map((n) =>
        n.id === nodeId ? ({ ...n, data: { ...n.data, ...patch } } as CanvasNode) : n
      );
      const target = updated.find((n) => n.id === nodeId);
      const nextNodes =
        target?.type === 'skill' && 'params' in patch
          ? syncAutoCharacterPrompts(updated, s.edges)
          : updated;
      return { nodes: nextNodes };
    });
    scheduleSave(get, set);
  },

  toggleNodeStar: (nodeId, versionId) => {
    let changed = false;
    const now = new Date().toISOString();
    set((s) => {
      const updated = s.nodes.map((n) => {
        if (n.id !== nodeId) return n;
        if (n.type === 'image') {
          if (!n.data.url) return n;
          changed = true;
          const nextStarred = !Boolean(n.data.starred);
          return {
            ...n,
            data: {
              ...n.data,
              starred: nextStarred,
              starredAt: nextStarred ? now : null,
            },
          } as CanvasNode;
        }
        if (n.type === 'generate') {
          const versions = Array.isArray(n.data.versions) ? n.data.versions : [];
          if (versions.length === 0) return n;
          const targetId =
            versionId ||
            n.data.activeVersionId ||
            versions[versions.length - 1]?.id ||
            null;
          if (!targetId) return n;
          const nextVersions = versions.map((v) => {
            if (v.id !== targetId) return v;
            changed = true;
            const nextStarred = !Boolean(v.starred);
            return {
              ...v,
              starred: nextStarred,
              starredAt: nextStarred ? now : null,
            };
          });
          if (!changed) return n;
          return {
            ...n,
            data: {
              ...n.data,
              versions: nextVersions,
            },
          } as CanvasNode;
        }
        return n;
      });
      return changed ? { nodes: updated } : {};
    });
    if (changed) {
      scheduleSave(get, set);
    }
  },

  deleteNodeVersion: (nodeId, versionId) => {
    const state = get();
    const targetNode = state.nodes.find((n) => n.id === nodeId);
    if (!targetNode || targetNode.type !== 'generate') {
      return { deleted: false, deletedNumber: null, nextVersionId: null };
    }
    const rawVersions = Array.isArray(targetNode.data.versions) ? targetNode.data.versions : [];
    if (rawVersions.length <= 1) {
      return { deleted: false, deletedNumber: null, nextVersionId: rawVersions[0]?.id || null };
    }

    const { versions: stamped, nextVersionNumber } = stampVersionNumbers(
      rawVersions,
      targetNode.data.nextVersionNumber
    );
    const delIdx = stamped.findIndex((v) => v.id === versionId);
    if (delIdx < 0) {
      return { deleted: false, deletedNumber: null, nextVersionId: targetNode.data.activeVersionId };
    }

    const deletedVersion = stamped[delIdx];
    const deletedNumber = deletedVersion.versionNumber;
    const remaining = stamped.filter((v) => v.id !== versionId);
    const neighbor = remaining[Math.max(0, delIdx - 1)] || remaining[0] || null;
    const nextActiveId =
      targetNode.data.activeVersionId === versionId
        ? neighbor?.id || null
        : targetNode.data.activeVersionId || neighbor?.id || null;

    state.pushHistory();
    const removedSynth: CanvasNode[] = [
      {
        ...targetNode,
        data: {
          ...targetNode.data,
          versions: [deletedVersion],
          inlineRefs: [],
        },
      } as CanvasNode,
    ];
    set((s) => {
      const nextNodes = s.nodes.map((n) =>
        n.id === nodeId && n.type === 'generate'
          ? ({
              ...n,
              data: {
                ...n.data,
                versions: remaining,
                nextVersionNumber,
                activeVersionId: nextActiveId,
              },
            } as CanvasNode)
          : n
      );
      return {
        nodes: nextNodes,
        dismissedFiles: mergeDismissedAfterDelete(s.dismissedFiles, removedSynth, nextNodes),
      };
    });
    scheduleSave(get, set);
    const undoKey = desktopClient.platform === 'darwin' ? '⌘Z' : 'Ctrl+Z';
    get().pushToast('info', `已删除 v${deletedNumber}（可按 ${undoKey} 撤销）`);
    return {
      deleted: true,
      deletedNumber,
      nextVersionId: neighbor?.id || null,
    };
  },

  deleteSelected: () => {
    const state = get();
    const selectedNodeIds = new Set(state.nodes.filter((n) => n.selected).map((n) => n.id));
    const selectedEdgeIds = new Set(state.edges.filter((e) => e.selected).map((e) => e.id));
    if (selectedNodeIds.size === 0 && selectedEdgeIds.size === 0) return;
    state.pushHistory();
    const removedNodes = state.nodes.filter((n) => selectedNodeIds.has(n.id));
    const nextEdges = state.edges.filter(
      (e) =>
        !selectedEdgeIds.has(e.id) &&
        !selectedNodeIds.has(e.source) &&
        !selectedNodeIds.has(e.target)
    );
    const nextNodes = syncAutoCharacterPrompts(
      state.nodes.filter((n) => !selectedNodeIds.has(n.id)),
      nextEdges
    );
    set({
      nodes: nextNodes,
      edges: nextEdges,
      dismissedFiles: mergeDismissedAfterDelete(state.dismissedFiles, removedNodes, nextNodes),
    });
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
    const nextEdges = state.edges.filter((e) => e.source !== nodeId && e.target !== nodeId);
    const nextNodes = syncAutoCharacterPrompts(
      state.nodes.filter((n) => n.id !== nodeId),
      nextEdges
    );
    set({
      nodes: nextNodes,
      edges: nextEdges,
      dismissedFiles: mergeDismissedAfterDelete(state.dismissedFiles, [target], nextNodes),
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

    // Measure actual unscaled world-space card dimensions from the live DOM (including tall portrait images,
    // joined replacement slots, and expanded analysis panels) so vertical stacking never overlaps.
    const measuredSizes = new Map<string, { width: number; height: number }>();
    if (typeof document !== 'undefined') {
      const nodeEls = document.querySelectorAll<HTMLElement>('.react-flow__node[data-id]');
      nodeEls.forEach((nodeEl) => {
        const nodeId = nodeEl.getAttribute('data-id');
        if (!nodeId) return;
        const wrapEl = nodeEl.querySelector<HTMLElement>('.nc-artboard-wrap') || nodeEl;
        const width = wrapEl.offsetWidth || nodeEl.offsetWidth;
        const height = wrapEl.offsetHeight || nodeEl.offsetHeight;
        if (width > 0 && height > 0) {
          measuredSizes.set(nodeId, { width, height });
        }
      });
    }

    const laidOut = autoLayoutNodesClient(state.nodes, state.edges, measuredSizes);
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
    const defaultGen = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );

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
    set((s) => {
      const nextEdges = s.edges.filter((e) => !ids.has(e.id));
      const nextNodes = syncAutoCharacterPrompts(s.nodes, nextEdges);
      return { nodes: nextNodes, edges: nextEdges };
    });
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
    const defaultGen = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );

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

  renameCurrentBoard: async (name) => {
    const board = get().activeBoard;
    if (!board || !name.trim()) return { ok: false, error: '请输入画板名称' };
    return get().renameEntry(board.path, name.trim());
  },

  deleteCurrentBoard: async (deleteFromDisk = false) => {
    const board = get().activeBoard;
    if (!board) return { ok: false, error: '当前没有打开的画板' };
    return get().deleteEntry(board.path, deleteFromDisk);
  },

  uploadImageFile: async (file, options = {}) => {
    const state = get();
    if (!state.activeBoard) {
      state.pushToast('error', '请先打开一个画板');
      return;
    }
    try {
      const uploaded = await desktopClient.uploadImage(file, state.activeBoard.path);
      const fileRef = uploaded.file || uploaded.assetId;
      const versionId = `ver-upload-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const uploadedVersion = {
        id: versionId,
        assetId: uploaded.assetId || fileRef,
        file: fileRef,
        url: uploaded.url,
        createdAt: new Date().toISOString(),
        provider: 'upload' as const,
        model: uploaded.filename,
        promptSnapshot: '',
        summary: `本地上传 · ${uploaded.filename}`,
      };
      // If user previously dismissed this exact relative file, allow re-uploading it visibly
      const nextDismissed = get().dismissedFiles.filter((f) => f !== fileRef);
      if (nextDismissed.length !== get().dismissedFiles.length) {
        set({ dismissedFiles: nextDismissed });
      }
      const defaultGen = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );

      if (options.connectToNodeId) {
        const latest = get();
        const targetNode = latest.nodes.find((n) => n.id === options.connectToNodeId);
        const targetHandle = options.targetHandle || 'any-in';
        const connectingToSlot = isSlotHandle(targetHandle);
        const pos = findFreeSlot(
          latest.nodes,
          (targetNode?.position.x ?? 500) - 440,
          (targetNode?.position.y ?? 180) + (connectingToSlot ? 240 : 0)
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
            versions: [{ ...uploadedVersion, versionNumber: 1 }],
            nextVersionNumber: 2,
            activeVersionId: versionId,
          },
        } as CanvasNode;
        const newEdge: CanvasEdge = {
          id: `edge-${newId}-${options.connectToNodeId}-${Date.now().toString(36)}`,
          source: newId,
          sourceHandle: 'image-out',
          target: options.connectToNodeId,
          targetHandle,
          type: 'typed',
        };
        const baseEdges = connectingToSlot
          ? latest.edges.filter(
              (e) => !(e.target === options.connectToNodeId && e.targetHandle === targetHandle)
            )
          : latest.edges;
        latest.pushHistory();
        const combinedNodes = [...latest.nodes, newNode];
        const combinedEdges = [...baseEdges, newEdge];
        set({
          nodes: syncAutoCharacterPrompts(combinedNodes, combinedEdges),
          edges: combinedEdges,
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
                  assetId: uploaded.assetId || fileRef,
                  file: fileRef,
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
          const { versions: nextVersions, appended, nextVersionNumber } = appendVersionWithNumber(
            prevVersions,
            uploadedVersion,
            target.data.nextVersionNumber
          );
          state.updateNodeData(options.nodeId, {
            versions: nextVersions,
            nextVersionNumber,
            activeVersionId: appended.id,
          });
        } else {
          state.updateNodeData(options.nodeId, {
            assetId: uploaded.assetId,
            url: uploaded.url,
            filename: uploaded.filename,
          });
        }
        // Auto-trigger any idle downstream `image-to-prompt` Skill node wired to this image node
        if (options.mode !== 'inlineRef') {
          const latest = get();
          const downstreamSkills = latest.edges
            .filter(
              (e) =>
                e.source === options.nodeId &&
                !String(e.sourceHandle || '').startsWith('prompt')
            )
            .map((e) => latest.nodes.find((n) => n.id === e.target))
            .filter(
              (n): n is Extract<CanvasNode, { type: 'skill' }> =>
                n?.type === 'skill' &&
                isImageToPromptSkillNode(n) &&
                (!n.data.reversePrompt?.status || n.data.reversePrompt.status === 'idle')
            );
          for (const sk of downstreamSkills) {
            void get().runReversePromptSkill(sk.id, {
              sourceNodeId: options.nodeId,
              createNewOutput: true,
            });
          }
        }
      } else {
        const pos = options.position || { x: 140, y: 180 };
        state.addNode(
          'generate',
          pos,
          {
            title: uploaded.filename.replace(/\.[^.]+$/, '') || '图片',
            role: 'reference',
            provider: defaultGen.provider,
            model: defaultGen.model,
            aspectRatio: 'auto',
            count: 1,
            extraPrompt: '',
            inlineRefs: [],
            versions: [{ ...uploadedVersion, versionNumber: 1 }],
            nextVersionNumber: 2,
            activeVersionId: versionId,
          },
          { select: options.select }
        );
      }
      state.pushToast('success', `已导入「${uploaded.filename}」`);
    } catch (err) {
      state.pushToast('error', `上传图片失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  runNodes: async (nodeIds) => {
    const state = get();
    if (!state.activeBoard) return;

    const targetIds =
      Array.isArray(nodeIds) && nodeIds.length > 0
        ? nodeIds
        : state.nodes.filter((n) => n.type === 'generate').map((n) => n.id);
    const nodeMap = new Map(state.nodes.map((n) => [n.id, n]));
    const allLocalScriptSkill =
      targetIds.length > 0 &&
      targetIds.every((tid) =>
        state.edges.some((e) => {
          if (e.target !== tid) return false;
          const src = nodeMap.get(e.source);
          return src?.type === 'skill' && src.data.mode === 'local-script';
        })
      );

    const readyImageGen = state.providers.some(
      (p) => p.connected && p.installed && p.capabilities.imageGen
    );
    if (!allLocalScriptSkill && !readyImageGen) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先在设置中一键接入一个本地 CLI');
      return;
    }

    try {
      await flushSaveNow(get());
      const res = await desktopClient.request<{ jobs: GenerationJob[] }>('POST', '/api/run', {
        path: state.activeBoard.path,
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

  runAnnotatedEdit: async (params) => {
    const state = get();
    if (!state.activeBoard) {
      state.pushToast('error', '当前没有打开的画板');
      return null;
    }
    const readyImageGen = state.providers.some(
      (p) => p.connected && p.installed && p.capabilities.imageGen
    );
    if (!readyImageGen) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先在设置中一键接入一个本地 CLI');
      return null;
    }
    try {
      await flushSaveNow(get());
      const res = await desktopClient.request<{ job: GenerationJob }>(
        'POST',
        '/api/board/annotated-edit',
        {
          path: state.activeBoard.path,
          ...params,
        }
      );
      if (res.job) {
        set((s) => ({ jobs: { ...s.jobs, [res.job.id]: res.job } }));
        return res.job;
      }
      return null;
    } catch (err) {
      state.pushToast('error', err instanceof Error ? err.message : String(err));
      return null;
    }
  },

  cancelJob: async (jobId) => {
    try {
      const res = await desktopClient.request<{ job: GenerationJob }>('POST', '/api/cancel', {
        path: get().activeBoard?.path,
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
    if (!state.activeBoard || !node || node.type !== 'generate') return;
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
        path: state.activeBoard.path,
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

  spawnImagePresetNode: (sourceNodeId, kind) => {
    const state = get();
    const source = state.nodes.find((n) => n.id === sourceNodeId);
    const preset = getImagePreset(kind);
    if (!source || !preset) return;

    const defaultGen = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );
    const pos = findFreeSlot(state.nodes, source.position.x + ANALYSIS_COLUMN_GAP, source.position.y);
    const newId = `generate-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

    const isCharacterReplace = kind === 'replace-character';
    let sourceAssetId: string | null = null;
    let sourceUrl: string | null = null;
    if (source.type === 'generate') {
      const versions = source.data.versions || [];
      const active =
        versions.find((v) => v.id === source.data.activeVersionId) || versions[versions.length - 1];
      sourceAssetId = active?.file || active?.assetId || null;
      sourceUrl = active?.url || null;
    } else if (source.type === 'image') {
      sourceAssetId = source.data.assetId || null;
      sourceUrl = source.data.url || null;
    }

    const genNode = {
      id: newId,
      type: 'generate',
      position: pos,
      selected: true,
      data: makeDefaultNodeData('generate', state.providers, state.config, {
        title: preset.nodeTitle,
        provider: defaultGen.provider,
        model: defaultGen.model,
        extraPrompt: isCharacterReplace
          ? '正在识别原图中的人物位置与数量…'
          : preset.prompt,
        ...(isCharacterReplace
          ? {
              inputSlot: null,
              inputSlots: [],
              promptAutoManaged: true,
              subjectDetection: {
                status: 'detecting',
                sourceAssetId,
                sourceUrl,
                subjects: [],
              },
            }
          : preset.slot
            ? { inputSlot: { ...preset.slot } }
            : {}),
      }),
    } as CanvasNode;

    const edge: CanvasEdge = {
      id: `edge-${sourceNodeId}-${kind}-${newId}`,
      source: sourceNodeId,
      sourceHandle: 'image-out',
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

    if (isCharacterReplace) {
      state.pushToast('info', '正在分析原图中的人物数量与位置…');
      void get().detectNodeSubjects(newId, sourceNodeId, sourceAssetId);
    } else {
      state.pushToast(
        'info',
        preset.slot
          ? `已创建「${preset.label}」节点，连入「${preset.slot.label}」后即可生成`
          : `已创建「${preset.label}」节点并关联原图`
      );
    }
  },

  detectNodeSubjects: async (targetNodeId, sourceNodeId, assetId, force = false) => {
    const curState = get();
    const target = curState.nodes.find((n) => n.id === targetNodeId);
    if (!target || target.type !== 'generate') return;

    const resolvedSourceEdge = curState.edges.find(
      (e) => e.target === targetNodeId && !isSlotHandle(e.targetHandle)
    );
    const effectiveSourceNodeId = sourceNodeId || resolvedSourceEdge?.source || undefined;
    const effectiveAssetId =
      assetId || target.data.subjectDetection?.sourceAssetId || undefined;
    const fallbackPreset = getImagePreset('replace-character');

    curState.updateNodeData(targetNodeId, {
      subjectDetection: {
        ...(target.data.subjectDetection || { subjects: [] }),
        status: 'detecting',
        error: null,
      },
    });

    try {
      const res = await desktopClient.request<{
        ok: boolean;
        cached?: boolean;
        elapsedMs?: number;
        sourceAssetId: string;
        sourceUrl: string;
        subjects: DetectedPersonSubject[];
        engine?: string;
        model?: string;
      }>('POST', '/api/board/detect-subjects', {
        path: get().activeBoard?.path,
        sourceNodeId: effectiveSourceNodeId,
        assetId: effectiveAssetId,
        force,
      });

      const subjects = Array.isArray(res.subjects) ? res.subjects : [];
      const latest = get();
      const latestNode = latest.nodes.find((n) => n.id === targetNodeId);
      if (!latestNode || latestNode.type !== 'generate') return;

      if (subjects.length > 0) {
        const inputSlots: GenerateInputSlot[] = subjects.map((s) => ({
          kind: 'replace-character',
          handleId: s.handleId,
          label: s.label,
          hint: `连入或上传替换「${s.label}」`,
          subjectId: s.id,
          subjectIndex: s.index,
          region: s.region,
        }));
        const nextNodesRaw = latest.nodes.map((n) =>
          n.id === targetNodeId && n.type === 'generate'
            ? {
                ...n,
                data: {
                  ...n.data,
                  inputSlot: null,
                  inputSlots,
                  promptAutoManaged: true,
                  subjectDetection: {
                    status: 'done' as const,
                    sourceAssetId: res.sourceAssetId,
                    sourceUrl: res.sourceUrl,
                    subjects,
                    engine: res.engine,
                    model: res.model,
                    error: null,
                    updatedAt: new Date().toISOString(),
                  },
                },
              }
            : n
        );
        const syncedNodes = syncAutoCharacterPrompts(nextNodesRaw, latest.edges);
        set({ nodes: syncedNodes });
        scheduleSave(get, set);
        latest.pushToast(
          'success',
          `识别到 ${subjects.length} 位人物，连入对应人物插槽即可高亮定向替换`
        );
      } else {
        latest.updateNodeData(targetNodeId, {
          inputSlot: fallbackPreset?.slot ? { ...fallbackPreset.slot } : null,
          inputSlots: null,
          extraPrompt: fallbackPreset?.prompt || '',
          subjectDetection: {
            status: 'done',
            sourceAssetId: res.sourceAssetId,
            sourceUrl: res.sourceUrl,
            subjects: [],
            engine: res.engine,
            model: res.model,
            error: null,
            updatedAt: new Date().toISOString(),
          },
        });
        latest.pushToast('info', '未识别到明确人物，已保留默认单人替换插槽');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const latest = get();
      const latestNode = latest.nodes.find((n) => n.id === targetNodeId);
      if (!latestNode || latestNode.type !== 'generate') return;
      latest.updateNodeData(targetNodeId, {
        inputSlot:
          latestNode.data.inputSlots && latestNode.data.inputSlots.length > 0
            ? null
            : fallbackPreset?.slot
              ? { ...fallbackPreset.slot }
              : null,
        extraPrompt:
          latestNode.data.extraPrompt === '正在识别原图中的人物位置与数量…'
            ? fallbackPreset?.prompt || ''
            : latestNode.data.extraPrompt,
        subjectDetection: {
          ...(latestNode.data.subjectDetection || { subjects: [] }),
          status: 'error',
          error: msg,
        },
      });
      latest.pushToast('error', `人物识别失败：${msg}（已回退默认替换插槽）`);
    }
  },

  referenceAnalysisDimension: (imageNodeId, key) => {
    const state = get();
    const source = state.nodes.find((n) => n.id === imageNodeId);
    if (!source || source.type !== 'generate') return;
    const dim = source.data.analysis?.dimensions?.find((d) => d.key === key);
    const label = key === 'all' ? '全部维度' : dim?.label;
    if (!label) return;
    const defaultGen = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );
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
    const nextProvider = (provider || get().chatProvider) as ProviderId | '';
    set((s) => ({
      chatModel,
      ...(nextProvider ? { chatProvider: nextProvider } : {}),
      ...(s.config
        ? {
            config: {
              ...s.config,
              chatProvider: (nextProvider || null) as ProviderId | null,
              chatModel,
            },
          }
        : {}),
    }));
    if (get().serviceState === 'running') {
      void desktopClient
        .request<{ config?: AppConfig; providers?: ProviderInfo[] }>('POST', '/api/config/update', {
          chatProvider: nextProvider || null,
          chatModel,
        })
        .then((res) => {
          if (res?.config) {
            set({
              config: res.config,
              ...(res.providers ? { providers: res.providers } : {}),
            });
          }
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
    if (!state.activeBoard || !text.trim()) return;
    const chatTarget = resolveDefaultProvider(state.providers, 'chat', state.chatProvider);
    if (!chatTarget.provider) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先在设置中一键接入一个本地 Agent CLI');
      return;
    }
    try {
      await flushSaveNow(get());
      const res = await desktopClient.request<{ session: ChatSession }>('POST', '/api/chat/send', {
        path: state.activeBoard.path,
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
    const board = get().activeBoard;
    if (!board) return;
    try {
      const res = await desktopClient.request<{ session: ChatSession }>('POST', '/api/chat/stop', {
        path: board.path,
      });
      if (res.session) set({ chatSession: res.session });
    } catch (err) {
      get().pushToast('error', `停止失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  resetChatSession: async () => {
    const board = get().activeBoard;
    if (!board) return;
    try {
      const res = await desktopClient.request<{ session: ChatSession }>('POST', '/api/chat/reset', {
        path: board.path,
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
  toggleSettings: () =>
    set((s) => {
      if (s.settingsOpen) return { settingsOpen: false };
      return { settingsOpen: true, settingsTab: 'models' };
    }),
  setSettingsOpen: (settingsOpen) => set({ settingsOpen }),
  setSettingsTab: (tab) => {
    const normalized =
      tab === 'cli' ? 'models' : tab === 'workspace' ? 'general' : tab;
    set({ settingsTab: normalized });
  },
  openSettingsTab: (tab) =>
    set(() => {
      const normalized =
        tab === 'cli' ? 'models' : tab === 'workspace' ? 'general' : tab || 'models';
      return {
        settingsOpen: true,
        settingsTab: normalized,
      };
    }),

  setRoleModel: async (role, provider, model) => {
    const patch: Partial<AppConfig> =
      role === 'chat'
        ? { chatProvider: provider, chatModel: model }
        : role === 'analysis'
          ? { analysisProvider: provider, analysisModel: model }
          : { defaultProvider: provider, defaultModel: model };
    set((s) => ({
      ...(s.config ? { config: { ...s.config, ...patch } } : {}),
      ...(role === 'chat'
        ? {
            chatProvider: (provider || '') as ProviderId | '',
            chatModel: model || '',
          }
        : {}),
    }));
    if (get().serviceState !== 'running') return;
    try {
      const res = await desktopClient.request<{ config: AppConfig; providers: ProviderInfo[] }>(
        'POST',
        '/api/config/update',
        patch
      );
      set(() => ({
        config: res.config,
        providers: res.providers,
        ...(role === 'chat'
          ? (() => {
              const resolved = resolveDefaultProvider(
                res.providers,
                'chat',
                res.config?.chatProvider,
                res.config?.chatModel
              );
              return { chatProvider: resolved.provider, chatModel: resolved.model };
            })()
          : {}),
      }));
    } catch (err) {
      get().pushToast('error', `保存模型配置失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  applyDefaultImageModelToBoard: () => {
    const state = get();
    const genNodes = state.nodes.filter((n) => n.type === 'generate');
    if (genNodes.length === 0) {
      state.pushToast('info', '当前画板还没有生图节点');
      return;
    }
    const picked = resolveDefaultProvider(
      state.providers,
      'imageGen',
      state.config?.defaultProvider,
      state.config?.defaultModel
    );
    if (!picked.provider) {
      state.pushToast('info', '请先接入支持生图的本地 CLI');
      return;
    }
    state.pushHistory();
    set({
      nodes: state.nodes.map((n) =>
        n.type === 'generate'
          ? ({
              ...n,
              data: {
                ...n.data,
                provider: picked.provider,
                model: picked.model,
              },
            } as CanvasNode)
          : n
      ),
    });
    scheduleSave(get, set);
    state.pushToast('success', `已将当前画板 ${genNodes.length} 个图片节点切换为默认生图模型`);
  },

  refreshProviders: async () => {
    set({ refreshingProviders: true });
    try {
      const res = await desktopClient.request<{ providers: ProviderInfo[]; config: AppConfig }>(
        'POST',
        '/api/providers/refresh',
        {}
      );
      const installed = res.providers.filter((p) => p.installed).length;
      const chatDef = resolveDefaultProvider(
        res.providers,
        'chat',
        res.config?.chatProvider || get().chatProvider,
        res.config?.chatModel || get().chatModel
      );
      set({
        providers: res.providers,
        config: res.config,
        refreshingProviders: false,
        chatProvider: chatDef.provider,
        chatModel: chatDef.model,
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
      const chatDef = resolveDefaultProvider(
        res.providers,
        'chat',
        res.config?.chatProvider || get().chatProvider,
        res.config?.chatModel || get().chatModel
      );
      const backfilled = backfillEmptyGenerateNodes(get().nodes, res.providers, res.config);
      set((s) => ({
        providers: res.providers,
        config: res.config,
        testingProviderId: null,
        lastTestResult: { ...s.lastTestResult, [providerId]: res.test },
        chatProvider: chatDef.provider,
        chatModel: chatDef.model,
        ...(backfilled.changed ? { nodes: backfilled.nodes } : {}),
      }));
      if (backfilled.changed && get().activeBoard) {
        scheduleSave(get, set);
      }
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
      const chatDef = resolveDefaultProvider(
        res.providers,
        'chat',
        res.config?.chatProvider || get().chatProvider,
        res.config?.chatModel || get().chatModel
      );
      set({
        providers: res.providers,
        config: res.config,
        chatProvider: chatDef.provider,
        chatModel: chatDef.model,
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
      const chatDef = resolveDefaultProvider(
        res.providers,
        'chat',
        res.config?.chatProvider || get().chatProvider,
        res.config?.chatModel || get().chatModel
      );
      const backfilled = backfillEmptyGenerateNodes(get().nodes, res.providers, res.config);
      set({
        providers: res.providers,
        config: res.config,
        chatProvider: chatDef.provider,
        chatModel: chatDef.model,
        ...(backfilled.changed ? { nodes: backfilled.nodes } : {}),
      });
      if (backfilled.changed && get().activeBoard) {
        scheduleSave(get, set);
      }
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

  handleSseProviderSetup: (payload) => {
    const setup = payload?.setup;
    if (!setup?.providerId) return;
    const prevState = get().providerSetupStates[setup.providerId];
    const nextStates: Partial<Record<ProviderId, ProviderSetupState>> = {
      ...get().providerSetupStates,
      [setup.providerId]: setup,
    };
    const nextProviders = Array.isArray(payload.providers) ? payload.providers : get().providers;
    const nextConfig = payload.config ?? get().config;
    const chatDef = resolveDefaultProvider(
      nextProviders,
      'chat',
      nextConfig?.chatProvider || get().chatProvider,
      nextConfig?.chatModel || get().chatModel
    );
    const becameConnected =
      setup.phase === 'connected' && prevState?.phase !== 'connected';
    const backfilled = becameConnected
      ? backfillEmptyGenerateNodes(get().nodes, nextProviders, nextConfig)
      : { nodes: get().nodes, changed: false };

    set({
      providerSetupStates: nextStates,
      ...(payload.providers ? { providers: nextProviders } : {}),
      ...(payload.config ? { config: nextConfig } : {}),
      ...(payload.providers || payload.config
        ? { chatProvider: chatDef.provider, chatModel: chatDef.model }
        : {}),
      ...(backfilled.changed ? { nodes: backfilled.nodes } : {}),
    });

    if (backfilled.changed && get().activeBoard) {
      scheduleSave(get, set);
    }
    if (becameConnected) {
      const pName =
        nextProviders.find((p) => p.id === setup.providerId)?.name || setup.providerId;
      get().pushToast('success', `已成功接入 ${pName}`);
    }
    if (!hasAnyActiveSetup(nextStates)) {
      stopSetupPolling();
    }
  },

  fetchProviderSetupStatus: async () => {
    if (!get().httpOrigin || !get().token) return;
    try {
      const res = await desktopClient.request<{
        states: Partial<Record<ProviderId, ProviderSetupState>>;
        providers?: ProviderInfo[];
        config?: AppConfig;
      }>('GET', '/api/providers/setup/status');
      const prevStates = get().providerSetupStates;
      const incoming = res.states || {};
      const nextProviders = Array.isArray(res.providers) ? res.providers : get().providers;
      const nextConfig = res.config ?? get().config;
      const newlyConnectedIds = Object.keys(incoming).filter((id) => {
        const pid = id as ProviderId;
        return incoming[pid]?.phase === 'connected' && prevStates[pid]?.phase !== 'connected';
      }) as ProviderId[];

      const chatDef = resolveDefaultProvider(
        nextProviders,
        'chat',
        nextConfig?.chatProvider || get().chatProvider,
        nextConfig?.chatModel || get().chatModel
      );
      const backfilled =
        newlyConnectedIds.length > 0
          ? backfillEmptyGenerateNodes(get().nodes, nextProviders, nextConfig)
          : { nodes: get().nodes, changed: false };

      set({
        providerSetupStates: incoming,
        ...(res.providers ? { providers: nextProviders } : {}),
        ...(res.config ? { config: nextConfig } : {}),
        ...(res.providers || res.config
          ? { chatProvider: chatDef.provider, chatModel: chatDef.model }
          : {}),
        ...(backfilled.changed ? { nodes: backfilled.nodes } : {}),
      });
      if (backfilled.changed && get().activeBoard) {
        scheduleSave(get, set);
      }
      for (const pid of newlyConnectedIds) {
        const pName = nextProviders.find((p) => p.id === pid)?.name || pid;
        get().pushToast('success', `已成功接入 ${pName}`);
      }
      if (hasAnyActiveSetup(incoming)) {
        if (!setupPollTimer) {
          setupPollTimer = setInterval(() => {
            void get().fetchProviderSetupStatus();
          }, 1000);
        }
      } else {
        stopSetupPolling();
      }
    } catch {
      // ignore transient poll errors
    }
  },

  startProviderSetup: async (providerId, customPath) => {
    try {
      const res = await desktopClient.request<{
        setup: ProviderSetupState;
        states: Partial<Record<ProviderId, ProviderSetupState>>;
      }>('POST', '/api/providers/setup/start', {
        providerId,
        ...(customPath !== undefined ? { customPath } : {}),
      });
      const nextStates = res.states || {
        ...get().providerSetupStates,
        [providerId]: res.setup,
      };
      set({ providerSetupStates: nextStates });
      if (hasAnyActiveSetup(nextStates) && !setupPollTimer) {
        setupPollTimer = setInterval(() => {
          void get().fetchProviderSetupStatus();
        }, 1000);
      }
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  cancelProviderSetup: async (providerId) => {
    try {
      const res = await desktopClient.request<{
        setup: ProviderSetupState | null;
        states: Partial<Record<ProviderId, ProviderSetupState>>;
      }>('POST', '/api/providers/setup/cancel', { providerId });
      const nextStates = res.states || { ...get().providerSetupStates };
      if (!res.setup) {
        delete nextStates[providerId];
      }
      set({ providerSetupStates: nextStates });
      if (!hasAnyActiveSetup(nextStates)) {
        stopSetupPolling();
      }
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  verifyProviderSetup: async (providerId, customPath) => {
    try {
      const res = await desktopClient.request<{
        setup: ProviderSetupState;
        states: Partial<Record<ProviderId, ProviderSetupState>>;
        providers?: ProviderInfo[];
        config?: AppConfig;
      }>('POST', '/api/providers/setup/verify', {
        providerId,
        ...(customPath !== undefined ? { customPath } : {}),
      });
      get().handleSseProviderSetup({
        setup: res.setup,
        providers: res.providers,
        config: res.config,
      });
      if (res.setup.phase === 'awaiting_login') {
        get().pushToast('info', res.setup.detail || '尚未检测到登录完成，请先在终端或浏览器完成登录');
      }
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  openProviderTerminalLogin: async (providerId, customPath) => {
    try {
      await desktopClient.request<{ ok: boolean }>('POST', '/api/providers/setup/open-terminal', {
        providerId,
        ...(customPath !== undefined ? { customPath } : {}),
      });
      get().pushToast('info', '已拉起终端窗口，请在终端中完成账号登录');
    } catch (err) {
      get().pushToast('error', err instanceof Error ? err.message : String(err));
    }
  },

  openLightbox: (lightbox) => set({ lightbox }),
  closeLightbox: () => set({ lightbox: null }),

  fetchSkillsCatalog: async (forceRemote = false) => {
    if (!get().httpOrigin || !get().token) return;
    set({ skillsLoading: true });
    try {
      interface SkillsApiResponse {
        ok?: boolean;
        error?: string | null;
        source?: 'builtin' | 'cache' | 'remote';
        registryVersion?: string | null;
        syncedAt?: string | null;
        registryUrl?: string | null;
        addedIds?: string[];
        updatedIds?: string[];
        skills: SkillCatalogItem[];
      }
      const res: SkillsApiResponse = forceRemote
        ? await desktopClient.request<SkillsApiResponse>('POST', '/api/skills/refresh', {})
        : await desktopClient.request<SkillsApiResponse>('GET', '/api/skills');
      const skills = Array.isArray(res.skills) ? res.skills : [];
      set({
        skillsCatalog: skills,
        skillsLoading: false,
        skillsRegistryMeta: {
          source: res.source || 'builtin',
          registryVersion: res.registryVersion || null,
          syncedAt: res.syncedAt || null,
          registryUrl: res.registryUrl || null,
        },
      });
      if (forceRemote) {
        if (res.ok) {
          const added = res.addedIds?.length || 0;
          const updated = res.updatedIds?.length || 0;
          const verTag = res.registryVersion ? ` (${res.registryVersion})` : '';
          if (added > 0 || updated > 0) {
            get().pushToast(
              'success',
              `已从云端热更新 Skill 清单${verTag}：新增 ${added} 项、更新 ${updated} 项，无需升级客户端`
            );
          } else {
            get().pushToast(
              'success',
              `云端 Skill 清单已是最新${verTag}（共 ${skills.length} 项）`
            );
          }
        } else {
          get().pushToast(
            'error',
            `云端 Skill 刷新失败（${res.error || '网络不可达'}），已继续使用本地缓存`
          );
        }
      }
    } catch (err) {
      set({ skillsLoading: false });
      if (forceRemote) {
        get().pushToast(
          'error',
          `云端 Skill 刷新失败（${err instanceof Error ? err.message : String(err)}）`
        );
      }
    }
  },

  openSkillStore: (spawnPos = null) => {
    set({ skillStoreOpen: true, skillStoreSpawnPos: spawnPos });
    void get().fetchSkillsCatalog(false);
  },

  closeSkillStore: () => set({ skillStoreOpen: false, skillStoreSpawnPos: null }),

  fetchLocalRuntimes: async () => {
    try {
      const res = await desktopClient.request<{ runtimes: LocalRuntimeStatus[] }>('GET', '/api/runtimes');
      if (Array.isArray(res?.runtimes)) {
        set({ localRuntimes: res.runtimes });
      }
    } catch {
      // ignore transient poll error
    }
  },

  prepareLocalRuntime: async (runtimeId = 'realesrgan') => {
    try {
      const res = await desktopClient.request<{
        ok: boolean;
        started: boolean;
        runtimes: LocalRuntimeStatus[];
      }>('POST', '/api/runtimes/prepare', { runtimeId });
      if (Array.isArray(res?.runtimes)) {
        set({ localRuntimes: res.runtimes });
      }
    } catch (err) {
      get().pushToast(
        'error',
        `启动本地引擎下载失败：${err instanceof Error ? err.message : String(err)}`
      );
    }
  },

  cancelLocalRuntime: async (runtimeId = 'realesrgan') => {
    try {
      const res = await desktopClient.request<{
        ok: boolean;
        runtimes: LocalRuntimeStatus[];
      }>('POST', '/api/runtimes/cancel', { runtimeId });
      if (Array.isArray(res?.runtimes)) {
        set({ localRuntimes: res.runtimes });
      }
      get().pushToast('info', '已取消本地超分引擎下载');
    } catch {
      // ignore
    }
  },

  handleSseRuntimesUpdated: (runtimes) => {
    const prev = get().localRuntimes;
    set({ localRuntimes: runtimes });
    for (const nextRt of runtimes) {
      const prevRt = prev.find((r) => r.id === nextRt.id);
      const wasBusy =
        prevRt &&
        (prevRt.status === 'downloading' ||
          prevRt.status === 'verifying' ||
          prevRt.status === 'extracting');
      if (wasBusy && nextRt.status === 'ready') {
        get().pushToast('success', `${nextRt.name}下载完成，现在可以使用「高清修复」`);
      }
    }
  },

  runReversePromptSkill: async (skillNodeId, options = {}) => {
    const state = get();
    if (!state.activeBoard) return;
    const skillNode = state.nodes.find((n) => n.id === skillNodeId);
    if (!skillNode || skillNode.type !== 'skill' || !isImageToPromptSkillNode(skillNode)) return;

    if (!state.providers.some((p) => p.connected && p.installed && p.capabilities.analysis)) {
      set({ settingsOpen: true });
      state.pushToast('info', '请先接入至少一个本地 CLI 以启用提示词反推');
      scheduleSave(get, set);
      return;
    }

    let sourceNode: CanvasNode | undefined;
    if (options.sourceNodeId) {
      sourceNode = state.nodes.find((n) => n.id === options.sourceNodeId);
    }
    if (!sourceNode || (sourceNode.type !== 'generate' && sourceNode.type !== 'image')) {
      const incoming = state.edges.filter((e) => {
        if (e.target !== skillNodeId) return false;
        const src = state.nodes.find((n) => n.id === e.source);
        return (
          src &&
          (src.type === 'generate' || src.type === 'image') &&
          !String(e.sourceHandle || '').startsWith('prompt')
        );
      });
      const lastEdge = incoming[incoming.length - 1];
      sourceNode = lastEdge ? state.nodes.find((n) => n.id === lastEdge.source) : undefined;
    }
    if (!sourceNode) {
      state.pushToast('info', '请先将一张图片连入「反推提示词」左侧端口');
      return;
    }

    let assetId: string | null = null;
    if (sourceNode.type === 'image') {
      assetId = sourceNode.data.assetId || null;
    } else if (sourceNode.type === 'generate') {
      const versions = sourceNode.data.versions || [];
      const active =
        versions.find((v) => v.id === sourceNode.data.activeVersionId) ||
        versions[versions.length - 1];
      assetId = active?.file || active?.assetId || null;
    }
    if (!assetId) {
      state.pushToast('info', '源节点暂无图片，请先上传或生成图片后再运行反推');
      scheduleSave(get, set);
      return;
    }

    const latest = get();
    const prevState = skillNode.data.reversePrompt || null;
    const existingOutput =
      !options.createNewOutput &&
      prevState?.outputNodeId &&
      prevState.sourceNodeId === sourceNode.id
        ? latest.nodes.find((n) => n.id === prevState.outputNodeId && n.type === 'prompt')
        : undefined;

    let outputNodeId: string;
    let nextNodes = latest.nodes;
    let nextEdges = latest.edges;

    if (existingOutput && existingOutput.type === 'prompt') {
      outputNodeId = existingOutput.id;
      nextNodes = latest.nodes.map((n) => {
        if (n.id === outputNodeId && n.type === 'prompt') {
          return { ...n, data: { ...n.data, generating: true } } as CanvasNode;
        }
        if (n.id === skillNodeId && n.type === 'skill') {
          return {
            ...n,
            data: {
              ...n.data,
              reversePrompt: {
                ...(n.data.reversePrompt || {}),
                status: 'running',
                error: null,
                sourceNodeId: sourceNode.id,
                sourceAssetId: assetId,
                outputNodeId,
              },
            },
          } as CanvasNode;
        }
        return n;
      });
    } else {
      outputNodeId = `prompt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
      const pos = findFreeSlot(
        latest.nodes,
        skillNode.position.x + ANALYSIS_COLUMN_GAP,
        skillNode.position.y,
        260
      );
      const outputNode = {
        id: outputNodeId,
        type: 'prompt',
        position: pos,
        selected: false,
        data: {
          title: `${sourceNode.data.title || '图片'} · 反推提示词`,
          role: 'main',
          text: '',
          generating: true,
        },
      } as CanvasNode;
      const outEdge: CanvasEdge = {
        id: `edge-${skillNodeId}-${outputNodeId}`,
        source: skillNodeId,
        sourceHandle: 'skill-out',
        target: outputNodeId,
        targetHandle: 'prompt-in',
        type: 'typed',
      };
      nextNodes = [
        ...latest.nodes.map((n) =>
          n.id === skillNodeId && n.type === 'skill'
            ? ({
                ...n,
                data: {
                  ...n.data,
                  reversePrompt: {
                    ...(n.data.reversePrompt || {}),
                    status: 'running',
                    error: null,
                    sourceNodeId: sourceNode.id,
                    sourceAssetId: assetId,
                    outputNodeId,
                  },
                },
              } as CanvasNode)
            : n
        ),
        outputNode,
      ];
      nextEdges = [...latest.edges, outEdge];
    }

    latest.pushHistory();
    set({ nodes: nextNodes, edges: nextEdges });

    try {
      await flushSaveNow(get());
      await desktopClient.request('POST', '/api/skill/reverse-prompt', {
        path: state.activeBoard.path,
        skillNodeId,
        sourceNodeId: sourceNode.id,
        outputNodeId,
        params: skillNode.data.params || {},
      });
      get().pushToast('info', '正在反推图片完整提示词，完成后将自动输出到文本节点…');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      set((s) => ({
        nodes: s.nodes.map((n) => {
          if (n.id === skillNodeId && n.type === 'skill') {
            return {
              ...n,
              data: {
                ...n.data,
                reversePrompt: {
                  ...(n.data.reversePrompt || {}),
                  status: 'error',
                  error: msg,
                },
              },
            } as CanvasNode;
          }
          if (n.id === outputNodeId && n.type === 'prompt') {
            return { ...n, data: { ...n.data, generating: false } } as CanvasNode;
          }
          return n;
        }),
      }));
      scheduleSave(get, set);
      get().pushToast('error', `反推提示词失败：${describeJobError(msg).title}`);
    }
  },

  cancelReversePromptSkill: async (skillNodeId) => {
    const state = get();
    if (!state.activeBoard) return;
    const skillNode = state.nodes.find((n) => n.id === skillNodeId);
    const outId = skillNode?.type === 'skill' ? skillNode.data.reversePrompt?.outputNodeId : null;
    set((s) => ({
      nodes: s.nodes.map((n) => {
        if (n.id === skillNodeId && n.type === 'skill') {
          return {
            ...n,
            data: {
              ...n.data,
              reversePrompt: {
                ...(n.data.reversePrompt || {}),
                status: 'idle',
                error: null,
              },
            },
          } as CanvasNode;
        }
        if (outId && n.id === outId && n.type === 'prompt' && n.data.generating) {
          return { ...n, data: { ...n.data, generating: false } } as CanvasNode;
        }
        return n;
      }),
    }));
    try {
      await desktopClient.request('POST', '/api/skill/reverse-prompt/cancel', {
        path: state.activeBoard.path,
        skillNodeId,
      });
      get().pushToast('info', '已取消反推任务');
    } catch (err) {
      get().pushToast('error', `取消失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  },

  addSkillNodeFromCatalog: (skill, pos = null) => {
    const spawnPos = pos || get().skillStoreSpawnPos || getCenterFlowPos();
    const defaultParams: Record<string, string | number | boolean> = {};
    for (const p of skill.paramsSchema || []) {
      defaultParams[p.key] = p.default;
    }
    const created = get().addNode(
      'skill',
      spawnPos,
      {
        title: skill.name,
        skillId: skill.id,
        skillName: skill.name,
        mode: skill.mode,
        category: skill.category,
        description: skill.description,
        params: defaultParams,
        installed: skill.installed,
        skillDir: skill.skillDir || null,
        supportsPersonSlot: Boolean(skill.supportsPersonSlot || skill.id === 'expression-adjust'),
      },
      { select: true }
    );
    set({ skillStoreOpen: false, skillStoreSpawnPos: null });

    if (skill.id === 'hd-upscale') {
      const rt = get().localRuntimes.find((r) => r.id === 'realesrgan');
      if (!rt || rt.status !== 'ready') {
        void get().prepareLocalRuntime('realesrgan');
        get().pushToast(
          'info',
          '已添加「高清修复」，正在右上角后台下载本地超分引擎，请等待下载完成后使用'
        );
        return created;
      }
    }

    get().pushToast(
      'info',
      skill.mode === 'image-to-prompt'
        ? `已添加「${skill.name}」，将图片连入左侧 + 即可自动反推并新建文本节点`
        : skill.supportsPersonSlot || skill.id === 'expression-adjust'
          ? `已添加「${skill.name}」，可连到图片节点或「识别人物」的指定人物插槽`
          : `已添加「${skill.name}」，拖出右侧 + 连到目标图片节点即可运行`
    );
    return created;
  },
}));
