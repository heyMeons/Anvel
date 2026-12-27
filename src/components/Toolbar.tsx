import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronDown,
  Edit3,
  FolderPlus,
  FolderSync,
  ImagePlus,
  LayoutGrid,
  Layers,
  Maximize2,
  Merge,
  Minimize2,
  Moon,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Workflow,
  X,
} from 'lucide-react';
import { snapPosition } from '../lib/grid';
import { formatShortcut } from '../lib/shortcuts';
import { getCenterFlowPos, resolveDefaultProvider, useCanvasStore } from '../store/canvas-store';

export function Toolbar() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const runtimeCapsuleRef = useRef<HTMLDivElement | null>(null);

  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const siblingBoards = useCanvasStore((s) => s.siblingBoards);
  const breadcrumbs = useCanvasStore((s) => s.breadcrumbs);
  const canvasName = useCanvasStore((s) => s.canvasName);
  const nodes = useCanvasStore((s) => s.nodes);
  const providers = useCanvasStore((s) => s.providers);
  const config = useCanvasStore((s) => s.config);
  const savingState = useCanvasStore((s) => s.savingState);
  const syncingBoardFiles = useCanvasStore((s) => s.syncingBoardFiles);
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const theme = useCanvasStore((s) => s.theme);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);

  const backToFolder = useCanvasStore((s) => s.backToFolder);
  const openBoard = useCanvasStore((s) => s.openBoard);
  const createBoard = useCanvasStore((s) => s.createBoard);
  const renameCurrentBoard = useCanvasStore((s) => s.renameCurrentBoard);
  const deleteCurrentBoard = useCanvasStore((s) => s.deleteCurrentBoard);
  const syncBoardFiles = useCanvasStore((s) => s.syncBoardFiles);
  const addNode = useCanvasStore((s) => s.addNode);
  const mergeConnectSelected = useCanvasStore((s) => s.mergeConnectSelected);
  const matrixConnectSelected = useCanvasStore((s) => s.matrixConnectSelected);
  const autoLayout = useCanvasStore((s) => s.autoLayout);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const toggleSettings = useCanvasStore((s) => s.toggleSettings);
  const updateState = useCanvasStore((s) => s.updateState);
  const localRuntimes = useCanvasStore((s) => s.localRuntimes);
  const prepareLocalRuntime = useCanvasStore((s) => s.prepareLocalRuntime);
  const cancelLocalRuntime = useCanvasStore((s) => s.cancelLocalRuntime);
  const toggleTheme = useCanvasStore((s) => s.toggleTheme);
  const toggleFullscreen = useCanvasStore((s) => s.toggleFullscreen);

  const [menuOpen, setMenuOpen] = useState(false);
  const [runtimePopoverOpen, setRuntimePopoverOpen] = useState(false);
  const [justCompletedRuntimeId, setJustCompletedRuntimeId] = useState<string | null>(null);
  const prevRuntimeStatusesRef = useRef<Record<string, string>>({});
  const [modalMode, setModalMode] = useState<'create' | 'rename' | 'delete' | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const st = useCanvasStore.getState();
      if (st.settingsOpen || st.lightbox || st.searchOpen || st.shortcutsOpen) return;
      e.preventDefault();
      e.stopPropagation();
      setMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  useEffect(() => {
    if (!modalMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const st = useCanvasStore.getState();
      if (st.settingsOpen || st.lightbox) return;
      e.preventDefault();
      e.stopPropagation();
      setModalMode(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [modalMode]);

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
      return localRuntimes.find((r) => r.id === justCompletedRuntimeId && r.status === 'ready') || null;
    }
    return null;
  }, [localRuntimes, justCompletedRuntimeId]);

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

  const connectedCount = providers.filter((p) => p.connected && p.installed).length;
  const defaultGen = resolveDefaultProvider(
    providers,
    'imageGen',
    config?.defaultProvider,
    config?.defaultModel
  );
  const settingsShortcut = formatShortcut(['mod', ',']);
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

  const handleModalSubmit = async () => {
    setModalError(null);
    if (modalMode === 'create') {
      const trimmed = nameInput.trim();
      if (!trimmed) return;
      const res = await createBoard(trimmed);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '创建失败');
    } else if (modalMode === 'rename') {
      const trimmed = nameInput.trim();
      if (!trimmed) return;
      const res = await renameCurrentBoard(trimmed);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '重命名失败');
    } else if (modalMode === 'delete') {
      const res = await deleteCurrentBoard(isActiveRoot ? deleteFromDisk : true);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '删除失败');
    }
  };

  const isActiveRoot = Boolean(activeBoard?.isRoot || (activeBoard && !activeBoard.path.includes('/')));

  const parentLabel = breadcrumbs[breadcrumbs.length - 1]?.name || '全部项目';
  const boardList = siblingBoards.length > 0 ? siblingBoards : activeBoard ? [activeBoard] : [];
  const activeBoardName = activeBoard?.name || canvasName || '画板';
  const saveTip =
    savingState === 'saving'
      ? '正在保存画板...'
      : savingState === 'error'
        ? '保存异常'
        : '已自动保存到本地画板文件夹';

  return (
    <>
      {/* Top-Left: Back to Parent Folder + Parent Name + Sibling Board Switcher + Sync Folder */}
      <div className="nc-hud-top-left nc-glass" ref={dropdownRef}>
        <button
          type="button"
          className="nc-tool-btn nc-tip nc-tip-bottom"
          data-tip={`返回「${parentLabel}」`}
          onClick={() => void backToFolder()}
          aria-label="返回上级文件夹"
        >
          <ArrowLeft size={14} />
        </button>

        <span className="mc-hud-project-name" title={parentLabel}>
          {parentLabel}
        </span>
        <span className="mc-hud-slash" aria-hidden="true">/</span>

        <div className="nc-canvas-dropdown">
          <button
            type="button"
            className={`nc-canvas-trigger ${menuOpen ? 'is-open' : ''}`}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span className="nc-canvas-trigger-name">{activeBoardName}</span>
            <span className="nc-muted" style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
              ({nodes.length})
            </span>
            <ChevronDown size={13} className="nc-canvas-trigger-chevron" />
          </button>

          {menuOpen && (
            <div className="nc-canvas-menu nc-glass">
              <div className="nc-canvas-menu-list">
                {boardList.map((b) => {
                  const isActive = b.path === activeBoard?.path;
                  return (
                    <button
                      key={b.path}
                      type="button"
                      className={`nc-canvas-menu-item ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        setMenuOpen(false);
                        if (!isActive) void openBoard(b.path);
                      }}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {b.name}
                      </span>
                      <span className="nc-row" style={{ gap: 6, flexShrink: 0 }}>
                        <span className="nc-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {isActive ? nodes.length : b.nodeCount}
                        </span>
                        {isActive && <Check size={12} />}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="nc-canvas-menu-footer">
                <button
                  type="button"
                  className="nc-canvas-menu-action"
                  onClick={() => {
                    setMenuOpen(false);
                    setModalError(null);
                    setNameInput(`画板 ${boardList.length + 1}`);
                    setModalMode('create');
                  }}
                >
                  <FolderPlus size={12} /> 新建同级画板
                </button>
                <button
                  type="button"
                  className="nc-canvas-menu-action"
                  onClick={() => {
                    setMenuOpen(false);
                    setModalError(null);
                    setNameInput(activeBoardName);
                    setModalMode('rename');
                  }}
                >
                  <Edit3 size={12} /> 重命名
                </button>
                <button
                  type="button"
                  className="nc-canvas-menu-action is-danger"
                  onClick={() => {
                    setMenuOpen(false);
                    setModalError(null);
                    setDeleteFromDisk(false);
                    setModalMode('delete');
                  }}
                >
                  <Trash2 size={12} /> {isActiveRoot ? '移除 / 删除' : '删除'}
                </button>
              </div>
            </div>
          )}
        </div>

        <button
          type="button"
          className="nc-tool-btn nc-tip nc-tip-bottom"
          data-tip="同步文件夹图片"
          disabled={syncingBoardFiles}
          onClick={() => void syncBoardFiles()}
          aria-label="同步文件夹图片"
        >
          <FolderSync size={14} className={syncingBoardFiles ? 'nc-spin' : undefined} />
        </button>

        <span
          className="nc-tip nc-tip-bottom"
          data-tip={saveTip}
          style={{ display: 'inline-flex', alignItems: 'center', padding: '4px' }}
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
      </div>

      {/* Top-Right Stack: Optional Model Download Capsule + Unified Settings/Theme/Fullscreen Capsule */}
      <div className="nc-hud-top-right-stack">
        {activeRuntime && (() => {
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

        <div className="nc-hud-top-right nc-glass">
        <button
          type="button"
          className={`nc-tool-btn nc-tip nc-tip-bottom-right ${settingsOpen ? 'is-active' : ''}`}
          data-tip={
            updateState?.status === 'available' && updateState.latestVersion
              ? `设置 · 发现新版本 v${updateState.latestVersion}`
              : updateState?.status === 'ready-to-restart'
                ? '设置 · 新版本已就绪，重启生效'
                : connectedCount === 0
                  ? '设置 · 接入 CLI 与模型 (未接入)'
                  : `设置 · 模型、CLI 与版本 (${settingsShortcut})`
          }
          onClick={toggleSettings}
          aria-label="设置"
        >
          <Settings size={15} />
          {(connectedCount === 0 ||
            updateState?.status === 'available' ||
            updateState?.status === 'ready-to-restart') && <span className="nc-tool-badge" />}
        </button>

        <button
          type="button"
          className="nc-tool-btn nc-tip nc-tip-bottom-right"
          data-tip={theme === 'dark' ? '切换浅色画布' : '切换深色画布'}
          onClick={toggleTheme}
          aria-label="切换主题"
        >
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>

        <button
          type="button"
          className="nc-tool-btn nc-tip nc-tip-bottom-right"
          data-tip={isFullscreen ? '退出全屏 (F11)' : '全屏 (F11)'}
          onClick={() => void toggleFullscreen()}
          aria-label={isFullscreen ? '退出全屏' : '全屏'}
        >
          {isFullscreen ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
        </button>
        </div>
      </div>

      {/* Bottom-Center Dock — First 3 items match empty canvas actions exactly:
          1. 上传图片  2. 空白图片节点  3. 输入提示词 */}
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

      {/* Modal for Create / Rename / Delete Board */}
      {modalMode && (
        <div className="nc-lightbox-backdrop" onClick={() => setModalMode(null)}>
          <div
            className="nc-lightbox-card nc-glass mc-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nc-row-between">
              <strong style={{ fontSize: 13.5 }}>
                {modalMode === 'create' && '新建同级空白画板'}
                {modalMode === 'rename' && '重命名画板'}
                {modalMode === 'delete' &&
                  (isActiveRoot ? (deleteFromDisk ? '永久删除画板' : '移除画板') : '删除当前画板')}
              </strong>
              <button
                type="button"
                className="nc-tool-btn"
                onClick={() => setModalMode(null)}
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>

            {modalMode === 'delete' ? (
              <>
                <div className="mc-modal-desc">
                  {isActiveRoot && !deleteFromDisk
                    ? `确定从 Anvel 项目列表中移除「${activeBoardName}」吗？本地原文件夹将被保留，随时可重新导入。`
                    : `确定永久删除画板「${activeBoardName}」及其本地文件夹吗？删除后将返回上级目录且无法恢复。`}
                </div>
                {isActiveRoot && (
                  <label className="mc-modal-checkbox">
                    <input
                      type="checkbox"
                      checked={deleteFromDisk}
                      onChange={(e) => setDeleteFromDisk(e.target.checked)}
                    />
                    <span>同时永久删除本地文件夹（不可恢复）</span>
                  </label>
                )}
              </>
            ) : (
              <input
                className="nc-input"
                autoFocus
                value={nameInput}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (modalError) setModalError(null);
                }}
                placeholder="输入画板名称..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleModalSubmit();
                  if (e.key === 'Escape') setModalMode(null);
                }}
              />
            )}

            {modalError && (
              <div className="mc-modal-error" role="alert">
                {modalError}
              </div>
            )}

            <div className="nc-row-between" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="nc-btn"
                autoFocus={modalMode === 'delete'}
                onClick={() => setModalMode(null)}
              >
                取消
              </button>
              <button
                type="button"
                disabled={modalMode !== 'delete' && !nameInput.trim()}
                className={`nc-btn ${
                  modalMode === 'delete' && (!isActiveRoot || deleteFromDisk)
                    ? 'nc-btn-danger'
                    : 'nc-btn-cta'
                }`}
                onClick={() => void handleModalSubmit()}
              >
                <Check size={13} />{' '}
                {modalMode === 'delete'
                  ? isActiveRoot && !deleteFromDisk
                    ? '从列表移除'
                    : '确认删除'
                  : '确定'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
