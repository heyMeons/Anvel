import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type DragEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { Handle, Position, useStore, type NodeProps } from '@xyflow/react';
import {
  ArrowLeft,
  Bookmark,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  Image as ImageIcon,
  Images,
  Layers,
  Loader2,
  Maximize2,
  MessageSquare,
  Minimize2,
  RectangleHorizontal,
  RotateCw,
  Scan,
  ScanSearch,
  Sparkles,
  Square,
  Star,
  Trash2,
  Type,
  Wand2,
  X,
  Zap,
} from 'lucide-react';
import {
  getAnalysisOutputText,
  isAnalysisHandle,
  isSlotHandle,
  resolveImageInputsPreview,
  resolvePromptPreview,
} from '../../lib/dag';
import { formatExpressionParamsSummary } from '../../lib/image-presets';
import { getVersionNumber } from '../../lib/versions';
import { EMPTY_MEDIA_HEIGHT } from '../../lib/grid';
import { describeJobError } from '../../lib/job-error';
import {
  findModelGroupSelection,
  groupProviderModels,
  pickTierForGroup,
} from '../../lib/model-groups';
import { useClickVsDrag } from '../../lib/pointer-click';
import { useCanvasStore } from '../../store/canvas-store';
import type { AspectRatio, GenerateNodeData, ImageCount, ImageResolution, ProviderId } from '../../types';
import { ImeInput, isImeEvent } from '../ImeInputs';
import { ModelBrandIcon } from '../ModelBrandIcon';
import { PromptMentionInput, type PromptMentionInputHandle } from '../PromptMentionInput';
import { GeneratingEffectCanvas } from './GeneratingEffectCanvas';
import { ImageActionToolbar } from './ImageActionToolbar';
import { ImageAnalysisPanel, isAnalysisPanelVisible } from './ImageAnalysisPanel';
import { InputSlotPanel, type ConnectedSlotSkillItem } from './InputSlotPanel';

const PRESET_CATEGORIES = [
  {
    id: 'style',
    label: '风格',
    icon: Sparkles,
    tags: ['电影感写实', '3D 盲盒渲染', '胶片颗粒', '日系赛璐璐', '极简工业设计', '赛博霓虹'],
  },
  {
    id: 'composition',
    label: '构图',
    icon: Layers,
    tags: ['居中对称构图', '三分法留白', '广角低机位俯仰', '微距特写', '景深虚化前景', '等距轴测视角'],
  },
  {
    id: 'camera',
    label: '相机',
    icon: Camera,
    tags: ['85mm f/1.4 人像光斑', '35mm 纪实抓拍', '体积光丁达尔效应', '棚拍柔光三点布光', '逆光轮廓光', 'Hasselblad 中画幅锐度'],
  },
] as const;

const ASPECT_OPTIONS: Array<{ value: AspectRatio; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: '1:1', label: '1:1' },
  { value: '16:9', label: '16:9' },
  { value: '9:16', label: '9:16' },
  { value: '4:3', label: '4:3' },
  { value: '3:4', label: '3:4' },
];

const RESOLUTION_OPTIONS: Array<{ value: ImageResolution; label: string; desc: string }> = [
  { value: 'auto', label: '自动', desc: '按模型默认' },
  { value: '1K', label: '1K', desc: '标准' },
  { value: '2K', label: '2K', desc: '高清' },
  { value: '4K', label: '4K', desc: '超清' },
];

const COUNT_OPTIONS: ImageCount[] = [1, 2, 3, 4];

type DockPanelState =
  | null
  | { type: 'cli' }
  | { type: 'model'; cliId: ProviderId }
  | { type: 'preset'; catId: (typeof PRESET_CATEGORIES)[number]['id'] }
  | { type: 'ratio' }
  | { type: 'resolution' }
  | { type: 'count' };

function escapeRegExp(str: string) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function cliShortName(id: ProviderId | ''): string {
  if (id === 'antigravity-cli') return 'AGY';
  if (id === 'codex-cli') return 'Codex';
  if (id === 'doubao-cli') return '豆包';
  if (id === 'claude-cli') return 'Claude';
  if (id === 'gemini-cli') return 'Gemini';
  return '未接入 CLI';
}

const DEFAULT_CARD_WIDTH = 360;
const MIN_CARD_WIDTH = 180;
const MAX_CARD_WIDTH = 960;

export function GenerateNode({ id, data, selected }: NodeProps & { data: GenerateNodeData }) {
  const mainFileInputRef = useRef<HTMLInputElement | null>(null);
  const refFileInputRef = useRef<HTMLInputElement | null>(null);
  const subjectBoxFileRef = useRef<HTMLInputElement | null>(null);
  const pendingSubjectHandleRef = useRef<string | null>(null);
  const promptInputRef = useRef<PromptMentionInputHandle | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);
  const spreadRef = useRef<HTMLDivElement | null>(null);
  const { onPointerDown } = useClickVsDrag();
  const canvasZoom = useStore((s) => s.transform[2] || 1);

  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const jobs = useCanvasStore((s) => s.jobs);
  const providers = useCanvasStore((s) => s.providers);
  const localRuntimes = useCanvasStore((s) => s.localRuntimes);
  const prepareLocalRuntime = useCanvasStore((s) => s.prepareLocalRuntime);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);

  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const toggleNodeStar = useCanvasStore((s) => s.toggleNodeStar);
  const setBoardCover = useCanvasStore((s) => s.setBoardCover);
  const activeBoardCoverFile = useCanvasStore((s) => s.activeBoard?.coverFile || null);
  const deleteNodeVersion = useCanvasStore((s) => s.deleteNodeVersion);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const removeInlineRef = useCanvasStore((s) => s.removeInlineRef);
  const removeEdges = useCanvasStore((s) => s.removeEdges);
  const runNodes = useCanvasStore((s) => s.runNodes);
  const cancelJob = useCanvasStore((s) => s.cancelJob);
  const openLightbox = useCanvasStore((s) => s.openLightbox);
  const openChatWithNode = useCanvasStore((s) => s.openChatWithNode);
  const analyzeImageNode = useCanvasStore((s) => s.analyzeImageNode);
  const detectNodeSubjects = useCanvasStore((s) => s.detectNodeSubjects);
  const toggleAnalysisExpanded = useCanvasStore((s) => s.toggleAnalysisExpanded);
  const isAnalyzing = data.analysis?.status === 'analyzing';
  const analysisExpanded = Boolean(data.analysis?.expanded);
  const hasAnalysisResult = (data.analysis?.dimensions?.length || 0) > 0;

  const [dockPanel, setDockPanel] = useState<DockPanelState>(null);
  const [activeChip, setActiveChip] = useState<string | null>(null);
  const [versionsExpanded, setVersionsExpanded] = useState(false);
  const [hoveredSlotHandle, setHoveredSlotHandle] = useState<string | null>(null);
  const [bboxDisplayMode, setBboxDisplayMode] = useState<'body' | 'face'>('body');
  const [resizingWidth, setResizingWidth] = useState<number | null>(null);

  const connectedSkills = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    return edges
      .filter(
        (e) =>
          e.target === id &&
          !isSlotHandle(e.targetHandle) &&
          nodeMap.get(e.source)?.type === 'skill'
      )
      .map((e) => {
        const src = nodeMap.get(e.source);
        if (!src || src.type !== 'skill' || src.data.mode === 'image-to-prompt' || src.data.skillId === 'reverse-prompt') {
          return null;
        }
        return {
          edgeId: e.id,
          nodeId: src.id,
          skillId: src.data.skillId,
          skillName: src.data.skillName || src.data.title || 'Skill',
          mode: src.data.mode,
        };
      })
      .filter((item): item is NonNullable<typeof item> => Boolean(item));
  }, [nodes, edges, id]);

  const connectedSkillByHandle = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const map = new Map<string, ConnectedSlotSkillItem>();
    for (const e of edges) {
      if (e.target !== id || !isSlotHandle(e.targetHandle)) continue;
      const src = nodeMap.get(e.source);
      if (!src || src.type !== 'skill') continue;
      const badgeText =
        src.data.skillId === 'expression-adjust'
          ? formatExpressionParamsSummary(src.data.params || {}).shortBadge
          : src.data.skillName || src.data.title || 'Skill';
      map.set(String(e.targetHandle), {
        edgeId: e.id,
        nodeId: src.id,
        skillId: src.data.skillId,
        skillName: src.data.skillName || src.data.title || 'Skill',
        badgeText,
      });
    }
    return map;
  }, [nodes, edges, id]);

  const refItems = useMemo(() => resolveImageInputsPreview(nodes, edges, id), [nodes, edges, id]);
  // Each wired prompt input (prompt / concat node, or one analysis dimension of an image) as its own chip
  const promptInputs = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    return edges
      .filter((e) => e.target === id)
      .flatMap((e) => {
        const src = nodeMap.get(e.source);
        if (!src) return [];
        if (src.type === 'prompt') {
          return [{ edgeId: e.id, label: src.data.title || '提示词', text: String(src.data.text || '').trim() }];
        }
        if (src.type === 'concat') {
          return [
            {
              edgeId: e.id,
              label: src.data.title || '提示词合并',
              text: resolvePromptPreview(nodes, edges, src.id).mergedPrompt,
            },
          ];
        }
        if (src.type === 'generate' && isAnalysisHandle(e.sourceHandle)) {
          const key = String(e.sourceHandle).slice('prompt-out-'.length);
          const dimLabel =
            key === 'all' ? '全部参考' : src.data.analysis?.dimensions?.find((d) => d.key === key)?.label || key;
          return [{ edgeId: e.id, label: dimLabel, text: getAnalysisOutputText(src, e.sourceHandle) }];
        }
        return [];
      });
  }, [nodes, edges, id]);

  const removeImageInput = (ref: {
    nodeId: string;
    assetId: string | null;
    inline?: boolean;
    edgeId?: string;
  }) => {
    if (ref.inline && ref.assetId) {
      removeInlineRef(id, ref.assetId);
      return;
    }
    if (ref.edgeId) {
      removeEdges([ref.edgeId]);
      return;
    }
    removeEdges(
      edges
        .filter((e) => e.source === ref.nodeId && e.target === id && !String(e.sourceHandle || '').startsWith('prompt'))
        .map((e) => e.id)
    );
  };

  const linkedHandles = useMemo(
    () => new Set(edges.filter((e) => e.source === id && e.sourceHandle).map((e) => String(e.sourceHandle))),
    [edges, id]
  );

  const versions = data.versions || [];
  const activeVersion =
    versions.find((v) => v.id === data.activeVersionId) || versions[versions.length - 1] || null;
  const hasImage = Boolean(activeVersion?.url);
  const mentionRefItems = useMemo(() => {
    if (refItems.length > 0) return refItems;
    if (activeVersion?.url) {
      return [
        {
          index: 1,
          nodeId: id,
          title: data.title || '当前原图',
          url: activeVersion.url,
          assetId: activeVersion.assetId,
          role: 'base',
        },
      ];
    }
    return [];
  }, [refItems, activeVersion?.url, activeVersion?.assetId, id, data.title]);
  const activeSlots = useMemo(() => {
    if (Array.isArray(data.inputSlots) && data.inputSlots.length > 0) return data.inputSlots;
    if (data.inputSlot) return [data.inputSlot];
    return [];
  }, [data.inputSlots, data.inputSlot]);
  const hasSlotPanel = activeSlots.length > 0;
  const connectedByHandle = useMemo(() => {
    const map = new Map<string, (typeof refItems)[number]>();
    for (const item of refItems) {
      if (item.slotHandle) map.set(item.slotHandle, item);
    }
    return map;
  }, [refItems]);
  const subjectDetection = data.subjectDetection || null;
  const detectedSubjects = subjectDetection?.subjects || [];
  const isDetectingSubjects = subjectDetection?.status === 'detecting';
  const previewSourceUrl = useMemo(() => {
    if (hasImage || !subjectDetection) return null;
    if (subjectDetection.sourceUrl) return subjectDetection.sourceUrl;
    const baseRef = refItems.find((r) => !r.slotHandle && r.url);
    return baseRef?.url || null;
  }, [hasImage, subjectDetection, refItems]);
  const hasVisualMedia = hasImage || Boolean(previewSourceUrl);
  const anySubjectLinked = useMemo(
    () =>
      detectedSubjects.some(
        (s) => connectedByHandle.has(s.handleId) || connectedSkillByHandle.has(s.handleId)
      ),
    [detectedSubjects, connectedByHandle, connectedSkillByHandle]
  );
  const hasAnyFaceBbox = useMemo(
    () => detectedSubjects.some((s) => Boolean(s.faceBbox)),
    [detectedSubjects]
  );
  const panelVisible = hasImage && isAnalysisPanelVisible(data.analysis, linkedHandles);
  const hasBottomJoined = hasSlotPanel || panelVisible;

  const effectiveCardWidth =
    resizingWidth ??
    (typeof data.cardWidth === 'number' && Number.isFinite(data.cardWidth) && data.cardWidth > 0
      ? Math.max(MIN_CARD_WIDTH, Math.min(MAX_CARD_WIDTH, Math.round(data.cardWidth)))
      : DEFAULT_CARD_WIDTH);

  const connectedHasHdUpscale = connectedSkills.some((s) => s.skillId === 'hd-upscale');
  const hdRuntime = connectedHasHdUpscale
    ? localRuntimes.find((r) => r.id === 'realesrgan') || null
    : null;
  const isHdRuntimeDownloading = Boolean(
    hdRuntime &&
      (hdRuntime.status === 'downloading' ||
        hdRuntime.status === 'verifying' ||
        hdRuntime.status === 'extracting')
  );

  const activeJob = useMemo(() => {
    const matching = Object.values(jobs).filter((j) => j.nodeId === id);
    return matching.sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0] || null;
  }, [jobs, id]);

  const isBusy =
    activeJob?.status === 'queued' ||
    activeJob?.status === 'running' ||
    activeJob?.status === 'awaiting_agent';
  const failedJob =
    activeJob?.status === 'failed' && activeJob.id !== data.dismissedErrorJobId ? activeJob : null;
  const failure = failedJob ? describeJobError(failedJob.error, failedJob.finishedAt || failedJob.updatedAt) : null;

  const [elapsedSec, setElapsedSec] = useState(0);
  const busyStartAnchor = activeJob?.startedAt || activeJob?.createdAt || null;
  const busyJobId = isBusy ? activeJob?.id || null : null;

  useEffect(() => {
    if (!busyJobId) {
      setElapsedSec(0);
      return;
    }
    const parsed = busyStartAnchor ? Date.parse(busyStartAnchor) : NaN;
    const baseMs = Number.isFinite(parsed) ? parsed : Date.now();
    const update = () => {
      setElapsedSec(Math.max(0, Math.floor((Date.now() - baseMs) / 1000)));
    };
    update();
    const timer = window.setInterval(update, 250);
    return () => window.clearInterval(timer);
  }, [busyJobId, busyStartAnchor]);

  const visibleProviders = useMemo(
    () => providers.filter((p) => p.capabilities.imageGen),
    [providers]
  );

  const currentProvider =
    visibleProviders.find((p) => p.id === data.provider && p.connected) ||
    visibleProviders.find((p) => p.connected) ||
    visibleProviders.find((p) => p.id === data.provider) ||
    visibleProviders[0] ||
    null;

  const currentModels = useMemo(() => {
    const base = currentProvider?.models || [];
    if (data.model && base.every((m) => m.id !== data.model)) {
      return [{ id: data.model, label: data.model }, ...base];
    }
    return base;
  }, [currentProvider, data.model]);

  const activeModelLabel = useMemo(() => {
    if (!currentProvider?.connected) return '未接入 CLI';
    const found = currentModels.find((m) => m.id === data.model);
    if (found) return found.label;
    return data.model || currentModels[0]?.label || '默认模型';
  }, [currentProvider?.connected, currentModels, data.model]);

  // Close open toolbar popover when deselecting, clicking outside, or pressing Escape
  useEffect(() => {
    if (!selected) {
      setDockPanel(null);
      return;
    }
    if (!dockPanel) return;
    const onPointerOutside = (e: MouseEvent) => {
      if (dockRef.current && !dockRef.current.contains(e.target as Node)) {
        setDockPanel(null);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const st = useCanvasStore.getState();
      if (st.settingsOpen || st.lightbox || st.searchOpen || st.shortcutsOpen) return;
      e.preventDefault();
      e.stopPropagation();
      setDockPanel(null);
    };
    window.addEventListener('mousedown', onPointerOutside);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerOutside);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [selected, dockPanel]);

  // Collapse tiled version spread on outside click, Escape, or when <= 1 version
  useEffect(() => {
    if (!versionsExpanded) return;
    if (versions.length <= 1) {
      setVersionsExpanded(false);
      return;
    }
    const onPointerOutside = (e: MouseEvent) => {
      if (spreadRef.current && !spreadRef.current.contains(e.target as Node)) {
        setVersionsExpanded(false);
      }
    };
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const st = useCanvasStore.getState();
      if (st.settingsOpen || st.lightbox || st.searchOpen || st.shortcutsOpen) return;
      e.preventDefault();
      e.stopPropagation();
      setVersionsExpanded(false);
    };
    window.addEventListener('mousedown', onPointerOutside);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerOutside);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [versionsExpanded, versions.length]);

  const handleMainUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await uploadImageFile(file, { nodeId: id, mode: 'main' });
    }
    e.target.value = '';
  };

  const handleUploadRefs = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (const file of files) {
      await uploadImageFile(file, { connectToNodeId: id });
    }
    e.target.value = '';
  };

  const handleSubjectBoxUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetHandle = pendingSubjectHandleRef.current;
    pendingSubjectHandleRef.current = null;
    if (file && targetHandle) {
      await uploadImageFile(file, {
        connectToNodeId: id,
        targetHandle,
      });
    }
    e.target.value = '';
  };

  const handleResizePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    const startX = e.clientX;
    const startY = e.clientY;
    const startW = effectiveCardWidth;
    const rect = boardRef.current?.getBoundingClientRect();
    const aspect =
      rect && rect.height > 20 && rect.width > 20 ? rect.width / rect.height : 1;
    const zoom = Math.max(0.15, canvasZoom);

    let latestWidth = startW;
    setResizingWidth(startW);

    const onMove = (ev: PointerEvent) => {
      const dx = (ev.clientX - startX) / zoom;
      const dy = (ev.clientY - startY) / zoom;
      const projectedDelta =
        Math.abs(dx) >= Math.abs(dy * aspect) ? dx : dy * aspect;
      latestWidth = Math.max(
        MIN_CARD_WIDTH,
        Math.min(MAX_CARD_WIDTH, Math.round(startW + projectedDelta))
      );
      setResizingWidth(latestWidth);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      setResizingWidth(null);
      if (latestWidth !== startW) {
        updateNodeData(id, { cardWidth: latestWidth });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizeDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setResizingWidth(null);
    updateNodeData(id, { cardWidth: null });
  };

  const handleCardDrop = async (e: DragEvent<HTMLDivElement>) => {
    const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    await uploadImageFile(file, { nodeId: id, mode: 'main' });
  };

  const extraPromptText = data.extraPrompt || '';

  const togglePresetTag = (tag: string) => {
    const regex = new RegExp(`(?:^|[,，\\s]+)${escapeRegExp(tag)}(?=$|[,，\\s])`, 'g');
    if (regex.test(extraPromptText)) {
      const cleaned = extraPromptText
        .replace(regex, '')
        .replace(/^[,\s，]+|[,\s，]+$/g, '')
        .replace(/\s*[,，]\s*[,，]\s*/g, ', ');
      updateNodeData(id, { extraPrompt: cleaned });
    } else {
      const trimmed = extraPromptText.trimEnd();
      const needsComma = trimmed.length > 0 && !trimmed.endsWith(',') && !trimmed.endsWith('，');
      const next = trimmed ? `${trimmed}${needsComma ? ', ' : ' '}${tag}` : tag;
      updateNodeData(id, { extraPrompt: next });
    }
  };

  const clearCategoryTags = (tags: readonly string[]) => {
    let next = extraPromptText;
    for (const tag of tags) {
      const regex = new RegExp(`(?:^|[,，\\s]+)${escapeRegExp(tag)}(?=$|[,，\\s])`, 'g');
      next = next.replace(regex, '');
    }
    next = next.replace(/^[,\s，]+|[,\s，]+$/g, '').replace(/\s*[,，]\s*[,，]\s*/g, ', ');
    updateNodeData(id, { extraPrompt: next });
  };

  const insertImageRef = (index: number) => {
    if (promptInputRef.current) {
      promptInputRef.current.insertImageRef(index);
      return;
    }
    const tag = `@图${index}`;
    const current = data.extraPrompt || '';
    const next = current.trim() ? `${current.trimEnd()} ${tag} ` : `${tag} `;
    updateNodeData(id, { extraPrompt: next });
  };

  const handleTextareaKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (isImeEvent(e)) return;
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      if (!isBusy) void runNodes([id]);
    }
  };

  const openMediaLightbox = () => {
    if (!activeVersion?.url) return;
    openLightbox({
      nodeId: id,
      title: data.title || '图片节点',
      versions,
      activeVersionId: activeVersion.id,
      singleUrl: activeVersion.url,
    });
  };

  const activePresetCategory =
    dockPanel?.type === 'preset'
      ? PRESET_CATEGORIES.find((c) => c.id === dockPanel.catId) || null
      : null;

  const modelPopoverProvider =
    dockPanel?.type === 'model'
      ? providers.find((p) => p.id === dockPanel.cliId) || null
      : null;

  const currentProviderId = (currentProvider?.id || data.provider || '') as ProviderId | '';
  const currentModelMeta = useMemo(
    () => currentModels.find((m) => m.id === data.model) || null,
    [currentModels, data.model]
  );
  const supportedResolutions = useMemo(() => {
    if (Array.isArray(currentModelMeta?.resolutions) && currentModelMeta.resolutions.length > 0) {
      return currentModelMeta.resolutions;
    }
    const provRes = currentProvider?.capabilities?.supportedResolutions;
    if (Array.isArray(provRes) && provRes.length > 0) {
      return provRes;
    }
    return ['1K'] as Array<Exclude<ImageResolution, 'auto'>>;
  }, [currentModelMeta, currentProvider]);

  const availableResolutionOptions = useMemo(
    () =>
      RESOLUTION_OPTIONS.filter(
        (opt) => opt.value === 'auto' || supportedResolutions.includes(opt.value)
      ),
    [supportedResolutions]
  );
  const resolutionLimitNote = currentProvider?.capabilities?.resolutionNote || '';

  const activeRatio = data.aspectRatio || 'auto';
  const rawResolution: ImageResolution = data.resolution || 'auto';
  const activeResolution: ImageResolution =
    rawResolution !== 'auto' && !supportedResolutions.includes(rawResolution)
      ? 'auto'
      : rawResolution;
  const activeCount = (Math.min(4, Math.max(1, Number(data.count) || 1)) as ImageCount);
  const stackBehind =
    hasImage && versions.length > 1
      ? versions.filter((v) => v.id !== activeVersion?.id).slice(-3)
      : [];

  return (
    <div
      className={`nc-artboard-wrap ${resizingWidth !== null ? 'is-resizing' : ''}`}
      style={{ '--nc-card-w': `${effectiveCardWidth}px` } as CSSProperties}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => void handleCardDrop(e)}
    >
      {/* Floating preset action toolbar centered above selected image node */}
      {selected && hasImage && !versionsExpanded && <ImageActionToolbar nodeId={id} />}

      {/* Minimal floating label above card */}
      <div className="nc-node-float-label">
        <ImageIcon size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        <ImeInput
          className="nc-float-title-input nodrag nopan nokey"
          value={data.title || ''}
          placeholder="图片"
          onMouseDown={(e) => e.stopPropagation()}
          onValueChange={(title) => updateNodeData(id, { title })}
        />
        {refItems.length > 0 && (
          <span
            className="nc-pill"
            style={{ height: 19, padding: '0 6px', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
          >
            {refItems.length} 图参考
          </span>
        )}
        {connectedSkills.length > 0 && (
          <span
            className="nc-pill nc-skill-attached-pill"
            title={`已连接 Skill：${connectedSkills.map((s) => s.skillName).join('、')}`}
          >
            <Wand2 size={10} /> {connectedSkills[0].skillName}
          </span>
        )}
      </div>

      {/* Stacked multi-version deck peeking behind active top card */}
      {stackBehind.length > 0 && !versionsExpanded && (
        <div className="nc-stack-backdrop" aria-hidden="true">
          {stackBehind.map((v, i) => (
            <div
              key={v.id}
              className={`nc-stack-card nc-stack-d${stackBehind.length - i}`}
            >
              <img src={v.url} alt="" draggable={false} />
            </div>
          ))}
        </div>
      )}

      {/* Grounded matte artboard card (natural aspect ratio when image or subject-detection preview is loaded) */}
      <div
        ref={boardRef}
        className={`nc-board nc-board-media ${hasVisualMedia ? 'has-image' : ''} ${selected ? 'is-selected' : ''} ${
          hasBottomJoined ? 'has-analysis-panel' : ''
        } ${isBusy ? 'is-generating' : ''}`}
        style={hasVisualMedia ? undefined : { height: EMPTY_MEDIA_HEIGHT }}
      >
        <Handle
          type="target"
          position={Position.Left}
          id="any-in"
          className="nc-plus-handle"
        />

        <Handle
          type="source"
          position={Position.Right}
          id="image-out"
          className="nc-plus-handle nc-plus-handle-image"
        />

        <input
          ref={mainFileInputRef}
          data-role="main-upload"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: 'none' }}
          onChange={(e) => void handleMainUpload(e)}
        />

        <input
          ref={refFileInputRef}
          data-role="dock-upload"
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: 'none' }}
          onChange={(e) => void handleUploadRefs(e)}
        />

        <input
          ref={subjectBoxFileRef}
          data-role="subject-box-upload"
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: 'none' }}
          onChange={(e) => void handleSubjectBoxUpload(e)}
        />

        <div className={`nc-media-stage ${hasVisualMedia ? 'has-image' : ''} ${previewSourceUrl ? 'is-subject-preview' : ''}`}>
          {hasImage && activeVersion?.url ? (
            <img
              src={activeVersion.url}
              alt={data.title || '图片'}
              draggable={false}
              decoding="async"
              onPointerDown={onPointerDown}
              onDoubleClick={openMediaLightbox}
            />
          ) : previewSourceUrl ? (
            <div className="mc-subject-preview-wrap">
              <img
                src={previewSourceUrl}
                alt={data.title || '原图人物预览'}
                className="mc-subject-preview-img"
                draggable={false}
                decoding="async"
              />

              {/* Interactive person / face bounding boxes overlaid directly in exact image coordinates */}
              <div className="mc-subject-overlay">
                {isDetectingSubjects && (
                  <div className="mc-subject-detecting-pill nc-glass" role="status">
                    <Loader2 size={13} className="nc-spin" />
                    <span>正在识别画面中的人物…</span>
                  </div>
                )}

                {!isDetectingSubjects &&
                  detectedSubjects.map((subject) => {
                    const box =
                      bboxDisplayMode === 'face' && subject.faceBbox
                        ? subject.faceBbox
                        : subject.bbox;
                    const linkedItem = connectedByHandle.get(subject.handleId) || null;
                    const linkedSkill = connectedSkillByHandle.get(subject.handleId) || null;
                    const isLinked = Boolean(linkedItem || linkedSkill);
                    const isHovered = hoveredSlotHandle === subject.handleId;
                    const isDimmed = anySubjectLinked && !isLinked && !isHovered;

                    return (
                      <div
                        key={subject.id}
                        className={`mc-subject-box nodrag ${isLinked ? 'is-linked' : ''} ${
                          isHovered ? 'is-hovered' : ''
                        } ${isDimmed ? 'is-dimmed' : ''}`}
                        data-subject-box={subject.handleId}
                        data-subject-linked={isLinked ? 'true' : 'false'}
                        style={{
                          left: `${box.x * 100}%`,
                          top: `${box.y * 100}%`,
                          width: `${box.w * 100}%`,
                          height: `${box.h * 100}%`,
                        }}
                        title={
                          linkedItem
                            ? `已连入 @图${linkedItem.index} 替换「${subject.label}」（点击更换）`
                            : linkedSkill
                              ? `已连入「${linkedSkill.skillName}：${linkedSkill.badgeText}」作用到「${subject.label}」`
                              : `人物 ${subject.index}：${subject.label}（点击上传替换人物图，或连入下方插槽）`
                        }
                        onMouseEnter={() => setHoveredSlotHandle(subject.handleId)}
                        onMouseLeave={() => setHoveredSlotHandle(null)}
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          pendingSubjectHandleRef.current = subject.handleId;
                          subjectBoxFileRef.current?.click();
                        }}
                      >
                        <div
                          className={`mc-subject-tag ${isLinked ? 'is-linked' : ''} ${
                            box.x + box.w > 0.78 ? 'align-right' : ''
                          } ${
                            detectedSubjects.length >= 4 && !isLinked && !isHovered
                              ? 'is-compact'
                              : ''
                          }`}
                        >
                          {linkedItem?.url && (
                            <img
                              src={linkedItem.url}
                              alt=""
                              className="mc-subject-tag-thumb"
                              draggable={false}
                            />
                          )}
                          <span>
                            {linkedItem
                              ? `${subject.index} → @图${linkedItem.index}`
                              : linkedSkill
                                ? `${subject.index} · ${linkedSkill.badgeText}`
                                : detectedSubjects.length >= 4 && !isHovered
                                  ? `${subject.index}`
                                  : `${subject.index} · ${subject.label}`}
                          </span>
                        </div>
                      </div>
                    );
                  })}
              </div>

              {/* Compact top-right controls on subject preview: body/face frame switch + re-detect */}
              {!isBusy && !isDetectingSubjects && (
                <div className="mc-subject-tools nodrag" onMouseDown={(e) => e.stopPropagation()}>
                  {hasAnyFaceBbox && detectedSubjects.length > 0 && (
                    <button
                      type="button"
                      className="nc-corner-pill nc-glass"
                      data-action="toggle-bbox-mode"
                      title={bboxDisplayMode === 'body' ? '切换为人脸框' : '切换为人形框'}
                      onClick={(e) => {
                        e.stopPropagation();
                        setBboxDisplayMode((m) => (m === 'body' ? 'face' : 'body'));
                      }}
                    >
                      {bboxDisplayMode === 'body' ? '人形框' : '人脸框'}
                    </button>
                  )}
                  <button
                    type="button"
                    className="nc-corner-pill nc-glass"
                    data-action="redetect-subjects"
                    title="重新识别原图中的人物位置"
                    onClick={(e) => {
                      e.stopPropagation();
                      void detectNodeSubjects(id, undefined, undefined, true);
                    }}
                  >
                    <RotateCw size={10} /> 重识别
                  </button>
                </div>
              )}
            </div>
          ) : (
            !failure &&
            !isBusy && (
              <div className="nc-media-empty">
                <div className="nc-media-empty-center">
                  <ImageIcon size={34} strokeWidth={1.3} />
                </div>
              </div>
            )
          )}

          {failure && failedJob && !isBusy && (
            <div className={`nc-fail-layer ${hasImage ? 'has-backdrop' : ''}`} title={failure.raw}>
              <button
                type="button"
                className="nc-fail-close nodrag"
                aria-label="关闭提示"
                data-action="dismiss-error"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  updateNodeData(id, { dismissedErrorJobId: failedJob.id });
                }}
              >
                <X size={13} />
              </button>
              <div className="nc-fail-head">
                <CircleAlert size={15} className="nc-fail-icon" />
                <span className="nc-fail-title">{failure.title}</span>
              </div>
              <div className="nc-fail-hint">{failure.hint}</div>
              <button
                type="button"
                className="nc-btn nc-fail-retry nodrag"
                data-action="retry-generate"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  void runNodes([id]);
                }}
              >
                <RotateCw size={12} /> 重试
              </button>
            </div>
          )}

          {/* Busy overlay intentionally omits `nodrag` so user can drag the card anywhere while generating */}
          {isBusy && activeJob && (
            <div className="nc-busy-overlay" role="status" aria-live="polite">
              <GeneratingEffectCanvas />
              <div className="nc-busy-content">
                <Loader2 size={22} strokeWidth={1.9} className="nc-spin nc-busy-spinner" />
                <div className="nc-busy-label">图片生成中</div>
                <div className="nc-busy-timer">{elapsedSec}s</div>
              </div>
            </div>
          )}
        </div>

        {/* Unified Liquid Glass Corner Controls when image is present */}
        {hasImage && activeVersion && !isBusy && !failure && (() => {
          const isActiveStarred = Boolean(activeVersion.starred);
          const coverFileRef = activeVersion.file || activeVersion.assetId || null;
          const isActiveBoardCover = Boolean(
            coverFileRef && activeBoardCoverFile === coverFileRef
          );
          const otherStarredCount = versions.filter(
            (v) => v.id !== activeVersion.id && Boolean(v.starred)
          ).length;
          const pinStarSlot = isActiveStarred || otherStarredCount > 0 || isActiveBoardCover;
          return (
          <>
            <div className={`nc-corner-slot nc-corner-tl nc-corner-tl-group ${pinStarSlot ? 'is-pinned' : ''}`}>
              <button
                type="button"
                className={`nc-star-corner-btn nc-glass nodrag ${
                  isActiveStarred ? 'is-starred' : otherStarredCount > 0 ? 'has-other-starred' : 'nc-corner-hover-only'
                }`}
                data-action="toggle-node-star"
                data-starred={isActiveStarred ? 'true' : 'false'}
                data-other-starred={otherStarredCount > 0 ? String(otherStarredCount) : undefined}
                aria-pressed={isActiveStarred}
                aria-label={isActiveStarred ? '取消当前版本星标' : '星标当前版本'}
                title={
                  isActiveStarred
                    ? '取消星标（当前版本）'
                    : otherStarredCount > 0
                      ? `其他版本中已有 ${otherStarredCount} 张星标 · 点击星标当前版本`
                      : '星标当前版本'
                }
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleNodeStar(id, activeVersion.id);
                }}
              >
                <Star size={13} fill={isActiveStarred ? 'currentColor' : 'none'} />
                {!isActiveStarred && otherStarredCount > 0 && (
                  <span className="nc-star-other-count">{otherStarredCount}</span>
                )}
              </button>

              {coverFileRef && (
                <button
                  type="button"
                  className={`nc-cover-corner-btn nc-glass nodrag ${
                    isActiveBoardCover ? 'is-cover' : 'nc-corner-hover-only'
                  }`}
                  data-action="set-node-board-cover"
                  data-is-cover={isActiveBoardCover ? 'true' : 'false'}
                  aria-pressed={isActiveBoardCover}
                  aria-label={isActiveBoardCover ? '已是当前画板封面' : '设为画板封面'}
                  title={isActiveBoardCover ? '当前已是画板封面' : '设为画板封面'}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void setBoardCover(coverFileRef);
                  }}
                >
                  <Bookmark size={12.5} fill={isActiveBoardCover ? 'currentColor' : 'none'} />
                </button>
              )}

              {versions.length > 1 && (
                <button
                  type="button"
                  className="nc-corner-pill nc-glass nodrag nc-corner-inline-hover"
                  data-action="expand-versions"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setVersionsExpanded(true);
                  }}
                >
                  <Layers size={11} /> 查看全部版本
                  <span className="nc-stack-count">{versions.length}</span>
                </button>
              )}
            </div>

            {activeVersion.skillMeta?.sourceUrl && (
              <div className="nc-corner-slot nc-corner-tr nc-corner-hover-only">
                <button
                  type="button"
                  className="nc-corner-pill nc-glass nodrag"
                  data-action="open-compare-preview"
                  title="双击图片或点击进入中轴线前后对比"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    openMediaLightbox();
                  }}
                >
                  <Wand2 size={11} /> 对比前后
                </button>
              </div>
            )}

            <div
              className={`nc-corner-slot nc-corner-bl ${analysisExpanded || isAnalyzing ? 'is-pinned' : ''}`}
            >
              <button
                type="button"
                className={`nc-corner-pill nc-glass nodrag ${analysisExpanded ? 'is-open' : ''}`}
                data-action="toggle-analysis"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  if (!hasAnalysisResult && !isAnalyzing) {
                    void analyzeImageNode(id);
                  } else {
                    toggleAnalysisExpanded(id);
                  }
                }}
              >
                {isAnalyzing ? <Loader2 size={11} className="nc-spin" /> : <ScanSearch size={11} />}
                {isAnalyzing ? '分析中' : '画面参考'}
                {hasAnalysisResult && (
                  <ChevronDown size={11} className={`nc-corner-chevron ${analysisExpanded ? 'is-up' : ''}`} />
                )}
              </button>
            </div>

            <div className="nc-corner-slot nc-corner-br">
              <button
                type="button"
                className="nc-corner-pill nc-glass nodrag"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  openChatWithNode(id);
                }}
              >
                <MessageSquare size={11} /> Agent
              </button>
            </div>
          </>
          );
        })()}

        {/* Aspect-locked bottom-right corner resize indicator */}
        {hasVisualMedia && !versionsExpanded && (
          <>
            <div
              className={`nc-resize-corner nodrag nopan nowheel ${
                resizingWidth !== null ? 'is-dragging' : ''
              }`}
              data-action="resize-card"
              role="slider"
              aria-label="拖动调整图片节点大小"
              aria-valuemin={MIN_CARD_WIDTH}
              aria-valuemax={MAX_CARD_WIDTH}
              aria-valuenow={effectiveCardWidth}
              title="拖动按原图比例调整大小（双击恢复默认宽度）"
              onPointerDown={handleResizePointerDown}
              onDoubleClick={handleResizeDoubleClick}
            >
              <svg viewBox="0 0 18 18" width="16" height="16" aria-hidden="true">
                <path
                  d="M15.5 6.5V11.5C15.5 13.7091 13.7091 15.5 11.5 15.5H6.5"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.1"
                  strokeLinecap="round"
                />
              </svg>
            </div>
            {resizingWidth !== null && (
              <div className="nc-resize-size-pill nc-glass" role="status">
                {Math.round(resizingWidth)} px
              </div>
            )}
          </>
        )}
      </div>

      {hasSlotPanel && (
        <InputSlotPanel
          nodeId={id}
          slots={activeSlots}
          connectedByHandle={connectedByHandle}
          connectedSkillByHandle={connectedSkillByHandle}
          hasBelowPanel={panelVisible}
          hoveredSlotHandle={hoveredSlotHandle}
          onHoverSlot={setHoveredSlotHandle}
        />
      )}

      {hasImage && data.analysis && (
        <ImageAnalysisPanel
          nodeId={id}
          analysis={data.analysis}
          selected={Boolean(selected)}
          linkedHandles={linkedHandles}
        />
      )}

      {/* Expanded Tiled All-Versions Picker Overlay */}
      {hasImage && versions.length > 1 && versionsExpanded && (
        <div
          ref={spreadRef}
          className="nc-version-spread nc-glass nodrag nowheel"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="nc-version-spread-head">
            <span className="nc-row" style={{ gap: 6, fontWeight: 600 }}>
              <Layers size={13} /> 全部版本 ({versions.length})
            </span>
            <button
              type="button"
              className="nc-hover-action-pill"
              data-action="collapse-versions"
              onClick={() => setVersionsExpanded(false)}
            >
              <Minimize2 size={11} /> 收起
            </button>
          </div>

          <div className="nc-version-spread-grid">
            {versions.map((v, idx) => {
              const isActive = v.id === activeVersion?.id;
              const verNum = getVersionNumber(v, idx);
              return (
                <div
                  key={v.id}
                  role="button"
                  tabIndex={0}
                  data-version-id={v.id}
                  data-version-index={verNum}
                  className={`nc-version-tile ${isActive ? 'is-active' : ''}`}
                  onClick={() => {
                    updateNodeData(id, { activeVersionId: v.id });
                    setVersionsExpanded(false);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      updateNodeData(id, { activeVersionId: v.id });
                      setVersionsExpanded(false);
                    }
                  }}
                >
                  <img src={v.url} alt={`版本 ${verNum}`} draggable={false} />
                  <span className="nc-version-tile-badge nc-glass">
                    {isActive && <Check size={10} />} v{verNum}
                  </span>
                  <button
                    type="button"
                    className={`nc-version-tile-star nc-glass ${v.starred ? 'is-starred' : ''}`}
                    data-action="toggle-version-star"
                    data-starred={v.starred ? 'true' : 'false'}
                    aria-pressed={Boolean(v.starred)}
                    aria-label={v.starred ? `取消版本 ${verNum} 星标` : `星标版本 ${verNum}`}
                    title={v.starred ? '取消该版本星标' : '星标该版本'}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleNodeStar(id, v.id);
                    }}
                  >
                    <Star size={11.5} fill={v.starred ? 'currentColor' : 'none'} />
                  </button>
                  {versions.length > 1 && (
                    <button
                      type="button"
                      className="nc-version-tile-delete nc-glass"
                      data-action="delete-version-tile"
                      aria-label={`删除版本 ${verNum}`}
                      title={`删除版本 v${verNum}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteNodeVersion(id, v.id);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="nc-version-tile-zoom nc-glass"
                    data-tip="查看原图"
                    onClick={(e) => {
                      e.stopPropagation();
                      openLightbox({
                        nodeId: id,
                        title: data.title || '图片',
                        versions,
                        activeVersionId: v.id,
                        singleUrl: v.url,
                      });
                    }}
                  >
                    <Maximize2 size={11} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Unified Contextual Liquid Glass Dock underneath when selected (zero extra top strip!) */}
      {selected && !versionsExpanded && (
        <div
          ref={dockRef}
          className="nc-node-dock-wrap nodrag nowheel"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="nc-prompt-dock nc-glass">
            {(refItems.length > 0 || promptInputs.length > 0 || connectedSkills.length > 0 || !hasImage) && (
              <div className="nc-ref-filmstrip">
                {connectedSkills.map((sk) => (
                  <div
                    key={sk.edgeId}
                    className="nc-ref-chip nc-ref-chip-skill"
                    title={`Skill：${sk.skillName}`}
                  >
                    <span className="nc-ref-chip-icon">
                      <Wand2 size={11} />
                    </span>
                    <span className="nc-ref-chip-label">{sk.skillName}</span>
                    <button
                      type="button"
                      className="nc-ref-chip-remove"
                      aria-label="断开此 Skill"
                      data-action="remove-skill-input"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeEdges([sk.edgeId]);
                      }}
                    >
                      <X size={9} strokeWidth={2.4} />
                    </button>
                  </div>
                ))}

                {refItems.map((ref) => {
                  const chipKey = `img:${ref.nodeId}:${ref.assetId}`;
                  return (
                    <div
                      key={`${ref.nodeId}-${ref.assetId}-${ref.index}`}
                      className={`nc-ref-chip ${activeChip === chipKey ? 'is-active' : ''}`}
                      title={ref.title}
                      onClick={() => {
                        setActiveChip(chipKey);
                        insertImageRef(ref.index);
                      }}
                    >
                      {ref.url ? (
                        <img src={ref.url} alt={`图${ref.index}`} />
                      ) : (
                        <span className="nc-ref-chip-icon">
                          <ImageIcon size={12} />
                        </span>
                      )}
                      <span className="nc-ref-chip-label">@图{ref.index}</span>
                      <button
                        type="button"
                        className="nc-ref-chip-remove"
                        aria-label="移除这张参考图"
                        data-action="remove-input"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (activeChip === chipKey) setActiveChip(null);
                          removeImageInput(ref);
                        }}
                      >
                        <X size={9} strokeWidth={2.4} />
                      </button>
                    </div>
                  );
                })}

                {promptInputs.map((p) => {
                  const chipKey = `txt:${p.edgeId}`;
                  return (
                    <div
                      key={p.edgeId}
                      className={`nc-ref-chip ${activeChip === chipKey ? 'is-active' : ''}`}
                      title={p.text || p.label}
                      onClick={() => setActiveChip(activeChip === chipKey ? null : chipKey)}
                    >
                      <span className="nc-ref-chip-icon">
                        <Type size={12} />
                      </span>
                      <span className="nc-ref-chip-label">{p.label}</span>
                      <button
                        type="button"
                        className="nc-ref-chip-remove"
                        aria-label="移除这条提示词"
                        data-action="remove-input"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (activeChip === chipKey) setActiveChip(null);
                          removeEdges([p.edgeId]);
                        }}
                      >
                        <X size={9} strokeWidth={2.4} />
                      </button>
                    </div>
                  );
                })}

                {!hasImage && (
                  <button
                    type="button"
                    className="nc-btn"
                    style={{ height: 26, fontSize: 11, padding: '0 9px', marginLeft: 'auto' }}
                    onClick={() => openChatWithNode(id)}
                  >
                    <MessageSquare size={11} /> Agent
                  </button>
                )}
              </div>
            )}

            {(() => {
              const active = promptInputs.find((p) => `txt:${p.edgeId}` === activeChip);
              if (!active?.text) return null;
              return <div className="nc-ref-chip-preview nowheel">{active.text}</div>;
            })()}

            <PromptMentionInput
              ref={promptInputRef}
              className="nc-dock-textarea nodrag nowheel nopan nokey"
              value={extraPromptText}
              refItems={mentionRefItems}
              placeholder={
                refItems.length > 0
                  ? '描述画面细节，点击 @图1 @图2 可快速切换引用图片...'
                  : '描述想生成的画面（⌘/Ctrl+Enter 生成）...'
              }
              onValueChange={(extraPrompt) =>
                updateNodeData(id, {
                  extraPrompt,
                  ...(data.promptAutoManaged ? { promptAutoManaged: false } : {}),
                })
              }
              onKeyDown={handleTextareaKeyDown}
              onAddRefImage={() => refFileInputRef.current?.click()}
            />

            {/* Split Left/Right Bottom Toolbar: Left (Narrow Model + Presets) · Right (Count + Ratio + Resolution + Run) */}
            <div className="nc-dock-toolbar">
              <div className="nc-dock-tools-left">
                {/* Compact CLI + Model Selector Button */}
                <button
                  type="button"
                  className={`nc-dock-model-btn nc-tip ${
                    dockPanel?.type === 'cli' || dockPanel?.type === 'model' ? 'is-open' : ''
                  } ${data.model || currentProvider ? 'is-chosen' : ''}`}
                  data-action="dock-model"
                  data-tip={`${cliShortName(currentProviderId)} · ${activeModelLabel}`}
                  aria-label="选择生图 CLI 和模型"
                  onClick={() =>
                    setDockPanel((prev) =>
                      prev?.type === 'cli' || prev?.type === 'model' ? null : { type: 'cli' }
                    )
                  }
                >
                  <ModelBrandIcon
                    model={data.model || activeModelLabel}
                    provider={currentProviderId}
                    size={13}
                  />
                  <span className="nc-dock-model-label">{activeModelLabel}</span>
                </button>

                <div className="nc-divider" style={{ height: 14, margin: '0 1px' }} />

                {/* 3 Preset Controls (风格 / 构图 / 相机) */}
                {PRESET_CATEGORIES.map((cat) => {
                  const Icon = cat.icon;
                  const isOpen = dockPanel?.type === 'preset' && dockPanel.catId === cat.id;
                  const isChosen = cat.tags.some((t) => extraPromptText.includes(t));
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      className={`nc-dock-icon-btn nc-tip ${isChosen ? 'is-chosen' : ''} ${
                        isOpen ? 'is-open' : ''
                      }`}
                      data-action={`dock-preset-${cat.id}`}
                      data-tip={isChosen ? `${cat.label} (已选用)` : cat.label}
                      aria-label={cat.label}
                      onClick={() =>
                        setDockPanel((prev) =>
                          prev?.type === 'preset' && prev.catId === cat.id
                            ? null
                            : { type: 'preset', catId: cat.id }
                        )
                      }
                    >
                      <Icon size={13} />
                    </button>
                  );
                })}
              </div>

              <div className="nc-dock-tools-right">
                {/* 1. Generation Image Count Trigger (icon-only at default 1; shows text when > 1) */}
                <button
                  type="button"
                  className={`nc-dock-ratio-btn nc-tip ${activeCount > 1 ? 'is-chosen' : ''} ${
                    dockPanel?.type === 'count' ? 'is-open' : ''
                  }`}
                  data-action="dock-count"
                  data-tip={activeCount > 1 ? `生成张数: ${activeCount} 张` : '生成张数（默认 1 张）'}
                  aria-label={`生成张数 ${activeCount} 张`}
                  onClick={() =>
                    setDockPanel((prev) => (prev?.type === 'count' ? null : { type: 'count' }))
                  }
                >
                  <Images size={13} />
                  {activeCount > 1 && <span>{activeCount}张</span>}
                </button>

                {/* 2. Aspect Ratio Trigger (icon-only at default auto; shows text when chosen) */}
                <button
                  type="button"
                  className={`nc-dock-ratio-btn nc-tip ${activeRatio !== 'auto' ? 'is-chosen' : ''} ${
                    dockPanel?.type === 'ratio' ? 'is-open' : ''
                  }`}
                  data-action="dock-ratio"
                  data-tip={activeRatio === 'auto' ? '画面比例（默认自动）' : `画面比例: ${activeRatio}`}
                  aria-label="画面比例"
                  onClick={() =>
                    setDockPanel((prev) => (prev?.type === 'ratio' ? null : { type: 'ratio' }))
                  }
                >
                  <RectangleHorizontal size={13} />
                  {activeRatio !== 'auto' && <span>{activeRatio}</span>}
                </button>

                {/* 3. Output Resolution Trigger (icon-only at default auto; hides unsupported tiers) */}
                <button
                  type="button"
                  className={`nc-dock-ratio-btn nc-tip ${
                    activeResolution !== 'auto' ? 'is-chosen' : ''
                  } ${dockPanel?.type === 'resolution' ? 'is-open' : ''}`}
                  data-action="dock-resolution"
                  data-tip={
                    activeResolution === 'auto'
                      ? `分辨率（当前上限 ${supportedResolutions[supportedResolutions.length - 1] || '1K'}）`
                      : `分辨率: ${activeResolution}`
                  }
                  aria-label="输出分辨率"
                  onClick={() =>
                    setDockPanel((prev) =>
                      prev?.type === 'resolution' ? null : { type: 'resolution' }
                    )
                  }
                >
                  <Scan size={13} />
                  {activeResolution !== 'auto' && <span>{activeResolution}</span>}
                </button>

                {/* 4. Primary Run / Cancel CTA */}
                {isBusy && activeJob ? (
                  <button
                    type="button"
                    className="nc-btn nc-btn-danger nodrag"
                    data-action="dock-cancel"
                    onClick={() => void cancelJob(activeJob.id)}
                  >
                    <Square size={11} /> 取消
                  </button>
                ) : isHdRuntimeDownloading && hdRuntime ? (
                  <button
                    type="button"
                    className="nc-btn nc-btn-ghost nodrag"
                    data-action="dock-run-blocked"
                    disabled
                    title="请等待右上角本地超分引擎下载完成后再运行"
                  >
                    <Loader2 size={12} className="nc-spin" /> 下载中 {Math.round(hdRuntime.progress || 0)}%
                  </button>
                ) : (
                  <button
                    type="button"
                    className="nc-btn nc-btn-cta nodrag"
                    data-action="dock-run"
                    onClick={() => {
                      if (connectedHasHdUpscale && hdRuntime && hdRuntime.status !== 'ready') {
                        void prepareLocalRuntime('realesrgan');
                        return;
                      }
                      void runNodes([id]);
                    }}
                  >
                    {connectedSkills.length > 0 ? (
                      <>
                        <Wand2 size={12} /> 应用 Skill
                      </>
                    ) : (
                      <>
                        <Zap size={12} /> 生成
                      </>
                    )}
                  </button>
                )}
              </div>

              {/* Step 1 Popover: Choose CLI Runtime */}
              {dockPanel?.type === 'cli' && (
                <div className="nc-dock-popover nc-glass">
                  <div className="nc-dock-popover-head">
                    <span>第 1 步 · 选择生图 CLI / 通道</span>
                    <button
                      type="button"
                      className="nc-tool-btn"
                      style={{ width: 22, height: 22 }}
                      aria-label="关闭面板"
                      onClick={() => setDockPanel(null)}
                    >
                      <X size={12} />
                    </button>
                  </div>

                  <div className="nc-dock-popover-list">
                    {visibleProviders.map((p) => {
                      const isCurrentCli = p.id === currentProviderId && p.connected;
                      return (
                        <button
                          key={p.id}
                          type="button"
                          className={`nc-at-option ${isCurrentCli ? 'is-attached' : ''}`}
                          onClick={() => {
                            if (!p.connected) {
                              setDockPanel(null);
                              setSettingsOpen(true);
                            } else {
                              setDockPanel({ type: 'model', cliId: p.id });
                            }
                          }}
                        >
                          <span className="nc-row" style={{ gap: 7 }}>
                            <span
                              className="nc-dot"
                              style={{
                                background: p.connected
                                  ? 'var(--nc-ok)'
                                  : p.installed
                                    ? 'var(--nc-text-faint)'
                                    : 'var(--nc-danger)',
                              }}
                            />
                            <ModelBrandIcon provider={p.id} preferProvider size={13} />
                            <span>{p.name}</span>
                            <span className="nc-muted">
                              {p.connected
                                ? `(${groupProviderModels(p.models).length})`
                                : p.installed
                                  ? '去接入'
                                  : '未安装'}
                            </span>
                          </span>
                          <ChevronRight size={13} style={{ opacity: 0.7 }} />
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Step 2 Popover: Choose Base Model, then Reasoning Effort Toggle */}
              {dockPanel?.type === 'model' && modelPopoverProvider && (() => {
                const groups = groupProviderModels(modelPopoverProvider.models);
                const selectedInProvider =
                  currentProviderId === modelPopoverProvider.id
                    ? findModelGroupSelection(groups, data.model)
                    : null;
                return (
                  <div className="nc-dock-popover nc-glass">
                    <div className="nc-dock-popover-head">
                      <button
                        type="button"
                        className="nc-hover-action-pill"
                        style={{ height: 22, padding: '0 6px' }}
                        onClick={() => setDockPanel({ type: 'cli' })}
                      >
                        <ArrowLeft size={11} /> 返回重选 CLI
                      </button>
                      <span>
                        第 2 步 · {cliShortName(modelPopoverProvider.id)} 模型 ({groups.length})
                      </span>
                    </div>

                    <div className="nc-dock-popover-list">
                      {groups.map((g) => {
                        const isCurrentGroup = selectedInProvider?.group.key === g.key;
                        return (
                          <button
                            key={g.key}
                            type="button"
                            className={`nc-at-option ${isCurrentGroup ? 'is-attached' : ''}`}
                            onClick={() => {
                              const pickedTier = pickTierForGroup(
                                g,
                                selectedInProvider?.tier.effortKey,
                                'imageGen'
                              );
                              updateNodeData(id, {
                                provider: modelPopoverProvider.id,
                                model: pickedTier.id,
                              });
                              if (!g.hasEfforts) {
                                setDockPanel(null);
                              }
                            }}
                          >
                            <span
                              className="nc-row"
                              style={{
                                gap: 7,
                                minWidth: 0,
                                overflow: 'hidden',
                              }}
                            >
                              <ModelBrandIcon
                                model={g.label}
                                provider={modelPopoverProvider.id}
                                size={13}
                              />
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                {g.label}
                              </span>
                            </span>
                            <span className="nc-row" style={{ gap: 6, flexShrink: 0 }}>
                              {isCurrentGroup && g.hasEfforts && selectedInProvider?.tier.effortLabel && (
                                <span className="mc-cap-tag" style={{ height: 18, fontSize: 10.5 }}>
                                  {selectedInProvider.tier.effortLabel}
                                </span>
                              )}
                              {isCurrentGroup && <Check size={12} style={{ flexShrink: 0 }} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {selectedInProvider?.group.hasEfforts && (
                      <div className="mc-popover-effort-bar">
                        <span className="mc-effort-label">推理档位</span>
                        <div className="mc-effort-seg" role="group" aria-label="推理档位">
                          {selectedInProvider.group.tiers.map((t) => {
                            const isTierActive = selectedInProvider.tier.id === t.id;
                            return (
                              <button
                                key={t.id}
                                type="button"
                                className={`mc-effort-btn ${isTierActive ? 'is-active' : ''}`}
                                onClick={() => {
                                  updateNodeData(id, {
                                    provider: modelPopoverProvider.id,
                                    model: t.id,
                                  });
                                  setDockPanel(null);
                                }}
                              >
                                {t.effortLabel}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* Preset Tags Popover */}
              {dockPanel?.type === 'preset' && activePresetCategory && (
                <div className="nc-dock-popover nc-glass">
                  <div className="nc-dock-popover-head">
                    <span>{activePresetCategory.label}预设（可多选切换）</span>
                    {activePresetCategory.tags.some((t) => extraPromptText.includes(t)) && (
                      <button
                        type="button"
                        className="nc-hover-action-pill"
                        style={{ height: 22 }}
                        onClick={() => clearCategoryTags(activePresetCategory.tags)}
                      >
                        清空
                      </button>
                    )}
                  </div>
                  <div className="nc-dock-pills">
                    {activePresetCategory.tags.map((tag) => {
                      const isTagActive = extraPromptText.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          className={`nc-dock-pill ${isTagActive ? 'active' : ''}`}
                          onClick={() => togglePresetTag(tag)}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Aspect Ratio Popover */}
              {dockPanel?.type === 'ratio' && (
                <div className="nc-dock-popover nc-glass">
                  <div className="nc-dock-popover-head">
                    <span>画面比例</span>
                  </div>
                  <div className="nc-dock-pills">
                    {ASPECT_OPTIONS.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`nc-dock-pill ${activeRatio === opt.value ? 'active' : ''}`}
                        onClick={() => {
                          updateNodeData(id, { aspectRatio: opt.value });
                          setDockPanel(null);
                        }}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Image Count Popover (1 / 2 / 3 / 4 张) */}
              {dockPanel?.type === 'count' && (
                <div className="nc-dock-popover nc-glass">
                  <div className="nc-dock-popover-head">
                    <span>生成张数</span>
                  </div>
                  <div className="nc-dock-pills">
                    {COUNT_OPTIONS.map((n) => (
                      <button
                        key={n}
                        type="button"
                        className={`nc-dock-pill ${activeCount === n ? 'active' : ''}`}
                        onClick={() => {
                          updateNodeData(id, { count: n });
                          setDockPanel(null);
                        }}
                      >
                        {n} 张
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Resolution Popover (dynamically hides resolutions unsupported by active model/CLI) */}
              {dockPanel?.type === 'resolution' && (
                <div className="nc-dock-popover nc-glass">
                  <div className="nc-dock-popover-head">
                    <span>生成分辨率</span>
                    <span className="nc-muted" style={{ fontSize: 10.5 }}>
                      当前模型上限 {supportedResolutions[supportedResolutions.length - 1] || '1K'}
                    </span>
                  </div>
                  <div className="nc-dock-pills">
                    {availableResolutionOptions.map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        className={`nc-dock-pill ${activeResolution === opt.value ? 'active' : ''}`}
                        onClick={() => {
                          updateNodeData(id, { resolution: opt.value });
                          setDockPanel(null);
                        }}
                      >
                        {opt.label}
                        {opt.value !== 'auto' ? ` · ${opt.desc}` : ''}
                      </button>
                    ))}
                  </div>
                  {availableResolutionOptions.length < RESOLUTION_OPTIONS.length &&
                    resolutionLimitNote && (
                      <div className="nc-dock-res-note">{resolutionLimitNote}</div>
                    )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
