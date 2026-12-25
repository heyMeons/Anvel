import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  ArrowLeft,
  Check,
  ChevronDown,
  Edit3,
  FolderPlus,
  ImagePlus,
  LayoutGrid,
  Layers,
  Maximize2,
  Merge,
  Minimize2,
  Moon,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Type,
  Workflow,
  X,
} from 'lucide-react';
import { resolveDefaultProvider, useCanvasStore } from '../store/canvas-store';

export function Toolbar() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);

  const activeProject = useCanvasStore((s) => s.activeProject);
  const canvases = useCanvasStore((s) => s.canvases);
  const activeCanvasId = useCanvasStore((s) => s.activeCanvasId);
  const canvasName = useCanvasStore((s) => s.canvasName);
  const nodes = useCanvasStore((s) => s.nodes);
  const providers = useCanvasStore((s) => s.providers);
  const config = useCanvasStore((s) => s.config);
  const savingState = useCanvasStore((s) => s.savingState);
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const theme = useCanvasStore((s) => s.theme);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);

  const backToProjects = useCanvasStore((s) => s.backToProjects);
  const switchCanvas = useCanvasStore((s) => s.switchCanvas);
  const createCanvas = useCanvasStore((s) => s.createCanvas);
  const renameCanvas = useCanvasStore((s) => s.renameCanvas);
  const deleteCurrentCanvas = useCanvasStore((s) => s.deleteCurrentCanvas);
  const addNode = useCanvasStore((s) => s.addNode);
  const mergeConnectSelected = useCanvasStore((s) => s.mergeConnectSelected);
  const matrixConnectSelected = useCanvasStore((s) => s.matrixConnectSelected);
  const autoLayout = useCanvasStore((s) => s.autoLayout);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const toggleSettings = useCanvasStore((s) => s.toggleSettings);
  const toggleTheme = useCanvasStore((s) => s.toggleTheme);
  const toggleFullscreen = useCanvasStore((s) => s.toggleFullscreen);

  const [menuOpen, setMenuOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'rename' | 'delete' | null>(null);
  const [nameInput, setNameInput] = useState('');

  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuOpen]);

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
  const defaultGen = resolveDefaultProvider(providers, 'imageGen', config?.defaultProvider);

  const spawnPosition = (offsetIdx = 0) => ({
    x: 160 + ((nodes.length + offsetIdx) % 4) * 60,
    y: 120 + ((nodes.length + offsetIdx) % 4) * 40,
  });

  const handleFileImport = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    for (let i = 0; i < files.length; i += 1) {
      await uploadImageFile(files[i], { position: spawnPosition(i) });
    }
    e.target.value = '';
  };

  const handleModalSubmit = async () => {
    if (modalMode === 'create') {
      const trimmed = nameInput.trim();
      if (!trimmed) return;
      await createCanvas(trimmed);
    } else if (modalMode === 'rename') {
      const trimmed = nameInput.trim();
      if (!trimmed) return;
      await renameCanvas(trimmed);
    } else if (modalMode === 'delete') {
      await deleteCurrentCanvas();
    }
    setModalMode(null);
  };

  const activeSummary = canvases.find((c) => c.id === activeCanvasId);
  const saveTip =
    savingState === 'saving'
      ? '正在保存画布...'
      : savingState === 'error'
        ? '保存异常'
        : '已自动保存到本地文件夹';

  return (
    <>
      {/* Top-Left: Back to Projects + Project Name + Multi-Canvas Switcher */}
      <div className="nc-hud-top-left nc-glass" ref={dropdownRef}>
        <button
          type="button"
          className="nc-tool-btn nc-tip nc-tip-bottom"
          data-tip="返回项目管理"
          onClick={() => void backToProjects()}
          aria-label="返回项目管理"
        >
          <ArrowLeft size={14} />
        </button>

        {activeProject && (
          <>
            <span className="mc-hud-project-name" title={activeProject.name}>
              {activeProject.name}
            </span>
            <span className="mc-hud-slash" aria-hidden="true">/</span>
          </>
        )}

        <div className="nc-canvas-dropdown">
          <button
            type="button"
            className={`nc-canvas-trigger ${menuOpen ? 'is-open' : ''}`}
            onClick={() => setMenuOpen((v) => !v)}
          >
            <span className="nc-canvas-trigger-name">
              {activeSummary?.name || canvasName || '主画布'}
            </span>
            <span className="nc-muted" style={{ fontSize: 10.5, fontVariantNumeric: 'tabular-nums' }}>
              ({activeSummary?.nodeCount ?? nodes.length})
            </span>
            <ChevronDown size={13} className="nc-canvas-trigger-chevron" />
          </button>

          {menuOpen && (
            <div className="nc-canvas-menu nc-glass">
              <div className="nc-canvas-menu-list">
                {canvases.map((c) => {
                  const isActive = c.id === activeCanvasId;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      className={`nc-canvas-menu-item ${isActive ? 'is-active' : ''}`}
                      onClick={() => {
                        setMenuOpen(false);
                        if (!isActive) void switchCanvas(c.id);
                      }}
                    >
                      <span
                        style={{
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {c.name}
                      </span>
                      <span className="nc-row" style={{ gap: 6, flexShrink: 0 }}>
                        <span className="nc-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          {c.nodeCount}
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
                    setNameInput(`画布 ${canvases.length + 1}`);
                    setModalMode('create');
                  }}
                >
                  <FolderPlus size={12} /> 新建画布
                </button>
                <button
                  type="button"
                  className="nc-canvas-menu-action"
                  onClick={() => {
                    setMenuOpen(false);
                    setNameInput(canvasName);
                    setModalMode('rename');
                  }}
                >
                  <Edit3 size={12} /> 重命名
                </button>
                {canvases.length > 1 && (
                  <button
                    type="button"
                    className="nc-canvas-menu-action is-danger"
                    onClick={() => {
                      setMenuOpen(false);
                      setModalMode('delete');
                    }}
                  >
                    <Trash2 size={12} /> 删除
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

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

      {/* Top-Right Minimal Controls: Settings + Theme + Fullscreen */}
      <div className="nc-hud-top-right nc-glass">
        <button
          type="button"
          className={`nc-tool-btn nc-tip nc-tip-bottom-right ${settingsOpen ? 'is-active' : ''}`}
          data-tip={connectedCount === 0 ? '设置与接入本机 CLI (未接入)' : '设置与本机 CLI (⌘,)'}
          onClick={toggleSettings}
          aria-label="设置"
        >
          <Settings size={15} />
          {connectedCount === 0 && <span className="nc-tool-badge" />}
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
              ? `多图聚合 (${selectedSourcesCount}) · ⌘L`
              : '多图聚合 (⌘L)'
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
          data-tip="整理画布 (⌥⇧F)"
          onClick={autoLayout}
          aria-label="整理画布"
        >
          <LayoutGrid size={15} />
        </button>
      </div>

      {/* Modal for Create / Rename / Delete Sub-Canvas */}
      {modalMode && (
        <div className="nc-lightbox-backdrop" onClick={() => setModalMode(null)}>
          <div
            className="nc-lightbox-card nc-glass mc-modal-card"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="nc-row-between">
              <strong style={{ fontSize: 13.5 }}>
                {modalMode === 'create' && '新建空白画布'}
                {modalMode === 'rename' && '重命名画布'}
                {modalMode === 'delete' && '删除当前画布'}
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
              <div className="mc-modal-desc">
                确定删除画布「{canvasName}」吗？其中的节点配置将一并移除。
              </div>
            ) : (
              <input
                className="nc-input"
                autoFocus
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="输入画布名称..."
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleModalSubmit();
                  if (e.key === 'Escape') setModalMode(null);
                }}
              />
            )}

            <div className="nc-row-between" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="nc-btn" onClick={() => setModalMode(null)}>
                取消
              </button>
              <button
                type="button"
                className={`nc-btn ${modalMode === 'delete' ? 'nc-btn-danger' : 'nc-btn-cta'}`}
                onClick={() => void handleModalSubmit()}
              >
                <Check size={13} /> {modalMode === 'delete' ? '确认删除' : '确定'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
