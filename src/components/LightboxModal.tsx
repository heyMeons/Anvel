import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Copy,
  Download,
  FileText,
  Loader2,
  MessageSquare,
  Minus,
  Plus,
  RotateCcw,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import { useCanvasStore } from '../store/canvas-store';

const MIN_SCALE = 0.25;
const MAX_SCALE = 8;

function clampScale(val: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, val));
}

function buildExportFilename(title?: string | null, url?: string | null): string {
  const cleaned =
    (title || 'meon-canvas')
      .replace(/[\\/:*?"<>|]+/g, '_')
      .trim() || 'meon-canvas';
  if (/\.(png|jpe?g|webp|gif)$/i.test(cleaned)) return cleaned;
  const urlExt = url?.match(/\.(png|jpe?g|webp|gif)(?:$|[?#])/i)?.[1]?.toLowerCase();
  return `${cleaned}.${urlExt || 'png'}`;
}

export function LightboxModal() {
  const lightbox = useCanvasStore((s) => s.lightbox);
  const closeLightbox = useCanvasStore((s) => s.closeLightbox);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const sendNodeToAgentChat = useCanvasStore((s) => s.sendNodeToAgentChat);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const [selectedVerId, setSelectedVerId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [promptOpen, setPromptOpen] = useState(false);

  // Fullscreen pan & zoom transform (relative to viewport center)
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [smoothTransform, setSmoothTransform] = useState(false);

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

  // Reset version selection, prompt popover, and pan/zoom whenever lightbox target changes
  useEffect(() => {
    setSelectedVerId(null);
    setPromptOpen(false);
    resetView();
  }, [lightbox?.nodeId, lightbox?.activeVersionId, lightbox?.singleUrl, resetView]);

  const versions = lightbox?.versions || [];
  const activeId = selectedVerId || lightbox?.activeVersionId || versions[versions.length - 1]?.id;
  const activeVersion = versions.find((v) => v.id === activeId) || versions[versions.length - 1] || null;
  const displayUrl = activeVersion?.url || lightbox?.singleUrl;

  // Non-passive wheel listener for smooth pointer-anchored zoom (blocks background ReactFlow scroll)
  useEffect(() => {
    if (!lightbox) return;
    const el = stageRef.current;
    if (!el) return;

    const onWheel = (e: WheelEvent) => {
      // Allow scrolling inside the expanded prompt popover without zooming the image
      if ((e.target as HTMLElement | null)?.closest('.nc-lightbox-prompt-pop')) {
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

  // Keyboard shortcuts: Esc close, +/- zoom, 0 reset, Left/Right version switch
  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (useCanvasStore.getState().settingsOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (promptOpen) {
          setPromptOpen(false);
        } else {
          closeLightbox();
        }
        return;
      }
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
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightbox, promptOpen, closeLightbox, zoomAtPoint, resetView, versions, activeVersion?.id, updateNodeData]);

  if (!lightbox) return null;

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

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('.nc-lightbox-hud')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const cur = transformRef.current;
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      originX: cur.x,
      originY: cur.y,
      moved: false,
      startedOnBackdrop: target?.tagName !== 'IMG',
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

    // Pure click on empty backdrop outside the image closes fullscreen preview
    if (!drag.moved && drag.startedOnBackdrop) {
      if (promptOpen) {
        setPromptOpen(false);
      } else {
        closeLightbox();
      }
    }
  };

  const handleImageDoubleClick = (e: React.MouseEvent<HTMLImageElement>) => {
    e.stopPropagation();
    if (Math.abs(transformRef.current.scale - 1) > 0.08 || Math.abs(transformRef.current.x) > 4 || Math.abs(transformRef.current.y) > 4) {
      resetView(true);
    } else {
      zoomAtPoint(2.2, e.clientX, e.clientY, true);
    }
  };

  const zoomPercent = Math.round(scale * 100);
  const isTransformed = zoomPercent !== 100 || Math.abs(offset.x) > 2 || Math.abs(offset.y) > 2;

  return (
    <div
      ref={stageRef}
      className={`nc-lightbox-stage ${isDragging ? 'is-dragging' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-label={lightbox.title || '图片全屏预览'}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {/* Fullscreen interactive image canvas */}
      <div className="nc-lightbox-viewport">
        {displayUrl ? (
          <img
            src={displayUrl}
            alt={lightbox.title || '图片预览'}
            className={`nc-lightbox-img ${smoothTransform && !isDragging ? 'is-smooth' : ''}`}
            draggable={false}
            style={{
              transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            }}
            onDoubleClick={handleImageDoubleClick}
          />
        ) : (
          <div className="nc-muted">暂无图片</div>
        )}
      </div>

      {/* Top centered card-glass title & model pill (clears macOS traffic lights cleanly) */}
      <div className="nc-lightbox-hud nc-lightbox-top-center">
        <div className="nc-lightbox-info-pill nc-glass">
          <span className="nc-lightbox-title">{lightbox.title || '图片预览'}</span>
          {activeVersion && (
            <>
              <span className="nc-lightbox-sep" aria-hidden="true" />
              <span className="nc-lightbox-meta">
                {activeVersion.provider} · {activeVersion.model}
              </span>
            </>
          )}
        </div>
      </div>

      {/* Top-right card-glass close pill */}
      <div className="nc-lightbox-hud nc-lightbox-top-right">
        <button
          type="button"
          className="nc-lightbox-close-pill nc-glass"
          onClick={closeLightbox}
          aria-label="关闭全屏预览"
          title="关闭 (Esc)"
        >
          <X size={15} />
        </button>
      </div>

      {/* Bottom floating card-glass controls & optional version strip / prompt preview */}
      <div className="nc-lightbox-hud nc-lightbox-bottom">
        {promptOpen && activeVersion?.promptSnapshot && (
          <div className="nc-lightbox-prompt-pop nc-glass">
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

        {versions.length > 1 && (
          <div className="nc-lightbox-versions nc-glass" role="tablist" aria-label="图片版本">
            {versions.map((v, idx) => (
              <button
                key={v.id}
                type="button"
                role="tab"
                aria-selected={activeVersion?.id === v.id}
                className={`nc-lightbox-ver-pill ${activeVersion?.id === v.id ? 'is-active' : ''}`}
                onClick={() => {
                  setSelectedVerId(v.id);
                  updateNodeData(lightbox.nodeId, { activeVersionId: v.id });
                  resetView();
                }}
              >
                v{idx + 1}
              </button>
            ))}
          </div>
        )}

        <div className="nc-lightbox-dock-bar nc-glass">
          {/* Zoom controls */}
          <div className="nc-lightbox-zoom-group">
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
              onClick={() => resetView(true)}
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

          <span className="nc-lightbox-sep" aria-hidden="true" />

          {/* Original action buttons in card-glass pill aesthetic */}
          {activeVersion?.promptSnapshot && (
            <>
              <button
                type="button"
                className={`nc-lightbox-pill-btn ${promptOpen ? 'is-active' : ''}`}
                onClick={() => setPromptOpen((v) => !v)}
                title="查看本次生图提示词"
              >
                <FileText size={13} /> 提示词
              </button>
              <button
                type="button"
                className="nc-lightbox-pill-btn"
                onClick={() => void handleCopyPrompt()}
              >
                <Copy size={13} /> 复制提示词
              </button>
            </>
          )}

          {displayUrl && (
            <button
              type="button"
              className="nc-lightbox-pill-btn"
              disabled={saving}
              onClick={() => void handleSaveImage()}
            >
              {saving ? <Loader2 size={13} className="nc-spin" /> : <Download size={13} />}
              {saving ? '保存中…' : '下载图片'}
            </button>
          )}

          <button
            type="button"
            className="nc-lightbox-pill-btn is-primary"
            onClick={() => {
              void sendNodeToAgentChat(lightbox.nodeId);
              closeLightbox();
            }}
          >
            <MessageSquare size={13} /> Agent
          </button>
        </div>
      </div>
    </div>
  );
}
