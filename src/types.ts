import type { Edge, Node, Viewport } from '@xyflow/react';

export type PromptRole = 'main' | 'style' | 'composition' | 'detail' | 'negative';
export type ImageRole = 'reference' | 'subject' | 'style' | 'composition' | 'base';
export type ProviderId = 'antigravity-chat' | 'antigravity-cli' | 'codex-cli';
export type AspectRatio = 'auto' | '1:1' | '16:9' | '9:16' | '4:3' | '3:4';
export type ImageCount = 1 | 2 | 3 | 4;

export interface GeneratedVersion {
  id: string;
  assetId: string;
  url: string;
  createdAt: string;
  provider: ProviderId | string;
  model: string;
  promptSnapshot: string;
  summary?: string;
}

export interface PromptNodeData extends Record<string, unknown> {
  title: string;
  role: PromptRole;
  text: string;
}

export interface ImageNodeData extends Record<string, unknown> {
  title: string;
  role: ImageRole;
  assetId: string | null;
  url: string | null;
  filename: string | null;
}

export interface ConcatNodeData extends Record<string, unknown> {
  title: string;
  separator: ', ' | 'newline';
  extraText: string;
  slotOrder?: string[];
}

export interface InlineRefImage {
  assetId: string;
  url: string;
  filename: string;
  role: ImageRole;
}

export interface GenerateNodeData extends Record<string, unknown> {
  title: string;
  role?: ImageRole;
  provider: ProviderId;
  model: string;
  aspectRatio: AspectRatio;
  count?: ImageCount;
  extraPrompt: string;
  inlineRefs?: InlineRefImage[];
  versions: GeneratedVersion[];
  activeVersionId: string | null;
  analysis?: ImageAnalysis;
  /** Latest failed job whose error notice the user closed. */
  dismissedErrorJobId?: string | null;
}

export interface AnalysisDimension {
  key: string;
  label: string;
  prompt: string;
}

/** Transferable reference attributes extracted from this node's image (stored on the image node). */
export interface ImageAnalysis {
  status: 'idle' | 'analyzing' | 'done' | 'error';
  error?: string | null;
  dimensions?: AnalysisDimension[];
  assetId?: string | null;
  analyzedAt?: string;
  expanded?: boolean;
  /** Migrated from the v2.6 standalone analysis node (old, subject-leaking extraction). */
  legacy?: boolean;
}

export type CanvasNode =
  | Node<PromptNodeData, 'prompt'>
  | Node<ImageNodeData, 'image'>
  | Node<ConcatNodeData, 'concat'>
  | Node<GenerateNodeData, 'generate'>;

export type CanvasEdge = Edge;

export interface CanvasSummary {
  id: string;
  name: string;
  createdAt?: string;
  updatedAt?: string;
  nodeCount: number;
}

export interface CanvasDocument {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  viewport: Viewport;
  nodes: CanvasNode[];
  edges: CanvasEdge[];
}

export interface ProviderModelOption {
  id: string;
  label: string;
}

export interface ProviderInfo {
  id: ProviderId;
  name: string;
  description: string;
  available: boolean;
  binaryPath?: string | null;
  version?: string | null;
  sourceHint?: string;
  mode: 'chat' | 'cli';
  models: ProviderModelOption[];
  modelCount?: number;
}

export interface RuntimeInfo {
  dataDir: string;
  mcpServerName: string;
  httpOrigin: string;
}

export interface GenerationJob {
  id: string;
  canvasId: string;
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
  engine: string;
  model: string;
  agyConversationId?: string | null;
  messages: ChatMessage[];
  updatedAt?: string;
}

export interface BootstrapPayload {
  httpOrigin: string;
  token: string;
  canvases: CanvasSummary[];
  activeCanvasId: string;
  canvas: CanvasDocument;
  jobs: GenerationJob[];
  providers: ProviderInfo[];
  chatSession?: ChatSession | null;
  runtimeInfo?: RuntimeInfo;
}

export interface LightboxState {
  nodeId: string;
  title: string;
  versions: GeneratedVersion[];
  activeVersionId: string | null;
  singleUrl?: string | null;
}
