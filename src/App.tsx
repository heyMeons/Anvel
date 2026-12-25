import { useEffect } from 'react';
import { Loader2, X } from 'lucide-react';
import { AgentChatPanel } from './components/AgentChatPanel';
import { CanvasWorkspace } from './components/CanvasWorkspace';
import { LightboxModal } from './components/LightboxModal';
import { SettingsModal } from './components/SettingsModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { Toolbar } from './components/Toolbar';
import { useCanvasStore } from './store/canvas-store';

export function App() {
  const initialize = useCanvasStore((s) => s.initialize);
  const ready = useCanvasStore((s) => s.ready);
  const loading = useCanvasStore((s) => s.loading);
  const toasts = useCanvasStore((s) => s.toasts);
  const dismissToast = useCanvasStore((s) => s.dismissToast);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  if (!ready && loading) {
    return (
      <div
        className="nc-shell"
        style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 10,
        }}
      >
        <Loader2 size={24} className="nc-spin" style={{ color: 'var(--nc-text)' }} />
        <div className="nc-muted">正在启动 NodeCanvas 无限画布...</div>
      </div>
    );
  }

  return (
    <div className="nc-shell">
      <CanvasWorkspace />
      <Toolbar />
      <AgentChatPanel />
      <SettingsModal />
      <ShortcutsModal />
      <LightboxModal />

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
