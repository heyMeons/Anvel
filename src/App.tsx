import { useEffect, useMemo, useState } from 'react';
import { Loader2, RotateCw, X } from 'lucide-react';
import { AgentChatPanel } from './components/AgentChatPanel';
import { BoardGalleryView } from './components/BoardGalleryView';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { LightboxModal } from './components/LightboxModal';
import { ProjectHub } from './components/ProjectHub';
import { ServiceLauncher } from './components/ServiceLauncher';
import { SettingsModal } from './components/SettingsModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { SkillStoreModal } from './components/SkillStoreModal';
import { Toolbar } from './components/Toolbar';
import { UpdateToastCard } from './components/UpdateToastCard';
import { WorkspaceSidebar } from './components/WorkspaceSidebar';
import { desktopClient } from './lib/desktop-client';
import { useCanvasStore } from './store/canvas-store';

export function App() {
  const initialize = useCanvasStore((s) => s.initialize);
  const initialized = useCanvasStore((s) => s.initialized);
  const view = useCanvasStore((s) => s.view);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);
  const breadcrumbs = useCanvasStore((s) => s.breadcrumbs);
  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const canvasName = useCanvasStore((s) => s.canvasName);
  const workspaceTab = useCanvasStore((s) => s.workspaceTab);
  const toggleSidebar = useCanvasStore((s) => s.toggleSidebar);
  const loading = useCanvasStore((s) => s.loading);
  const loadingLabel = useCanvasStore((s) => s.loadingLabel);
  const loadingHint = useCanvasStore((s) => s.loadingHint);
  const serviceState = useCanvasStore((s) => s.serviceState);
  const serverChangedHint = useCanvasStore((s) => s.serverChangedHint);
  const restartService = useCanvasStore((s) => s.restartService);
  const toasts = useCanvasStore((s) => s.toasts);
  const dismissToast = useCanvasStore((s) => s.dismissToast);
  const [dismissedHint, setDismissedHint] = useState<string | null>(null);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  // Prevent dropping files onto non-canvas views (launcher / project hub) from navigating away
  useEffect(() => {
    const preventFileNav = (e: DragEvent) => {
      if (e.dataTransfer?.types?.includes('Files')) {
        e.preventDefault();
      }
    };
    window.addEventListener('dragover', preventFileNav);
    window.addEventListener('drop', preventFileNav);
    return () => {
      window.removeEventListener('dragover', preventFileNav);
      window.removeEventListener('drop', preventFileNav);
    };
  }, []);

  const windowTitle = useMemo(() => {
    if (view === 'canvas') {
      const boardTitle = activeBoard?.name || canvasName;
      return boardTitle && boardTitle !== 'Anvel' && boardTitle !== 'Meon Canvas'
        ? `${boardTitle} — Anvel`
        : 'Anvel';
    }
    if (view === 'projects' && breadcrumbs.length > 1) {
      const currentFolder = breadcrumbs[breadcrumbs.length - 1]?.name;
      if (currentFolder) return `${currentFolder} — Anvel`;
    }
    return 'Anvel';
  }, [view, activeBoard?.name, canvasName, breadcrumbs]);

  useEffect(() => {
    document.title = windowTitle;
  }, [windowTitle]);

  // Global shortcut: Cmd/Ctrl + \ toggles workspace sidebar
  useEffect(() => {
    if (view !== 'canvas') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === '\\') {
        const el = e.target as HTMLElement | null;
        if (
          el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.tagName === 'SELECT' ||
            el.isContentEditable)
        ) {
          return;
        }
        e.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [view, toggleSidebar]);

  const showMacTitlebar =
    desktopClient.isElectron && desktopClient.platform === 'darwin' && !isFullscreen;
  const showLiveBanner =
    Boolean(serverChangedHint) && view !== 'launcher' && dismissedHint !== serverChangedHint;
  const isRestarting = view !== 'launcher' && serviceState === 'starting';
  const isBoardLoading = view !== 'launcher' && loading && !isRestarting;

  if (!initialized) {
    return (
      <div className="nc-shell">
        {showMacTitlebar && (
          <div className="mc-window-titlebar" aria-hidden="true">
            <span className="mc-window-titlebar-text">Anvel</span>
          </div>
        )}
        <div className="mc-shell-body mc-boot-loading">
          <Loader2 size={20} className="nc-spin" style={{ color: 'var(--nc-text-muted)' }} />
        </div>
      </div>
    );
  }

  return (
    <div className="nc-shell">
      {showMacTitlebar && (
        <div className="mc-window-titlebar">
          <span className="mc-window-titlebar-text" title={windowTitle}>
            {windowTitle}
          </span>
        </div>
      )}

      <div className="mc-shell-body">
        {view === 'launcher' && <ServiceLauncher />}

        {view === 'projects' && <ProjectHub />}

        {view === 'canvas' && (
          <div className="mc-workspace-shell" data-workspace-tab={workspaceTab}>
            <WorkspaceSidebar />
            <div className="mc-workspace-stage">
              <div
                className={`mc-workspace-canvas-layer ${
                  workspaceTab !== 'canvas' ? 'is-hidden' : ''
                }`}
                aria-hidden={workspaceTab !== 'canvas'}
              >
                <CanvasWorkspace />
              </div>

              {workspaceTab === 'gallery' && <BoardGalleryView />}

              <Toolbar />
              {workspaceTab === 'canvas' && <AgentChatPanel />}
            </div>
            <ShortcutsModal />
            <SkillStoreModal />
            <LightboxModal />
          </div>
        )}

        {view !== 'launcher' && <SettingsModal />}

        <UpdateToastCard />

        {showLiveBanner && (
          <div className="mc-live-banner nc-glass">
            <span className="mc-live-banner-text">本地服务代码已更新（{serverChangedHint}）</span>
            <button
              type="button"
              className="nc-btn nc-btn-cta"
              style={{ height: 24, fontSize: 11, flexShrink: 0 }}
              onClick={() => void restartService()}
            >
              <RotateCw size={11} /> 热重启生效
            </button>
            <button
              type="button"
              className="nc-tool-btn"
              style={{ width: 22, height: 22, flexShrink: 0 }}
              onClick={() => setDismissedHint(serverChangedHint)}
              aria-label="关闭更新提示"
            >
              <X size={12} />
            </button>
          </div>
        )}

        {isBoardLoading && (
          <div className="mc-board-loading-overlay" role="status" aria-live="polite" aria-busy="true">
            <div className="mc-board-loading-card nc-glass">
              <Loader2 size={20} className="nc-spin" style={{ color: 'var(--nc-text)', flexShrink: 0 }} />
              <div className="mc-board-loading-text">
                <div className="mc-board-loading-title">{loadingLabel || '正在读取画板…'}</div>
                <div className="mc-board-loading-hint">
                  {loadingHint || '正在加载 canvas.json 节点数据与同步目录图片…'}
                </div>
              </div>
            </div>
          </div>
        )}

        {isRestarting && (
          <div className="mc-restart-overlay" role="status" aria-live="polite">
            <div className="mc-restart-card nc-glass">
              <Loader2 size={18} className="nc-spin" />
              <span>{desktopClient.isElectron ? '正在热重启本地服务…' : '正在重新连接本地服务…'}</span>
            </div>
          </div>
        )}

        {toasts.length > 0 && (
          <div className="nc-toasts">
            {toasts.map((t) => (
              <div key={t.id} className={`nc-toast nc-glass nc-toast-${t.type}`}>
                <span>{t.text}</span>
                <button
                  type="button"
                  className="nc-tool-btn"
                  style={{ width: 20, height: 20 }}
                  onClick={() => dismissToast(t.id)}
                  aria-label="关闭提示"
                >
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
