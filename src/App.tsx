import { useEffect } from 'react';
import { Loader2, RotateCw, X } from 'lucide-react';
import { AgentChatPanel } from './components/AgentChatPanel';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { LightboxModal } from './components/LightboxModal';
import { ProjectHub } from './components/ProjectHub';
import { ServiceLauncher } from './components/ServiceLauncher';
import { SettingsModal } from './components/SettingsModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Toolbar } from './components/Toolbar';
import { useCanvasStore } from './store/canvas-store';

export function App() {
  const initialize = useCanvasStore((s) => s.initialize);
  const initialized = useCanvasStore((s) => s.initialized);
  const view = useCanvasStore((s) => s.view);
  const serverChangedHint = useCanvasStore((s) => s.serverChangedHint);
  const restartService = useCanvasStore((s) => s.restartService);
  const toasts = useCanvasStore((s) => s.toasts);
  const dismissToast = useCanvasStore((s) => s.dismissToast);

  useEffect(() => {
    void initialize();
  }, [initialize]);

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

      {serverChangedHint && view !== 'launcher' && (
        <div className="mc-live-banner nc-glass">
          <span>本地服务代码已更新（{serverChangedHint}）</span>
          <button
            type="button"
            className="nc-btn nc-btn-cta"
            style={{ height: 24, fontSize: 11 }}
            onClick={() => void restartService()}
          >
            <RotateCw size={11} /> 热重启生效
          </button>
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
