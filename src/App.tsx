import { useEffect, useState } from 'react';
import { Loader2, RotateCw, X } from 'lucide-react';
import { AgentChatPanel } from './components/AgentChatPanel';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { LightboxModal } from './components/LightboxModal';
import { ProjectHub } from './components/ProjectHub';
import { ServiceLauncher } from './components/ServiceLauncher';
import { SettingsModal } from './components/SettingsModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Toolbar } from './components/Toolbar';
import { desktopClient } from './lib/desktop-client';
import { useCanvasStore } from './store/canvas-store';

export function App() {
  const initialize = useCanvasStore((s) => s.initialize);
  const initialized = useCanvasStore((s) => s.initialized);
  const view = useCanvasStore((s) => s.view);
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

  const showLiveBanner =
    Boolean(serverChangedHint) && view !== 'launcher' && dismissedHint !== serverChangedHint;
  const isRestarting = view !== 'launcher' && serviceState === 'starting';

  if (!initialized) {
    return (
      <div className="nc-shell mc-boot-loading">
        <Loader2 size={20} className="nc-spin" style={{ color: 'var(--nc-text-muted)' }} />
      </div>
    );
  }

  return (
    <div className="nc-shell">
      {view === 'launcher' && <ServiceLauncher />}

      {view === 'projects' && <ProjectHub />}

      {view === 'canvas' && (
        <>
          <CanvasWorkspace />
          <Toolbar />
          <AgentChatPanel />
          <ShortcutsModal />
          <LightboxModal />
        </>
      )}

      {view !== 'launcher' && <SettingsModal />}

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
  );
}
