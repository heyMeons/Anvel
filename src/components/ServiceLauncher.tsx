import { useEffect, useState } from 'react';
import { Loader2, Maximize2, Minimize2, Moon, Play, RotateCw, Sun } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';
import { OilIntroCanvas } from './OilIntroCanvas';

function cleanServiceError(raw: string): string {
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();
}

export function ServiceLauncher() {
  const serviceState = useCanvasStore((s) => s.serviceState);
  const serviceError = useCanvasStore((s) => s.serviceError);
  const startService = useCanvasStore((s) => s.startService);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);
  const toggleFullscreen = useCanvasStore((s) => s.toggleFullscreen);
  const theme = useCanvasStore((s) => s.theme);
  const toggleTheme = useCanvasStore((s) => s.toggleTheme);

  const isStarting = serviceState === 'starting';
  const [ctaReady, setCtaReady] = useState(false);

  // Reveal the launch button smoothly as the lens settles onto the brand lockup
  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setCtaReady(true);
      return;
    }
    const timer = window.setTimeout(() => setCtaReady(true), 2100);
    return () => window.clearTimeout(timer);
  }, []);

  return (
    <div className="mc-launcher">
      <OilIntroCanvas theme={theme} onSettled={() => setCtaReady(true)} />

      <div className="mc-shell-top-right nc-glass">
        <button
          type="button"
          className="nc-tool-btn nc-tip nc-tip-bottom-right"
          data-tip={theme === 'dark' ? '切换浅色外观' : '切换深色外观'}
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

      <main className={`mc-launcher-actions ${ctaReady || isStarting || serviceState === 'error' ? 'is-visible' : ''}`}>
        <button
          type="button"
          className="mc-primary-btn mc-launcher-cta"
          disabled={isStarting}
          onClick={() => void startService()}
        >
          {isStarting ? (
            <>
              <Loader2 size={15} className="nc-spin" />
              <span>正在启动本地服务</span>
            </>
          ) : serviceState === 'error' ? (
            <>
              <RotateCw size={15} />
              <span>重新启动服务</span>
            </>
          ) : (
            <>
              <Play size={14} fill="currentColor" />
              <span>启动服务</span>
            </>
          )}
        </button>

        {serviceState === 'error' && serviceError && (
          <div className="mc-launcher-error" role="alert">
            {cleanServiceError(serviceError)}
          </div>
        )}
      </main>
    </div>
  );
}
