import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Check,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Layers,
  Merge,
  PanelLeftOpen,
  RefreshCw,
  Sparkles,
  Type,
  Workflow,
} from 'lucide-react';
import { snapPosition } from '../lib/grid';
import { formatShortcut } from '../lib/shortcuts';
import { getCenterFlowPos, resolveDefaultProvider, useCanvasStore } from '../store/canvas-store';

export function Toolbar() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const runtimeCapsuleRef = useRef<HTMLDivElement | null>(null);

  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const canvasName = useCanvasStore((s) => s.canvasName);
  const nodes = useCanvasStore((s) => s.nodes);
  const providers = useCanvasStore((s) => s.providers);
  const config = useCanvasStore((s) => s.config);
  const savingState = useCanvasStore((s) => s.savingState);
  const sidebarOpen = useCanvasStore((s) => s.sidebarOpen);
  const workspaceTab = useCanvasStore((s) => s.workspaceTab);
  const boardActivities = useCanvasStore((s) => s.boardActivities);
  const unreadCompletedBoards = useCanvasStore((s) => s.unreadCompletedBoards);
  const localRuntimes = useCanvasStore((s) => s.localRuntimes);

  const toggleSidebar = useCanvasStore((s) => s.toggleSidebar);
  const setWorkspaceTab = useCanvasStore((s) => s.setWorkspaceTab);
  const addNode = useCanvasStore((s) => s.addNode);
  const mergeConnectSelected = useCanvasStore((s) => s.mergeConnectSelected);
  const matrixConnectSelected = useCanvasStore((s) => s.matrixConnectSelected);
  const autoLayout = useCanvasStore((s) => s.autoLayout);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const prepareLocalRuntime = useCanvasStore((s) => s.prepareLocalRuntime);
  const cancelLocalRuntime = useCanvasStore((s) => s.cancelLocalRuntime);

  const [runtimePopoverOpen, setRuntimePopoverOpen] = useState(false);
  const [justCompletedRuntimeId, setJustCompletedRuntimeId] = useState<string | null>(null);
  const prevRuntimeStatusesRef = useRef<Record<string, string>>({});

  useEffect(() => {
    const prev = prevRuntimeStatusesRef.current;
    let completedId: string | null = null;
    for (const rt of localRuntimes) {
      const wasActive =
        prev[rt.id] === 'downloading' ||
        prev[rt.id] === 'verifying' ||
        prev[rt.id] === 'extracting';
      if (wasActive && rt.status === 'ready') {
        completedId = rt.id;
      }
      prev[rt.id] = rt.status;
    }
    if (!completedId) return;
    setJustCompletedRuntimeId(completedId);
    const timer = window.setTimeout(() => {
      setJustCompletedRuntimeId((cur) => (cur === completedId ? null : cur));
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [localRuntimes]);

  useEffect(() => {
    if (!runtimePopoverOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (runtimeCapsuleRef.current && !runtimeCapsuleRef.current.contains(e.target as Node)) {
        setRuntimePopoverOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRuntimePopoverOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [runtimePopoverOpen]);

  const activeRuntime = useMemo(() => {
    const busy = localRuntimes.find(
      (r) =>
        r.status === 'downloading' ||
        r.status === 'verifying' ||
        r.status === 'extracting' ||
        r.status === 'error'
    );
    if (busy) return busy;
    if (justCompletedRuntimeId) {
      return (
        localRuntimes.find((r) => r.id === justCompletedRuntimeId && r.status === 'ready') || null
      );
    }
    return null;
  }, [localRuntimes, justCompletedRuntimeId]);

  const galleryCount = useMemo(() => {
    let count = 0;
    for (const n of nodes) {
      if (n.type === 'generate' && Array.isArray(n.data.versions) && n.data.versions.length > 0) {
        count += 1;
      } else if (n.type === 'image' && n.data.url) {
        count += 1;
      }
    }
    return count;
  }, [nodes]);

  const backgroundWorkingCount = useMemo(() => {
    let working = 0;
    for (const [bPath, act] of Object.entries(boardActivities || {})) {
      if (act.totalActive > 0 && bPath !== activeBoard?.path) {
        working += 1;
      }
    }
    return working;
  }, [boardActivities, activeBoard?.path]);

  const backgroundUnreadCount = useMemo(
    () => Object.keys(unreadCompletedBoards || {}).filter((p) => p !== activeBoard?.path).length,
    [unreadCompletedBoards, activeBoard?.path]
  );

  const selected = useMemo(() => nodes.filter((n) => n.selected), [nodes]);
  const selectedSourcesCount = selected.filter(
    (n) => n.type === 'prompt' || n.type === 'concat' || n.type === 'image' || n.type === 'generate'
  ).length;
  const selectedPrompts = selected.filter((n) => n.type === 'prompt' || n.type === 'concat').length;
  const selectedImages = selected.filter((n) => n.type === 'image' || n.type === 'generate').length;
  const matrixCount =
    selectedPrompts > 0 && selectedImages > 0
      ? selectedPrompts * selectedImages
      : selectedPrompts > 0
        ? selectedPrompts
        : selectedImages;

  const defaultGen = resolveDefaultProvider(
    providers,
    'imageGen',
    config?.defaultProvider,
    config?.defaultModel
  );
  const sidebarShortcut = formatShortcut(['mod', '\\']);
  const mergeShortcut = formatShortcut(['mod', 'L']);
  const layoutShortcut = formatShortcut(['alt', 'shift', 'F']);

  const spawnPosition = (offsetIdx = 0, total = 1) => {
    const base = getCenterFlowPos();
    if (total <= 1) return base;
    const startX = base.x - Math.min(total - 1, 4) * 20;
    const startY = base.y - Math.min(total - 1, 3) * 20;
    return snapPosition({
      x: startX + offsetIdx * 40,
      y: startY + (offsetIdx % 4) * 40,
    });
  };

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (let i = 0; i < files.length; i += 1) {
      await uploadImageFile(files[i], {
        position: spawnPosition(i, files.length),
        select: i === files.length - 1,
      });
    }
    e.target.value = '';
  };

  const activeBoardName = activeBoard?.name || canvasName || '画板';
  const saveTip =
    savingState === 'saving'
      ? '正在保存画板…'
      : savingState === 'error'
        ? '保存异常'
        : '已自动保存到本地画板文件夹';

  // Hide top-left title capsule completely when sidebar is open (sidebar already highlights the active board)
  const showTopLeftCapsule = !sidebarOpen;

  return (
    <>
      {/* Top-Left Minimal Capsule: Only revealed when sidebar is collapsed */}
      {showTopLeftCapsule && (
        <div className="nc-hud-top-left nc-glass" data-testid="workspace-top-left-hud">
          <button
            type="button"
            className="nc-tool-btn nc-tip nc-tip-bottom"
            data-tip={
              backgroundWorkingCount > 0
                ? `展开侧边栏 · ${backgroundWorkingCount} 个后台画板工作中 (${sidebarShortcut})`
                : backgroundUnreadCount > 0
                  ? `展开侧边栏 · ${backgroundUnreadCount} 个画板有新产出 (${sidebarShortcut})`
                  : `展开侧边栏 (${sidebarShortcut})`
            }
            onClick={toggleSidebar}
            aria-label="展开侧边栏"
            data-action="expand-sidebar"
          >
            <PanelLeftOpen size={14.5} />
            {(backgroundWorkingCount > 0 || backgroundUnreadCount > 0) && (
              <span
                className={`nc-tool-badge ${
                  backgroundWorkingCount > 0 ? 'is-working-dot' : 'is-ok-dot'
                }`}
              />
            )}
          </button>

          {workspaceTab === 'canvas' && (
            <>
              <span className="mc-hud-board-title" title={activeBoardName}>
                {activeBoardName}
              </span>

              <span
                className="nc-tip nc-tip-bottom"
                data-tip={saveTip}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 18,
                  height: 30,
                }}
              >
                <span
                  className="nc-dot"
                  style={{
                    background:
                      savingState === 'saving'
                        ? 'var(--nc-text)'
                        : savingState === 'error'
                          ? 'var(--nc-danger)'
                          : 'var(--nc-ok)',
                  }}
                />
              </span>
            </>
          )}
        </div>
      )}

      {/* Top-Center View Switcher Capsule (Strict 4px Uniform Capsule Inset) */}
      <div
        className="mc-workspace-view-tabs nc-glass"
        role="tablist"
        aria-label="工作区视图切换"
        data-testid="workspace-view-tabs"
      >
        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'canvas'}
          className={`mc-view-tab-btn ${workspaceTab === 'canvas' ? 'is-active' : ''}`}
          onClick={() => setWorkspaceTab('canvas')}
          data-tab="canvas"
        >
          <Layers size={13.5} />
          <span>画布</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={workspaceTab === 'gallery'}
          className={`mc-view-tab-btn ${workspaceTab === 'gallery' ? 'is-active' : ''}`}
          onClick={() => setWorkspaceTab('gallery')}
          data-tab="gallery"
        >
          <ImageIcon size={13.5} />
          <span>图库</span>
          {galleryCount > 0 && <span className="mc-view-tab-count">{galleryCount}</span>}
        </button>
      </div>

      {/* Top-Right Stack: Now Clean & Quiet — only shows ephemeral local runtime download capsule when active */}
      {activeRuntime && (
        <div className="nc-hud-top-right-stack">
          {(() => {
            const isBusy =
              activeRuntime.status === 'downloading' ||
              activeRuntime.status === 'verifying' ||
              activeRuntime.status === 'extracting';
            const isError = activeRuntime.status === 'error';
            const isDone = activeRuntime.status === 'ready';
            const pct = Math.max(0, Math.min(100, Math.round(activeRuntime.progress || 0)));
            const ringR = 6.2;
            const ringC = 2 * Math.PI * ringR;
            const ringOffset = ringC * (1 - pct / 100);
            const pillLabel = isError
              ? '引擎下载失败'
              : isDone
                ? '超分引擎已就绪'
                : activeRuntime.status === 'verifying'
                  ? '校验模型中'
                  : activeRuntime.status === 'extracting'
                    ? '解压引擎中'
                    : '下载超分引擎';
            return (
              <div
                className="nc-hud-runtime-capsule nc-glass"
                ref={runtimeCapsuleRef}
                data-testid="runtime-download-capsule"
                data-status={activeRuntime.status}
              >
                <button
                  type="button"
                  className={`nc-runtime-trigger ${runtimePopoverOpen ? 'is-open' : ''} ${
                    isError ? 'is-error' : isDone ? 'is-done' : ''
                  }`}
                  onClick={() => setRuntimePopoverOpen((v) => !v)}
                  aria-expanded={runtimePopoverOpen}
                  aria-label={`${pillLabel}${isBusy ? ` ${pct}%` : ''}`}
                >
                  {isError ? (
                    <AlertCircle size={14} className="nc-runtime-icon-error" />
                  ) : isDone ? (
                    <Check size={14} className="nc-runtime-icon-done" />
                  ) : (
                    <svg
                      className="nc-runtime-ring"
                      viewBox="0 0 16 16"
                      width="16"
                      height="16"
                      aria-hidden="true"
                    >
                      <circle className="nc-runtime-ring-track" cx="8" cy="8" r={ringR} />
                      <circle
                        className="nc-runtime-ring-fill"
                        cx="8"
                        cy="8"
                        r={ringR}
                        strokeDasharray={ringC}
                        strokeDashoffset={ringOffset}
                      />
                    </svg>
                  )}
                  <span className="nc-runtime-label">{pillLabel}</span>
                  {isBusy && <span className="nc-runtime-pct">{pct}%</span>}
                </button>

                {runtimePopoverOpen && (
                  <div
                    className="nc-runtime-popover nc-glass"
                    role="dialog"
                    aria-label="本地模型下载进度"
                    data-testid="runtime-download-popover"
                  >
                    <div className="nc-runtime-popover-head">
                      <span className="nc-runtime-popover-title">{activeRuntime.name}</span>
                      <span className="nc-runtime-popover-stat">
                        {isError
                          ? '异常'
                          : isDone
                            ? '已就绪'
                            : activeRuntime.totalMB > 0
                              ? `${activeRuntime.loadedMB.toFixed(1)} / ${activeRuntime.totalMB.toFixed(1)} MB · ${pct}%`
                              : `${pct}%`}
                      </span>
                    </div>

                    {!isDone && (
                      <div className="nc-runtime-bar-track" aria-hidden="true">
                        <div
                          className={`nc-runtime-bar-fill ${isError ? 'is-error' : ''}`}
                          style={{ width: `${isError ? 100 : Math.max(4, pct)}%` }}
                        />
                      </div>
                    )}

                    <p className="nc-runtime-popover-hint">
                      {isError
                        ? activeRuntime.error || '下载失败，请检查网络或代理后重试。'
                        : isDone
                          ? '本地超分引擎已缓存就绪，现在可以离线使用「高清修复」。'
                          : '请等待下载完成后再使用「高清修复」，仅需下载一次，完成后永久离线可用。'}
                    </p>

                    <div className="nc-runtime-popover-actions">
                      {isBusy && (
                        <button
                          type="button"
                          className="nc-btn nc-btn-ghost"
                          style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                          onClick={() => {
                            setRuntimePopoverOpen(false);
                            void cancelLocalRuntime(activeRuntime.id);
                          }}
                        >
                          取消下载
                        </button>
                      )}
                      {isError && (
                        <button
                          type="button"
                          className="nc-btn nc-btn-cta"
                          style={{ height: 26, padding: '0 10px', fontSize: 11.5, gap: 5 }}
                          onClick={() => void prepareLocalRuntime(activeRuntime.id)}
                        >
                          <RefreshCw size={11} /> 重试下载
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })()}
        </div>
      )}

      {/* Bottom-Center Dock (only in Canvas mode so Gallery stays unobstructed) */}
      {workspaceTab === 'canvas' && (
        <div className="nc-bottom-dock nc-glass">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept="image/png,image/jpeg,image/webp,image/gif"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileImport(e)}
          />

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            data-tip="上传图片"
            onClick={() => fileInputRef.current?.click()}
            aria-label="上传图片"
          >
            <ImagePlus size={15} />
          </button>

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            data-tip="空白图片节点 (Tab)"
            onClick={() =>
              addNode('generate', spawnPosition(), {
                provider: defaultGen.provider,
                model: defaultGen.model,
              })
            }
            aria-label="空白图片节点"
          >
            <Sparkles size={15} />
          </button>

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            data-tip="输入提示词"
            onClick={() => addNode('prompt', spawnPosition())}
            aria-label="输入提示词"
          >
            <Type size={15} />
          </button>

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            data-tip="提示词合并"
            onClick={() => addNode('concat', spawnPosition())}
            aria-label="提示词合并"
          >
            <Merge size={15} />
          </button>

          <div className="nc-divider" />

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            disabled={selectedSourcesCount < 2}
            data-tip={
              selectedSourcesCount >= 2
                ? `多图聚合 (${selectedSourcesCount}) · ${mergeShortcut}`
                : `多图聚合 (${mergeShortcut})`
            }
            onClick={mergeConnectSelected}
            aria-label="多图聚合"
          >
            <Layers size={15} />
            {selectedSourcesCount >= 2 && <span className="nc-tool-badge" />}
          </button>

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            disabled={matrixCount === 0}
            data-tip={matrixCount > 0 ? `交叉矩阵 (${matrixCount})` : '交叉矩阵'}
            onClick={matrixConnectSelected}
            aria-label="交叉矩阵"
          >
            <Workflow size={15} />
            {matrixCount > 0 && <span className="nc-tool-badge" />}
          </button>

          <button
            type="button"
            className="nc-tool-btn nc-tip"
            data-tip={`整理画布 (${layoutShortcut})`}
            onClick={autoLayout}
            aria-label="整理画布"
          >
            <LayoutGrid size={15} />
          </button>
        </div>
      )}
    </>
  );
}
