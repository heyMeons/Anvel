import type { Edge, Node, Viewport } from '@xyflow/react';

export type PromptRole = 'main' | 'style' | 'composition' | 'detail' | 'negative';
export type ImageRole = 'reference' | 'subject' | 'style' | 'composition' | 'base';
export type ProviderId =
  | 'antigravity-cli'
  | 'codex-cli'
  | 'doubao-cli'
  | 'claude-cli'
  | 'gemini-cli';
export type AspectRatio = 'auto' | '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
export type ImageResolution = 'auto' | '1K' | '2K' | '4K';
export type ImageCount = 1 | 2 | 3 | 4;
export type DesktopView = 'launcher' | 'projects' | 'canvas';
export type WorkspaceTab = 'canvas' | 'gallery';
export type ModelRole = 'chat' | 'analysis' | 'imageGen';
export type SettingsTab = 'models' | 'general' | 'about' | 'cli' | 'workspace';
export type ImagePresetKind =
  | 'replace-character'
  | 'replace-outfit'
  | 'replace-hairstyle'
  | 'replace-pose'
  | 'replicate-filter'
  | 'upscale-hd'
  | 'character-sheet';

export interface GenerateInputSlot {
  kind: ImagePresetKind;
  handleId: string;
  label: string;
  hint: string;
  subjectId?: string;
  subjectIndex?: number;
  region?: string;
}

export interface NormalizedBBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DetectedPersonSubject {
  id: string;
  index: number;
  handleId: string;
  label: string;
  region: string;
  bbox: NormalizedBBox;
  faceBbox?: NormalizedBBox | null;
}

export interface SubjectDetectionState {
  status: 'idle' | 'detecting' | 'done' | 'error';
  sourceAssetId?: string | null;
  sourceUrl?: string | null;
  subjects: DetectedPersonSubject[];
  engine?: string;
  model?: string;
  error?: string | null;
  updatedAt?: string;
}

export type SkillMode = 'local-script' | 'prompt' | 'analyze-then-generate' | 'image-to-prompt';
export type SkillCategory = 'repair' | 'enhance';

export interface SkillParamSchema {
  key: string;
  label: string;
  type: 'range' | 'select' | 'toggle';
  default: number | string | boolean;
  min?: number;
  max?: number;
  step?: number;
  options?: Array<{ value: string | number; label: string }>;
}

export interface SkillCatalogItem {
  id: string;
  version?: string;
  name: string;
  shortName: string;
  description: string;
  category: SkillCategory;
  mode: SkillMode;
  source: 'builtin' | 'remote';
  syncedFromCloud?: boolean;
  supportsPersonSlot?: boolean;
  installed: boolean;
  installHint?: string | null;
  skillDir?: string | null;
  tags: string[];
  paramsSchema: SkillParamSchema[];
}

export interface SkillRegistryMeta {
  source: 'builtin' | 'cache' | 'remote';
  registryVersion: string | null;
  syncedAt: string | null;
  registryUrl?: string | null;
}

export interface VersionSkillMeta {
  skillId: string;
  skillName: string;
  skillMode: SkillMode;
  sourceVersionId?: string | null;
  sourceAssetId?: string | null;
  sourceFile?: string | null;
  sourceUrl?: string | null;
  generatedPrompt?: string | null;
  analysisEngine?: string | null;
  params?: Record<string, unknown>;
  metrics?: Record<string, unknown> | null;
}

export interface GeneratedVersion {
  id: string;
  versionNumber?: number;
  assetId: string;
  file?: string;
  url: string;
  createdAt: string;
  provider: ProviderId | string;
  model: string;
  promptSnapshot: string;
  summary?: string;
  skillMeta?: VersionSkillMeta | null;
  starred?: boolean;
  starredAt?: string | null;
}

export interface PromptNodeData extends Record<string, unknown> {
  title: string;
  role: PromptRole;
  text: string;
  /** True while an upstream `image-to-prompt` Skill is writing text into this node. */
  generating?: boolean;
}

export interface ImageNodeData extends Record<string, unknown> {
  title: string;
  role: ImageRole;
  assetId: string | null;
  url: string | null;
  filename: string | null;
  starred?: boolean;
  starredAt?: string | null;
}

export interface ConcatNodeData extends Record<string, unknown> {
  title: string;
  separator: ', ' | 'newline';
  extraText: string;
  slotOrder?: string[];
}

export interface InlineRefImage {
  assetId: string;
  file?: string;
  url: string;
  filename: string;
  role: ImageRole;
}

export interface GenerateNodeData extends Record<string, unknown> {
  title: string;
  role?: ImageRole;
  provider: ProviderId | '';
  model: string;
  aspectRatio: AspectRatio;
  resolution?: ImageResolution;
  count?: ImageCount;
  extraPrompt: string;
  inlineRefs?: InlineRefImage[];
  versions: GeneratedVersion[];
  nextVersionNumber?: number;
  activeVersionId: string | null;
  analysis?: ImageAnalysis;
  inputSlot?: GenerateInputSlot | null;
  inputSlots?: GenerateInputSlot[] | null;
  subjectDetection?: SubjectDetectionState | null;
  promptAutoManaged?: boolean;
  cardWidth?: number | null;
  dismissedErrorJobId?: string | null;
}

export interface AnalysisDimension {
  key: string;
  label: string;
  prompt: string;
}

export interface ImageAnalysis {
  status: 'idle' | 'analyzing' | 'done' | 'error';
  error?: string | null;
  dimensions?: AnalysisDimension[];
  assetId?: string | null;
  analyzedAt?: string;
  expanded?: boolean;
  legacy?: boolean;
}

export interface SkillReversePromptState {
  status: 'idle' | 'running' | 'done' | 'error';
  error?: string | null;
  sourceNodeId?: string | null;
  sourceAssetId?: string | null;
  outputNodeId?: string | null;
  text?: string | null;
  engine?: string | null;
  model?: string | null;
  updatedAt?: string | null;
}

export interface SkillNodeData extends Record<string, unknown> {
  title: string;
  skillId: string;
  skillName: string;
  mode: SkillMode;
  category: SkillCategory;
  description?: string;
  params: Record<string, string | number | boolean>;
  installed?: boolean;
  skillDir?: string | null;
  supportsPersonSlot?: boolean;
  reversePrompt?: SkillReversePromptState | null;
}

export type CanvasNode =
  | Node<PromptNodeData, 'prompt'>
  | Node<ImageNodeData, 'image'>
  | Node<ConcatNodeData, 'concat'>
  | Node<GenerateNodeData, 'generate'>
  | Node<SkillNodeData, 'skill'>;

export type CanvasEdge = Edge;

export interface FsBreadcrumb {
  name: string;
  path: string;
}

export interface FolderPreviewItem {
  kind: 'board' | 'image';
  path: string;
  name: string;
  coverUrl: string | null;
  isPinnedCover?: boolean;
}

export interface FolderSummary {
  kind: 'folder';
  path: string;
  name: string;
  dirPath: string;
  isRoot?: boolean;
  pinned?: boolean;
  pinnedAt?: string | null;
  folderCount: number;
  boardCount: number;
  looseImageCount: number;
  coverUrl?: string | null;
  coverBoardPath?: string | null;
  coverBoardPaths?: string[];
  coverPreviews?: FolderPreviewItem[];
  previewUrls: string[];
  updatedAt: string;
}

export interface BoardSummary {
  kind: 'board';
  path: string;
  name: string;
  dirPath: string;
  isRoot?: boolean;
  pinned?: boolean;
  pinnedAt?: string | null;
  nodeCount: number;
  imageCount: number;
  promptCount: number;
  coverFile?: string | null;
  coverUrl: string | null;
  updatedAt: string;
}

export interface WorkspaceTreeNode {
  kind: 'folder' | 'board';
  path: string;
  name: string;
  dirPath: string;
  isRoot: boolean;
  pinned: boolean;
  pinnedAt: string | null;
  updatedAt: string;
  // folder fields
  folderCount?: number;
  boardCount?: number;
  looseImageCount?: number;
  coverUrl?: string | null;
  coverBoardPath?: string | null;
  coverBoardPaths?: string[];
  coverPreviews?: FolderPreviewItem[];
  previewUrls?: string[];
  children?: WorkspaceTreeNode[];
  // board fields
  nodeCount?: number;
  imageCount?: number;
  promptCount?: number;
  coverFile?: string | null;
}

export type BoardActivityStatus = 'working' | 'error' | 'idle';

export interface BoardActivitySummary {
  boardPath: string;
  boardName: string;
  runningJobs: number;
  runningAnalyses: number;
  chatStreaming: boolean;
  totalActive: number;
  status: BoardActivityStatus;
  lastCompletedAt?: string | null;
  lastFailedAt?: string | null;
  lastError?: string | null;
  lastSummary?: string | null;
}

export interface FsTreePayload {
  workspaceDir: string;
  tree: WorkspaceTreeNode[];
  activities: Record<string, BoardActivitySummary>;
  activeBoardPath?: string | null;
  config?: AppConfig;
  providers?: ProviderInfo[];
  runtimeInfo?: RuntimeInfo;
  localRuntimes?: LocalRuntimeStatus[];
}

export interface CanvasDocument {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  viewport: Viewport;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  dismissedFiles?: string[];
  coverFile?: string | null;
}

export interface ProviderModelOption {
  id: string;
  label: string;
  description?: string;
  resolutions?: Array<Exclude<ImageResolution, 'auto'>>;
}

export interface ProviderCapabilities {
  imageGen: boolean;
  analysis: boolean;
  chat: boolean;
  supportedResolutions?: Array<Exclude<ImageResolution, 'auto'>>;
  resolutionNote?: string;
}

export type ProviderSetupPhase =
  | 'idle'
  | 'checking'
  | 'installing'
  | 'awaiting_qr'
  | 'awaiting_login'
  | 'verifying'
  | 'connected'
  | 'error';

export interface ProviderSetupMeta {
  canAutoInstall: boolean;
  loginMode: 'qr' | 'browser' | 'terminal';
  installSummary?: string | null;
  loginSummary?: string | null;
  docsUrl?: string | null;
}

export interface ProviderSetupState {
  providerId: ProviderId;
  phase: ProviderSetupPhase;
  stepLabel: string;
  detail?: string | null;
  logs: string[];
  qrDataUrl?: string | null;
  loginUrl?: string | null;
  manualUrl?: string | null;
  manualCommand?: string | null;
  updatedAt: string;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  shortName: string;
  command: string;
  description: string;
  installed: boolean;
  connected: boolean;
  available: boolean;
  authenticated?: boolean | null;
  authMessage?: string | null;
  setup?: ProviderSetupMeta;
  binaryPath?: string | null;
  customPath?: string | null;
  connectedAt?: string | null;
  version?: string | null;
  sourceHint?: string;
  capabilities: ProviderCapabilities;
  models: ProviderModelOption[];
  modelCount?: number;
}

export interface ProviderTestResult {
  ok: boolean;
  authenticated?: boolean | null;
  providerId: ProviderId;
  binaryPath: string | null;
  version: string | null;
  latencyMs: number;
  message: string;
}

export interface CliIntegrationConfig {
  enabled: boolean;
  customPath: string | null;
  connectedAt: string | null;
}

export interface AppConfig {
  version: number;
  workspaceDir: string;
  theme: 'dark' | 'light';
  defaultProvider: ProviderId | null;
  defaultModel: string | null;
  analysisProvider: ProviderId | null;
  analysisModel: string | null;
  chatProvider: ProviderId | null;
  chatModel: string | null;
  devSourceDir: string | null;
  updateManifestUrl?: string | null;
  cliIntegrations: Record<ProviderId, CliIntegrationConfig>;
}

export interface RuntimeInfo {
  workspaceDir: string;
  projectsRegistryPath?: string;
  httpOrigin: string;
  appVersion?: string;
  boardPath?: string | null;
  boardName?: string | null;
  boardDir?: string | null;
  parentPath?: string | null;
}

export interface DevRuntimeInfo {
  frontendMode: 'vite' | 'local-dist' | 'bundled';
  frontendTarget: string;
  devSourceDir: string | null;
  serverMode: 'local-source' | 'bundled';
  envOverride?: boolean;
  appRoot?: string;
  isPackaged?: boolean;
  serverSource?: 'local-source' | 'bundled';
}

export interface ServiceStatus {
  running: boolean;
  canceled?: boolean;
  httpOrigin: string | null;
  token: string | null;
  port: number | null;
  workspaceDir: string | null;
  serverSource?: 'local-source' | 'bundled';
}

export interface LocalRuntimeStatus {
  id: string;
  name: string;
  skillIds: string[];
  status: 'idle' | 'downloading' | 'verifying' | 'extracting' | 'ready' | 'error';
  progress: number;
  loadedMB: number;
  totalMB: number;
  sizeMB: number;
  message: string;
  error?: string | null;
  version: string;
  supportsFp32?: boolean;
  supportsCpu?: boolean;
  updatedAt?: string;
}

export interface FsListPayload {
  workspaceDir: string;
  currentPath: string;
  breadcrumbs: FsBreadcrumb[];
  folders: FolderSummary[];
  boards: BoardSummary[];
  looseImagesCount: number;
  folderCoverBoardPath?: string | null;
  folderCoverBoardPaths?: string[];
  config: AppConfig;
  providers: ProviderInfo[];
  runtimeInfo: RuntimeInfo;
  localRuntimes?: LocalRuntimeStatus[];
}

export interface GenerationJob {
  id: string;
  canvasId: string;
  boardPath?: string;
  boardName?: string;
  nodeId: string;
  nodeTitle: string;
  provider: ProviderId | string;
  model: string;
  status: 'queued' | 'running' | 'awaiting_agent' | 'succeeded' | 'failed' | 'cancelled';
  progress?: string;
  error?: string;
  resultAssetId?: string;
  resultUrl?: string;
  versionId?: string;
  createdAt: string;
  startedAt?: string;
  updatedAt: string;
  finishedAt?: string;
  resolved?: {
    mergedPrompt: string;
    negativePrompt: string;
    aspectRatio: string;
    resolution?: string;
    referenceImages: Array<{
      nodeId: string;
      title: string;
      role: string;
      assetId: string;
      filePath?: string | null;
      url?: string | null;
    }>;
  };
}

export interface ChatAttachedNode {
  nodeId: string;
  type: CanvasNode['type'] | string;
  title: string;
  url?: string | null;
}

export interface ChatGeneratedImage {
  nodeId: string;
  assetId: string;
  url: string;
  versionId?: string;
  filename?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  status: 'done' | 'streaming' | 'error' | 'cancelled';
  statusNote?: string;
  attachedNodes?: ChatAttachedNode[];
  generatedImages?: ChatGeneratedImage[];
  createdAt: string;
}

export interface ChatSession {
  canvasId: string;
  boardPath?: string;
  boardName?: string;
  engine: ProviderId | null;
  model: string;
  agyConversationId?: string | null;
  cliSessionIds?: Record<string, string>;
  messages: ChatMessage[];
  updatedAt?: string;
}

export interface BoardBootstrapPayload {
  httpOrigin: string;
  token: string;
  board: BoardSummary;
  parentPath: string;
  breadcrumbs: FsBreadcrumb[];
  siblingBoards: BoardSummary[];
  canvas: CanvasDocument;
  jobs: GenerationJob[];
  providers: ProviderInfo[];
  config: AppConfig;
  chatSession?: ChatSession | null;
  runtimeInfo?: RuntimeInfo;
  localRuntimes?: LocalRuntimeStatus[];
  boardActivities?: Record<string, BoardActivitySummary>;
  newlyImportedCount?: number;
}

export interface LightboxState {
  nodeId: string;
  title: string;
  versions: GeneratedVersion[];
  activeVersionId: string | null;
  singleUrl?: string | null;
}

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up-to-date'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'ready-to-restart'
  | 'shell-upgrade-required'
  | 'error';

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  summary: string;
  highlights: string[];
}

export interface UpdateState {
  status: UpdateStatus;
  currentVersion: string;
  bundledVersion: string;
  shellVersion: string;
  isHotUpdated: boolean;
  configured: boolean;
  sourceInput: string;
  manifestUrl: string | null;
  latestVersion: string | null;
  publishedAt: string | null;
  notes: string[];
  releaseHistory?: ReleaseNoteEntry[];
  releasePageUrl: string | null;
  bundleSize: number | null;
  downloadedBytes: number;
  totalBytes: number;
  percent: number;
  error: string | null;
  errorOrigin: 'silent' | 'manual' | 'download' | null;
  lastCheckedAt: string | null;
  stagedVersion: string | null;
  rolledBackFrom: string | null;
}
