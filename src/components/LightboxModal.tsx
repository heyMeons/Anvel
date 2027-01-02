import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  ArrowUp,
  Bookmark,
  ChevronDown,
  Columns2,
  Copy,
  Download,
  FileText,
  Loader2,
  Minus,
  MoveHorizontal,
  PenLine,
  Plus,
  RotateCcw,
  Square,
  Star,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import {
  ANNOTATION_BRUSH_PRESETS,
  compactStrokesForPayload,
  composeAnnotatedGuidePng,
  renderAnnotationStrokesToCtx,
  type AnnotationBrushSizeKey,
  type AnnotationStroke,
} from '../lib/annotation-canvas';
import { desktopClient } from '../lib/desktop-client';
import { getVersionNumber } from '../lib/versions';
import { resolveDefaultProvider, useCanvasStore } from '../store/canvas-store';
import type { GeneratedVersion } from '../types';

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;

type LightboxToolMode = 'view' | 'annotate';

function clampScale(val: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, val));
}

function clampPct(val: number): number {
  return Math.min(100, Math.max(0, val));
}

function buildExportFilename(title?: string | null, url?: string | null): string {
  const cleaned =
    (title || 'anvel')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim() || 'anvel';
  if (/\.(png|jpe?g|webp|gif)$/i.test(cleaned)) return cleaned;
  const urlExt = url?.match(/\.(png|jpe?g|webp|gif)(?:$|[?#])/i)?.[1]?.toLowerCase();
  return `${cleaned}.${urlExt || 'png'}`;
}

function isInputFocused(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el) return false;
  return (
    el.tagName === 'TEXTAREA' ||
    el.tagName === 'INPUT' ||
    el.tagName === 'SELECT' ||
    Boolean(el.isContentEditable)
  );
}

export function LightboxModal() {
  const lightbox = useCanvasStore((s) => s.lightbox);
  const closeLightbox = useCanvasStore((s) => s.closeLightbox);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const toggleNodeStar = useCanvasStore((s) => s.toggleNodeStar);
  const setBoardCover = useCanvasStore((s) => s.setBoardCover);
  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const deleteNodeVersion = useCanvasStore((s) => s.deleteNodeVersion);
  const runAnnotatedEdit = useCanvasStore((s) => s.runAnnotatedEdit);
  const cancelJob = useCanvasStore((s) => s.cancelJob);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const pushToast = useCanvasStore((s) => s.pushToast);
  const providers = useCanvasStore((s) => s.providers);
  const config = useCanvasStore((s) => s.config);
  const jobs = useCanvasStore((s) => s.jobs);

  // Read live node versions from store so edits executed inside Lightbox immediately reflect new versions!
  const liveNode = useCanvasStore((s) =>
    s.lightbox ? s.nodes.find((n) => n.id === s.lightbox?.nodeId) || null : null
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const mediaFrameRef = useRef<HTMLDivElement | null>(null);
  const annotCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const [selectedVerId, setSelectedVerId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);

  // Before/After split-axis comparison state (auto-enabled for Skill / annotation-edited versions)
  const [compareEnabled, setCompareEnabled] = useState(true);
  const [splitPct, setSplitPct] = useState(50);
  const [isScrubbingAxis, setIsScrubbingAxis] = useState(false);

  // Fullscreen pan & zoom transform (relative to viewport center)
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [smoothTransform, setSmoothTransform] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);

  // Visual annotation & inline studio composer state
  const [tool, setTool] = useState<LightboxToolMode>('view');
  const [brushSize, setBrushSize] = useState<AnnotationBrushSizeKey>('md');
  const [strokes, setStrokes] = useState<AnnotationStroke[]>([]);
  const [activeStroke, setActiveStroke] = useState<AnnotationStroke | null>(null);
  const [promptText, setPromptText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [activeEditJobId, setActiveEditJobId] = useState<string | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [selectedProviderId, setSelectedProviderId] = useState<string>('');
  const [selectedModelId, setSelectedModelId] = useState<string>('');
  const [canvasPixelSize, setCanvasPixelSize] = useState({ w: 0, h: 0 });

  const transformRef = useRef({ scale: 1, x: 0, y: 0 });
  transformRef.current = { scale, x: offset.x, y: offset.y };

  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    originX: number;
    originY: number;
    moved: boolean;
    startedOnBackdrop: boolean;
  } | null>(null);

  const drawRef = useRef<{
    pointerId: number;
    stroke: AnnotationStroke;
  } | null>(null);

  const axisDragRef = useRef<number | null>(null);
  const lastHandledJobRef = useRef<string | null>(null);

  const resetView = useCallback((animate = false) => {
    setSmoothTransform(animate);
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, []);

  const zoomAtPoint = useCallback(
    (nextScaleRaw: number, clientX?: number, clientY?: number, animate = false) => {
      const cur = transformRef.current;
      const nextScale = clampScale(nextScaleRaw);
      if (Math.abs(nextScale - cur.scale) < 0.0001) return;
      setSmoothTransform(animate);

      const stage = stageRef.current;
      if (stage && typeof clientX === 'number' && typeof clientY === 'number') {
        const rect = stage.getBoundingClientRect();
        const mx = clientX - (rect.left + rect.width * 0.5);
        const my = clientY - (rect.top + rect.height * 0.5);
        const ratio = nextScale / cur.scale;
        const nx = mx - (mx - cur.x) * ratio;
        const ny = my - (my - cur.y) * ratio;
        setScale(nextScale);
        setOffset({ x: nx, y: ny });
      } else {
        const ratio = nextScale / cur.scale;
        setScale(nextScale);
        setOffset({ x: cur.x * ratio, y: cur.y * ratio });
      }
    },
    []
  );

  // Connected image-generation providers & resolved model selection
  const imageGenProviders = useMemo(
    () => providers.filter((p) => p.connected && p.installed && p.capabilities.imageGen),
    [providers]
  );

  const defaultGen = useMemo(
    () =>
      resolveDefaultProvider(
        providers,
        'imageGen',
        (liveNode?.type === 'generate' ? liveNode.data.provider : null) || config?.defaultProvider,
        (liveNode?.type === 'generate' ? liveNode.data.model : null) || config?.defaultModel
      ),
    [providers, liveNode, config?.defaultProvider, config?.defaultModel]
  );

  const effectiveProviderId = selectedProviderId || defaultGen.provider || '';
  const effectiveModelId = selectedModelId || defaultGen.model || '';

  const effectiveModelLabel = useMemo(() => {
    const prov = imageGenProviders.find((p) => p.id === effectiveProviderId);
    if (!prov) return imageGenProviders.length > 0 ? imageGenProviders[0].shortName : '未接入 CLI';
    const mod = prov.models.find((m) => m.id === effectiveModelId);
    return mod?.label || effectiveModelId || prov.shortName;
  }, [imageGenProviders, effectiveProviderId, effectiveModelId]);

  // Reset state whenever opening a different node/version/image in Lightbox
  useEffect(() => {
    setSelectedVerId(lightbox?.activeVersionId || null);
    setPromptOpen(false);
    setCompareEnabled(true);
    setSplitPct(50);
    setTool('view');
    setStrokes([]);
    setActiveStroke(null);
    setPromptText('');
    setSubmitting(false);
    setActiveEditJobId(null);
    setModelMenuOpen(false);
    setSelectedProviderId('');
    setSelectedModelId('');
    lastHandledJobRef.current = null;
    resetView();
  }, [lightbox?.nodeId, lightbox?.activeVersionId, lightbox?.singleUrl, resetView]);

  // Live versions list (prefers store liveNode so new versions appear without closing Lightbox)
  const versions: GeneratedVersion[] = useMemo(() => {
    if (liveNode && liveNode.type === 'generate' && Array.isArray(liveNode.data.versions)) {
      return liveNode.data.versions;
    }
    return lightbox?.versions || [];
  }, [liveNode, lightbox?.versions]);

  const liveActiveId =
    liveNode && liveNode.type === 'generate'
      ? liveNode.data.activeVersionId
      : lightbox?.activeVersionId;

  const activeId = selectedVerId || liveActiveId || versions[versions.length - 1]?.id;
  const activeVersionIndex = useMemo(() => {
    if (versions.length === 0) return -1;
    const idx = versions.findIndex((v) => v.id === activeId);
    return idx >= 0 ? idx : versions.length - 1;
  }, [versions, activeId]);
  const activeVersion = activeVersionIndex >= 0 ? versions[activeVersionIndex] : null;
  const activeVersionNumber = activeVersion
    ? getVersionNumber(activeVersion, activeVersionIndex)
    : null;
  const canDeleteCurrentVersion = Boolean(
    liveNode?.type === 'generate' && activeVersion && versions.length > 1
  );
  const displayUrl =
    activeVersion?.url ||
    (liveNode && liveNode.type === 'image' ? liveNode.data.url : null) ||
    lightbox?.singleUrl;

  const canStarCurrent = Boolean(
    displayUrl &&
      ((liveNode?.type === 'generate' && activeVersion) ||
        (liveNode?.type === 'image' && liveNode.data.url))
  );
  const currentCoverFile =
    liveNode?.type === 'generate'
      ? activeVersion?.file || activeVersion?.assetId || null
      : liveNode?.type === 'image'
        ? liveNode.data.assetId || null
        : null;
  const isCurrentBoardCover = Boolean(
    currentCoverFile && activeBoard?.coverFile && activeBoard.coverFile === currentCoverFile
  );
  const isCurrentStarred = Boolean(
    liveNode?.type === 'generate'
      ? activeVersion?.starred
      : liveNode?.type === 'image'
        ? liveNode.data.starred
        : false
  );

  const skillMeta = activeVersion?.skillMeta || null;
  const beforeUrl =
    skillMeta?.sourceUrl && displayUrl && skillMeta.sourceUrl !== displayUrl
      ? skillMeta.sourceUrl
      : null;
  const hasCompare = Boolean(beforeUrl && displayUrl);
  const isDrawingTool = tool === 'annotate';
  // Temporarily hide split-compare while actively drawing or holding unsent strokes so user sees target cleanly
  const showSplitCompare = hasCompare && compareEnabled && !isDrawingTool && strokes.length === 0;

  // Watch live job status for this Lightbox edit (or any running job on this node)
  const activeJob = useMemo(() => {
    if (activeEditJobId && jobs[activeEditJobId]) {
      return jobs[activeEditJobId];
    }
    if (!lightbox?.nodeId) return null;
    const nodeJobs = Object.values(jobs).filter(
      (j) => j.nodeId === lightbox.nodeId && (j.status === 'queued' || j.status === 'running')
    );
    return nodeJobs[nodeJobs.length - 1] || null;
  }, [activeEditJobId, jobs, lightbox?.nodeId]);

  const isBusy = Boolean(
    submitting || (activeJob && (activeJob.status === 'queued' || activeJob.status === 'running'))
  );

  // Elapsed timer while generating inside Lightbox
  useEffect(() => {
    if (!isBusy) {
      setElapsedSec(0);
      return;
    }
    const startMs = activeJob?.startedAt
      ? new Date(activeJob.startedAt).getTime()
      : activeJob?.createdAt
        ? new Date(activeJob.createdAt).getTime()
        : Date.now();
    const tick = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - startMs) / 1000)));
    tick();
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [isBusy, activeJob?.id, activeJob?.startedAt, activeJob?.createdAt]);

  // React to completion / failure of the Lightbox edit job
  useEffect(() => {
    if (!activeEditJobId) return;
    const job = jobs[activeEditJobId];
    if (!job || lastHandledJobRef.current === `${job.id}:${job.status}`) return;

    if (job.status === 'succeeded') {
      lastHandledJobRef.current = `${job.id}:${job.status}`;
      setActiveEditJobId(null);
      setSubmitting(false);
      setStrokes([]);
      setActiveStroke(null);
      setTool('view');
      setPromptText('');
      if (job.versionId) {
        setSelectedVerId(job.versionId);
      }
      setCompareEnabled(true);
      setSplitPct(50);
      pushToast('success', '精修完成，可左右拖动中轴线对比改前与改后');
    } else if (job.status === 'failed') {
      lastHandledJobRef.current = `${job.id}:${job.status}`;
      setActiveEditJobId(null);
      setSubmitting(false);
      // Keep strokes + promptText intact so user never loses their drawing!
      pushToast('error', job.error || '标注精修失败，已保留标注与描述以便重试');
    } else if (job.status === 'cancelled') {
      lastHandledJobRef.current = `${job.id}:${job.status}`;
      setActiveEditJobId(null);
      setSubmitting(false);
    }
  }, [activeEditJobId, jobs, pushToast]);

  // Whenever switching versions inside lightbox, reset split line to center & clear stale strokes
  useEffect(() => {
    setStrokes([]);
    setActiveStroke(null);
    if (hasCompare) {
      setCompareEnabled(true);
      setSplitPct(50);
    }
  }, [activeVersion?.id, hasCompare]);

  // Keep annotation canvas pixel buffer synced to media frame natural display box
  useEffect(() => {
    if (!lightbox) return;
    const frame = mediaFrameRef.current;
    if (!frame) return;

    const syncSize = () => {
      const w = Math.max(1, Math.round(frame.offsetWidth));
      const h = Math.max(1, Math.round(frame.offsetHeight));
      setCanvasPixelSize((prev) => (prev.w === w && prev.h === h ? prev : { w, h }));
    };

    syncSize();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(syncSize);
      ro.observe(frame);
      return () => ro.disconnect();
    }
    return undefined;
  }, [lightbox, displayUrl, showSplitCompare]);

  // Repaint annotation canvas whenever strokes, activeStroke, or frame dimensions change
  useEffect(() => {
    const canvas = annotCanvasRef.current;
    if (!canvas || canvasPixelSize.w <= 0 || canvasPixelSize.h <= 0) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(canvasPixelSize.w * dpr);
    const targetH = Math.round(canvasPixelSize.h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, targetW, targetH);
    const allStrokes = activeStroke ? [...strokes, activeStroke] : strokes;
    if (allStrokes.length > 0) {
      renderAnnotationStrokesToCtx(ctx, allStrokes, targetW, targetH);
    }
  }, [strokes, activeStroke, canvasPixelSize]);

  // Single-line composer input needs no vertical auto-resize effect

  // Non-passive wheel listener for smooth pointer-anchored zoom (blocks background ReactFlow scroll)
  useEffect(() => {
    if (!lightbox) return;
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      if (
        (e.target as HTMLElement | null)?.closest(
          '.nc-lightbox-prompt-pop, .nc-lb-composer, .nc-lb-model-menu'
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const sensitivity = e.ctrlKey ? 0.01 : 0.0022;
      const factor = Math.exp(-e.deltaY * sensitivity);
      zoomAtPoint(transformRef.current.scale * factor, e.clientX, e.clientY);
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [lightbox, zoomAtPoint]);

  // Keyboard shortcuts (strictly skips editing controls so typing is never intercepted!)
  useEffect(() => {
    if (!lightbox) return;

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (useCanvasStore.getState().settingsOpen) return;
      const inInput = isInputFocused(e.target);

      if (e.code === 'Space' && !inInput) {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (modelMenuOpen) {
          setModelMenuOpen(false);
        } else if (promptOpen) {
          setPromptOpen(false);
        } else if (inInput) {
          (e.target as HTMLElement).blur();
        } else if (tool !== 'view') {
          setTool('view');
        } else {
          closeLightbox();
        }
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z' && !inInput && strokes.length > 0) {
        e.preventDefault();
        setStrokes((prev) => prev.slice(0, -1));
        return;
      }

      if (inInput) return;

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomAtPoint(transformRef.current.scale * 1.25, undefined, undefined, true);
        return;
      }
      if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAtPoint(transformRef.current.scale / 1.25, undefined, undefined, true);
        return;
      }
      if (e.key === '0') {
        e.preventDefault();
        resetView(true);
        if (showSplitCompare) setSplitPct(50);
        return;
      }
      if (showSplitCompare && (e.key === '[' || e.key === ']')) {
        e.preventDefault();
        setSplitPct((cur) => clampPct(cur + (e.key === ']' ? 5 : -5)));
        return;
      }
      if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && versions.length > 1) {
        e.preventDefault();
        const curIdx = versions.findIndex((v) => v.id === activeVersion?.id);
        if (curIdx < 0) return;
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const next = versions[(curIdx + delta + versions.length) % versions.length];
        if (next) {
          setSelectedVerId(next.id);
          updateNodeData(lightbox.nodeId, { activeVersionId: next.id });
          resetView();
        }
      }
    };

    const onKeyUp = (e: globalThis.KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    const onBlur = () => setSpacePressed(false);

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    lightbox,
    modelMenuOpen,
    promptOpen,
    tool,
    strokes.length,
    showSplitCompare,
    closeLightbox,
    zoomAtPoint,
    resetView,
    versions,
    activeVersion?.id,
    updateNodeData,
  ]);

  if (!lightbox) return null;

  const hasStrokes = strokes.length > 0;
  const annotationSummaryMode: 'none' | 'annotate' = hasStrokes ? 'annotate' : 'none';
  const canSend = !isBusy && Boolean(displayUrl) && promptText.trim().length > 0;

  const updateSplitFromClientX = (clientX: number) => {
    const frame = mediaFrameRef.current;
    if (!frame) return;
    const rect = frame.getBoundingClientRect();
    if (rect.width <= 0) return;
    const pct = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(clampPct(pct));
  };

  const handleAxisPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    axisDragRef.current = e.pointerId;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbingAxis(true);
    updateSplitFromClientX(e.clientX);
  };

  const handleAxisPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (axisDragRef.current !== e.pointerId) return;
    e.stopPropagation();
    updateSplitFromClientX(e.clientX);
  };

  const handleAxisPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (axisDragRef.current !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    axisDragRef.current = null;
    setIsScrubbingAxis(false);
  };

  const getNormalizedPoint = (clientX: number, clientY: number): [number, number] | null => {
    const canvas = annotCanvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const nx = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const ny = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
    return [nx, ny];
  };

  const handleAnnotPointerDown = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingTool || spacePressed || e.button !== 0 || isBusy) return;
    e.stopPropagation();
    e.preventDefault();
    const pt = getNormalizedPoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const preset = ANNOTATION_BRUSH_PRESETS[brushSize];
    const stroke: AnnotationStroke = {
      id: `st-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      mode: 'annotate',
      widthNorm: preset.annotateNorm,
      points: [pt],
    };
    drawRef.current = { pointerId: e.pointerId, stroke };
    setActiveStroke(stroke);
  };

  const handleAnnotPointerMove = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = drawRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const nativeEv = e.nativeEvent as PointerEvent;
    const samples =
      typeof nativeEv.getCoalescedEvents === 'function'
        ? nativeEv.getCoalescedEvents()
        : [nativeEv];
    const list = samples.length > 0 ? samples : [nativeEv];
    let added = false;
    for (const ev of list) {
      const pt = getNormalizedPoint(ev.clientX, ev.clientY);
      if (!pt) continue;
      const prev = active.stroke.points[active.stroke.points.length - 1];
      if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) >= 0.002) {
        active.stroke.points.push(pt);
        added = true;
      }
    }
    if (added) {
      setActiveStroke({ ...active.stroke, points: [...active.stroke.points] });
    }
  };

  const handleAnnotPointerUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    const active = drawRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const finished = active.stroke;
    drawRef.current = null;
    setActiveStroke(null);
    if (finished.points.length >= 1) {
      setStrokes((prev) => [...prev, finished]);
    }
  };

  const handleCopyPrompt = async () => {
    if (!activeVersion?.promptSnapshot) return;
    try {
      await navigator.clipboard.writeText(activeVersion.promptSnapshot);
      pushToast('success', '已复制本次生图使用的完整提示词');
    } catch {
      pushToast('error', '复制失败');
    }
  };

  const handleSaveImage = async () => {
    if (!displayUrl || saving) return;
    setSaving(true);
    try {
      const filename = buildExportFilename(lightbox.title, displayUrl);
      const res = await desktopClient.saveImage(displayUrl, filename);
      if (res.canceled) return;
      if (!res.saved) {
        pushToast('error', res.error || '保存图片失败，请重试');
        return;
      }
      pushToast('success', res.filePath ? '已保存图片到本地' : '已开始下载图片');
    } catch (err) {
      pushToast('error', `保存图片失败：${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSaving(false);
    }
  };

  const handleSendEdit = async () => {
    if (!canSend || !displayUrl) return;
    if (imageGenProviders.length === 0) {
      setSettingsOpen(true);
      pushToast('info', '请先在设置中一键接入一个支持生图的本地 CLI');
      return;
    }

    setSubmitting(true);
    setModelMenuOpen(false);
    try {
      let annotatedImageBase64: string | null = null;
      let annotationsMeta: {
        count: number;
        regions: Array<{ x: number; y: number; w: number; h: number; mode: 'annotate' | 'erase' }>;
        strokes: Array<{ mode: 'annotate' | 'erase'; widthNorm: number; points: Array<[number, number]> }>;
      } | null = null;

      if (strokes.length > 0) {
        const composed = await composeAnnotatedGuidePng(displayUrl, strokes);
        annotatedImageBase64 = composed.dataUrl;
        annotationsMeta = {
          count: strokes.length,
          regions: composed.regions,
          strokes: compactStrokesForPayload(strokes),
        };
      }

      const sourceAssetId =
        activeVersion?.assetId ||
        (liveNode && liveNode.type === 'image' ? liveNode.data.assetId : null) ||
        null;

      const job = await runAnnotatedEdit({
        nodeId: lightbox.nodeId,
        sourceAssetId,
        sourceVersionId: activeVersion?.id || null,
        prompt: promptText.trim(),
        annotatedImageBase64,
        annotationMode: annotationSummaryMode,
        annotationsMeta,
        provider: effectiveProviderId || null,
        model: effectiveModelId || null,
      });

      if (job) {
        setActiveEditJobId(job.id);
      } else {
        setSubmitting(false);
      }
    } catch (err) {
      setSubmitting(false);
      pushToast('error', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelEdit = () => {
    if (activeJob?.id) {
      void cancelJob(activeJob.id);
    }
    setSubmitting(false);
    setActiveEditJobId(null);
  };

  const handleComposerKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      void handleSendEdit();
    }
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('.nc-lightbox-hud') || target?.closest('.nc-compare-axis')) return;
    if (modelMenuOpen) setModelMenuOpen(false);

    // If drawing tool is active on image and Space/middle-click is not held, canvas handles drawing
    if (isDrawingTool && !spacePressed && e.button === 0 && target?.closest('.nc-lb-annot-canvas')) {
      return;
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    const cur = transformRef.current;
    const onImageArea = Boolean(
      target?.tagName === 'IMG' ||
        target?.closest('.nc-lightbox-media-frame') ||
        target?.closest('.nc-lb-annot-canvas')
    );
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: cur.x,
      originY: cur.y,
      moved: false,
      startedOnBackdrop: !onImageArea,
    };
    setSmoothTransform(false);
    setIsDragging(true);
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.moved && Math.hypot(dx, dy) > 3) {
      drag.moved = true;
    }
    if (drag.moved) {
      setOffset({ x: drag.originX + dx, y: drag.originY + dy });
    }
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore if already released
    }
    dragRef.current = null;
    setIsDragging(false);

    if (!drag.moved && drag.startedOnBackdrop) {
      if (promptOpen) {
        setPromptOpen(false);
      } else if (!isDrawingTool && strokes.length === 0 && !isBusy) {
        closeLightbox();
      }
    }
  };

  const handleImageDoubleClick = (e: React.MouseEvent<HTMLElement>) => {
    if (isDrawingTool) return;
    e.stopPropagation();
    if (
      Math.abs(transformRef.current.scale - 1) > 0.08 ||
      Math.abs(transformRef.current.x) > 4 ||
      Math.abs(transformRef.current.y) > 4
    ) {
      resetView(true);
    } else {
      zoomAtPoint(2.2, e.clientX, e.clientY, true);
    }
  };

  const toggleAnnotate = () => {
    setTool((cur) => {
      const target = cur === 'annotate' ? 'view' : 'annotate';
      if (target !== 'view') {
        setPromptOpen(false);
      }
      return target;
    });
  };

  const zoomPercent = Math.round(scale * 100);
  const isTransformed = zoomPercent !== 100 || Math.abs(offset.x) > 2 || Math.abs(offset.y) > 2;
  const inverseHandleScale = Math.min(2.2, Math.max(0.45, 1 / Math.max(0.25, scale)));

  const composerPlaceholder =
    tool === 'annotate' || hasStrokes
      ? '说明对标注区域的操作，如：去掉画圈区域的内容 / 擦除水印…'
      : '输入修改需求，如：面部再稍微提亮一点，保留原图肤色…';

  return (
    <div
      ref={stageRef}
      className={`nc-lightbox-stage ${isDragging ? 'is-dragging' : ''} ${
        isScrubbingAxis ? 'is-scrubbing' : ''
      } ${isDrawingTool && !spacePressed ? 'is-annotating' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={lightbox.title || '图片全屏预览'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* Fullscreen interactive image canvas + 1:1 aligned annotation canvas */}
      <div className="nc-lightbox-viewport">
        {displayUrl ? (
          <div
            ref={mediaFrameRef}
            className={`nc-lightbox-media-frame ${
              showSplitCompare ? 'nc-lightbox-compare-frame' : ''
            } ${smoothTransform && !isDragging ? 'is-smooth' : ''}`}
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            }}
            onDoubleClick={handleImageDoubleClick}
            data-compare-active={showSplitCompare ? 'true' : undefined}
          >
            {showSplitCompare && beforeUrl ? (
              <>
                <img
                  src={displayUrl}
                  alt={`${lightbox.title || '图片'}（编辑后）`}
                  className="nc-lightbox-img nc-compare-img-after"
                  draggable={false}
                />
                <img
                  src={beforeUrl}
                  alt={`${lightbox.title || '图片'}（编辑前原图）`}
                  className="nc-compare-img-before"
                  draggable={false}
                  style={{
                    clipPath: `inset(0 ${100 - splitPct}% 0 0)`,
                  }}
                />
                <span
                  className="nc-compare-label nc-compare-label-left nc-glass"
                  style={{
                    opacity: splitPct > 12 ? 1 : 0,
                    transform: `scale(${inverseHandleScale})`,
                    transformOrigin: 'top left',
                  }}
                >
                  修改前 · 原图
                </span>
                <span
                  className="nc-compare-label nc-compare-label-right nc-glass"
                  style={{
                    opacity: splitPct < 88 ? 1 : 0,
                    transform: `scale(${inverseHandleScale})`,
                    transformOrigin: 'top right',
                  }}
                >
                  修改后 · {skillMeta?.skillName || '精修'}
                </span>
                <div
                  className={`nc-compare-axis ${isScrubbingAxis ? 'is-active' : ''}`}
                  style={{ left: `${splitPct}%` }}
                  role="slider"
                  aria-label="左右拖动对比修改前后效果"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={Math.round(splitPct)}
                  tabIndex={0}
                  onPointerDown={handleAxisPointerDown}
                  onPointerMove={handleAxisPointerMove}
                  onPointerUp={handleAxisPointerUp}
                  onPointerCancel={handleAxisPointerUp}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setSplitPct(50);
                  }}
                >
                  <div className="nc-compare-line" />
                  <div
                    className="nc-compare-knob nc-glass"
                    style={{
                      transform: `translate(-50%, -50%) scale(${inverseHandleScale})`,
                    }}
                  >
                    <MoveHorizontal size={14} strokeWidth={2.1} />
                  </div>
                </div>
              </>
            ) : (
              <img
                src={displayUrl}
                alt={lightbox.title || '图片预览'}
                className="nc-lightbox-img"
                draggable={false}
                onLoad={() => {
                  const frame = mediaFrameRef.current;
                  if (frame) {
                    setCanvasPixelSize({
                      w: Math.max(1, Math.round(frame.offsetWidth)),
                      h: Math.max(1, Math.round(frame.offsetHeight)),
                    });
                  }
                }}
              />
            )}

            {/* 1:1 Image-Aligned Annotation Canvas Overlay */}
            <canvas
              ref={annotCanvasRef}
              className={`nc-lb-annot-canvas ${
                isDrawingTool && !spacePressed && !isBusy ? 'is-interactive' : ''
              }`}
              data-testid="lightbox-annotation-canvas"
              onPointerDown={handleAnnotPointerDown}
              onPointerMove={handleAnnotPointerMove}
              onPointerUp={handleAnnotPointerUp}
              onPointerCancel={handleAnnotPointerUp}
            />

            {/* Live generating veil directly on the image frame */}
            {isBusy && (
              <div className="nc-lb-generating-veil" role="status" aria-live="polite">
                <div
                  className="nc-lb-generating-pill nc-glass"
                  style={{ transform: `scale(${inverseHandleScale})` }}
                >
                  <Loader2 size={15} className="nc-spin" />
                  <span>{hasStrokes ? '正在按标注生成' : '图片生成中'}</span>
                  <span className="nc-lb-generating-timer">{elapsedSec}s</span>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="nc-muted">暂无图片</div>
        )}
      </div>

      {/* Unified single-row top bar: symmetric left/right alignment matching main canvas HUD */}
      <div className="nc-lightbox-hud nc-lightbox-top-bar">
        <div className="nc-lightbox-info-pill nc-glass">
          <span className="nc-lightbox-title">{lightbox.title || '图片预览'}</span>

          {versions.length > 1 && (
            <>
              <span className="nc-lightbox-sep" aria-hidden="true" />
              <div className="nc-lb-inline-versions" role="tablist" aria-label="图片版本">
                {versions.map((v, idx) => {
                  const verNum = getVersionNumber(v, idx);
                  return (
                    <button
                      key={v.id}
                      type="button"
                      role="tab"
                      aria-selected={activeVersion?.id === v.id}
                      className={`nc-lightbox-ver-pill ${activeVersion?.id === v.id ? 'is-active' : ''}`}
                      data-lightbox-version-num={verNum}
                      onClick={() => {
                        setSelectedVerId(v.id);
                        updateNodeData(lightbox.nodeId, { activeVersionId: v.id });
                        resetView();
                      }}
                    >
                      v{verNum}
                      {v.skillMeta ? ' ✦' : ''}
                      {v.starred && (
                        <Star
                          size={10}
                          fill="currentColor"
                          className="nc-lb-ver-star"
                          aria-label="已星标"
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>

        <div className="nc-lb-top-right-wrap">
          <div className="nc-lb-top-actions nc-glass">
            {canStarCurrent && lightbox?.nodeId && (
              <button
                type="button"
                className={`nc-lightbox-pill-btn nc-lb-star-btn ${isCurrentStarred ? 'is-starred' : ''}`}
                data-action="lightbox-toggle-star"
                data-starred={isCurrentStarred ? 'true' : 'false'}
                aria-pressed={isCurrentStarred}
                onClick={() => toggleNodeStar(lightbox.nodeId, activeVersion?.id || null)}
                title={
                  versions.length > 1
                    ? isCurrentStarred
                      ? '取消当前版本星标'
                      : '星标当前版本'
                    : isCurrentStarred
                      ? '取消星标'
                      : '星标收藏'
                }
              >
                <Star size={13} fill={isCurrentStarred ? 'currentColor' : 'none'} />
                {isCurrentStarred ? '已星标' : '星标'}
              </button>
            )}
            {currentCoverFile && (
              <button
                type="button"
                className={`nc-lightbox-pill-btn ${isCurrentBoardCover ? 'is-active' : ''}`}
                data-action="lightbox-set-board-cover"
                aria-pressed={isCurrentBoardCover}
                onClick={() => void setBoardCover(currentCoverFile)}
                title={isCurrentBoardCover ? '当前已是此画板封面' : '设为当前画板封面'}
              >
                <Bookmark size={13} fill={isCurrentBoardCover ? 'currentColor' : 'none'} />
                {isCurrentBoardCover ? '当前封面' : '画板封面'}
              </button>
            )}
            {hasCompare && (
              <button
                type="button"
                className={`nc-lightbox-pill-btn ${showSplitCompare ? 'is-active' : ''}`}
                data-action="toggle-compare"
                onClick={() => {
                  if (isDrawingTool) setTool('view');
                  setCompareEnabled((v) => !v);
                }}
                title="切换左右中轴线前后对比（快捷键 [ / ] 微调）"
              >
                <Columns2 size={13} /> {showSplitCompare ? '对比中' : '前后对比'}
              </button>
            )}
            {activeVersion?.promptSnapshot && (
              <button
                type="button"
                className={`nc-lightbox-pill-btn ${promptOpen ? 'is-active' : ''}`}
                onClick={() => setPromptOpen((v) => !v)}
                title="查看本次生图提示词"
              >
                <FileText size={13} /> 提示词
              </button>
            )}
            {displayUrl && (
              <button
                type="button"
                className="nc-lightbox-pill-btn"
                disabled={saving}
                onClick={() => void handleSaveImage()}
                title="保存原图到本地"
              >
                {saving ? <Loader2 size={13} className="nc-spin" /> : <Download size={13} />}
                {saving ? '保存中…' : '下载'}
              </button>
            )}
            {canDeleteCurrentVersion && activeVersion && lightbox?.nodeId && (
              <button
                type="button"
                className="nc-lightbox-pill-btn nc-lb-delete-ver-btn"
                data-action="lightbox-delete-version"
                disabled={isBusy}
                onClick={() => {
                  const res = deleteNodeVersion(lightbox.nodeId, activeVersion.id);
                  if (res.deleted) {
                    setSelectedVerId(res.nextVersionId);
                    setStrokes([]);
                    setActiveStroke(null);
                    setPromptOpen(false);
                    resetView();
                  }
                }}
                title={`删除当前版本 v${activeVersionNumber}（其余版本序号保持不变）`}
              >
                <Trash2 size={13} /> 删除 v{activeVersionNumber}
              </button>
            )}
            <span className="nc-lightbox-sep" aria-hidden="true" />
            <button
              type="button"
              className="nc-lightbox-icon-btn"
              onClick={closeLightbox}
              aria-label="关闭全屏预览"
              title="关闭 (Esc)"
            >
              <X size={14} />
            </button>
          </div>

          {promptOpen && activeVersion?.promptSnapshot && (
            <div className="nc-lightbox-prompt-pop nc-lb-prompt-top-pop nc-glass">
              <div className="nc-lightbox-prompt-head">
                <span>生图提示词</span>
                <button
                  type="button"
                  className="nc-lightbox-pill-btn"
                  onClick={() => void handleCopyPrompt()}
                >
                  <Copy size={11} /> 复制
                </button>
              </div>
              <div className="nc-lightbox-prompt-body">{activeVersion.promptSnapshot}</div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Floating Studio Dock: Tool Capsule (Annotate + Zoom) + Rounded Direct-Edit Composer */}
      <div className="nc-lightbox-hud nc-lightbox-bottom nc-lb-studio-bottom">
        {/* Tier 1: Uniform-Inset Tool Capsule (Annotate + Zoom Controls) */}
        <div className="nc-lb-tool-capsule nc-glass" role="toolbar" aria-label="图片标注与缩放工具">
          <button
            type="button"
            className={`nc-lb-tool-btn ${tool === 'annotate' ? 'is-active' : ''}`}
            data-action="toggle-annotate"
            aria-pressed={tool === 'annotate'}
            onClick={toggleAnnotate}
            title="在图片上画圈或任意标注，再通过下方对话框说明修改或擦除需求"
          >
            <PenLine size={13.5} />
            <span>标注</span>
          </button>

          {(isDrawingTool || hasStrokes) && (
            <>
              <span className="nc-lightbox-sep" aria-hidden="true" />
              <div className="nc-lb-brush-sizes" role="group" aria-label="笔刷粗细">
                {(['sm', 'md', 'lg'] as AnnotationBrushSizeKey[]).map((key) => (
                  <button
                    key={key}
                    type="button"
                    className={`nc-lb-size-btn ${brushSize === key ? 'is-active' : ''}`}
                    data-brush-size={key}
                    onClick={() => setBrushSize(key)}
                    title={`笔触：${ANNOTATION_BRUSH_PRESETS[key].label}`}
                  >
                    <span
                      className="nc-lb-size-dot"
                      style={{
                        width: ANNOTATION_BRUSH_PRESETS[key].dotPx,
                        height: ANNOTATION_BRUSH_PRESETS[key].dotPx,
                      }}
                    />
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="nc-lightbox-icon-btn"
                data-action="undo-annotation"
                disabled={!hasStrokes || isBusy}
                onClick={() => setStrokes((prev) => prev.slice(0, -1))}
                title="撤销上一笔 (⌘Z)"
                aria-label="撤销上一笔"
              >
                <Undo2 size={13} />
              </button>
              <button
                type="button"
                className="nc-lightbox-icon-btn"
                data-action="clear-annotation"
                disabled={!hasStrokes || isBusy}
                onClick={() => setStrokes([])}
                title="清空全部标注"
                aria-label="清空全部标注"
              >
                <Trash2 size={13} />
              </button>
            </>
          )}

          <span className="nc-lightbox-sep" aria-hidden="true" />

          <div className="nc-lightbox-zoom-group" role="group" aria-label="缩放控制">
            <button
              type="button"
              className="nc-lightbox-icon-btn"
              aria-label="缩小"
              title="缩小 (-)"
              onClick={() => zoomAtPoint(transformRef.current.scale / 1.25, undefined, undefined, true)}
            >
              <Minus size={13} />
            </button>
            <button
              type="button"
              className="nc-lightbox-zoom-readout"
              aria-label="重置缩放"
              title="点击恢复适应屏幕 (0)"
              onClick={() => {
                resetView(true);
                if (showSplitCompare) setSplitPct(50);
              }}
            >
              {zoomPercent}%
            </button>
            <button
              type="button"
              className="nc-lightbox-icon-btn"
              aria-label="放大"
              title="放大 (+)"
              onClick={() => zoomAtPoint(transformRef.current.scale * 1.25, undefined, undefined, true)}
            >
              <Plus size={13} />
            </button>
            {isTransformed && (
              <button
                type="button"
                className="nc-lightbox-icon-btn"
                aria-label="适应屏幕"
                title="恢复居中适应 (0)"
                onClick={() => resetView(true)}
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>
        </div>

        {/* Tier 2: Compact Single-Row Capsule Composer (Left: Input · Right: Model + Send) */}
        <div className={`nc-lb-composer nc-glass ${isDrawingTool ? 'is-annotating' : ''}`}>
          {hasStrokes && (
            <span className="nc-lb-annot-chip" data-testid="lightbox-annotation-badge">
              <span className="nc-lb-annot-dot" aria-hidden="true" />
              <span>已标注 {strokes.length} 笔</span>
              <button
                type="button"
                className="nc-lb-annot-chip-clear"
                onClick={() => setStrokes([])}
                aria-label="移除标注"
                title="清除标注"
              >
                <X size={11} />
              </button>
            </span>
          )}

          <input
            ref={inputRef}
            type="text"
            className="nc-lb-composer-input"
            data-testid="lightbox-composer-input"
            value={promptText}
            disabled={isBusy}
            placeholder={isBusy ? `${activeJob?.progress || '正在生图…'} (${elapsedSec}s)` : composerPlaceholder}
            onChange={(e) => setPromptText(e.target.value)}
            onKeyDown={handleComposerKeyDown}
          />

          <div className="nc-lb-composer-right">
            {/* Model Selector */}
            <div className="nc-lb-model-wrap">
              <button
                type="button"
                className="nc-lb-model-btn"
                data-action="lightbox-model-btn"
                disabled={isBusy}
                onClick={() => {
                  if (imageGenProviders.length === 0) {
                    setSettingsOpen(true);
                    return;
                  }
                  setModelMenuOpen((v) => !v);
                }}
                title="切换生图模型"
              >
                <span>{effectiveModelLabel}</span>
                <ChevronDown size={12} />
              </button>

              {modelMenuOpen && imageGenProviders.length > 0 && (
                <div className="nc-lb-model-menu nc-glass" role="menu">
                  {imageGenProviders.map((prov) => (
                    <div key={prov.id} className="nc-lb-model-group">
                      <div className="nc-lb-model-group-title">{prov.name}</div>
                      {(prov.models.length > 0
                        ? prov.models
                        : [{ id: '', label: prov.shortName }]
                      ).map((mod) => {
                        const isCurrent =
                          prov.id === effectiveProviderId && mod.id === effectiveModelId;
                        return (
                          <button
                            key={`${prov.id}:${mod.id}`}
                            type="button"
                            role="menuitem"
                            className={`nc-lb-model-option ${isCurrent ? 'is-active' : ''}`}
                            onClick={() => {
                              setSelectedProviderId(prov.id);
                              setSelectedModelId(mod.id);
                              setModelMenuOpen(false);
                            }}
                          >
                            <span>{mod.label || mod.id}</span>
                          </button>
                        );
                      })}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Primary Send / Stop Circular Button */}
            {isBusy ? (
              <button
                type="button"
                className="nc-lb-send-btn is-stop"
                data-action="lightbox-stop-edit"
                onClick={handleCancelEdit}
                aria-label="停止生成"
                title="停止生成"
              >
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button
                type="button"
                className="nc-lb-send-btn"
                data-action="lightbox-send-edit"
                disabled={!canSend}
                onClick={() => void handleSendEdit()}
                aria-label="发送标注精修"
                title={
                  hasStrokes
                    ? '发送原图 + 标注图执行生图 (Enter)'
                    : '发送精修指令 (Enter)'
                }
              >
                <ArrowUp size={16} strokeWidth={2.3} />
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
