import {
  AlertCircle,
  ArrowDownToLine,
  CheckCircle2,
  ExternalLink,
  Loader2,
  RotateCw,
  X,
} from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function UpdateToastCard() {
  const updateState = useCanvasStore((s) => s.updateState);
  const dismissedUpdateVersion = useCanvasStore((s) => s.dismissedUpdateVersion);
  const updateRestartDeferredReason = useCanvasStore((s) => s.updateRestartDeferredReason);
  const view = useCanvasStore((s) => s.view);
  const chatOpen = useCanvasStore((s) => s.chatOpen);
  const startAppUpdate = useCanvasStore((s) => s.startAppUpdate);
  const cancelAppUpdate = useCanvasStore((s) => s.cancelAppUpdate);
  const restartToApplyUpdate = useCanvasStore((s) => s.restartToApplyUpdate);
  const dismissUpdateCard = useCanvasStore((s) => s.dismissUpdateCard);
  const openUpdateReleaseUrl = useCanvasStore((s) => s.openUpdateReleaseUrl);

  if (!updateState) return null;

  const { status, latestVersion, currentVersion, notes, bundleSize, percent } = updateState;
  const versionKey = latestVersion || updateState.stagedVersion || '';

  const isVisibleStatus =
    status === 'available' ||
    status === 'downloading' ||
    status === 'installing' ||
    status === 'ready-to-restart' ||
    status === 'shell-upgrade-required' ||
    (status === 'error' && updateState.errorOrigin === 'download');

  if (!isVisibleStatus) return null;

  // Allow hiding available / shell-upgrade / error / deferred-restart prompts for the current version
  const canDismiss = status !== 'downloading' && status !== 'installing';
  if (
    canDismiss &&
    dismissedUpdateVersion &&
    (dismissedUpdateVersion === versionKey || dismissedUpdateVersion === '__error__')
  ) {
    return null;
  }

  const posClass =
    view === 'canvas'
      ? chatOpen
        ? 'is-canvas-chat-open'
        : 'is-canvas'
      : 'is-corner';

  const sizeLabel = formatBytes(bundleSize);
  const progressBytesLabel =
    updateState.totalBytes > 0
      ? `${formatBytes(updateState.downloadedBytes)} / ${formatBytes(updateState.totalBytes)}`
      : formatBytes(updateState.downloadedBytes);

  let title = '发现新版本';
  if (status === 'downloading') title = '正在下载更新';
  else if (status === 'installing') title = '正在安装更新';
  else if (status === 'ready-to-restart') title = '更新已就绪';
  else if (status === 'shell-upgrade-required') title = '有新版安装包';
  else if (status === 'error') title = '更新失败';

  return (
    <aside
      className={`mc-update-toast nc-glass ${posClass}`}
      role="status"
      aria-live="polite"
      data-update-status={status}
    >
      <div className="mc-update-toast-head">
        <div className="mc-update-toast-title-wrap">
          {status === 'downloading' || status === 'installing' ? (
            <Loader2 size={14} className="nc-spin mc-update-toast-icon" />
          ) : status === 'ready-to-restart' ? (
            <CheckCircle2 size={14} className="mc-update-toast-icon is-ready" />
          ) : status === 'error' ? (
            <AlertCircle size={14} className="mc-update-toast-icon is-error" />
          ) : (
            <ArrowDownToLine size={14} className="mc-update-toast-icon" />
          )}
          <span className="mc-update-toast-title">{title}</span>
          {versionKey && <span className="mc-update-version-pill">v{versionKey}</span>}
        </div>
        {canDismiss && (
          <button
            type="button"
            className="nc-tool-btn mc-update-close-btn"
            onClick={dismissUpdateCard}
            aria-label="关闭更新提示"
          >
            <X size={13} />
          </button>
        )}
      </div>

      {/* Meta & Release Notes */}
      {(status === 'available' || status === 'shell-upgrade-required') && (
        <div className="mc-update-toast-body">
          <div className="mc-update-meta-line">
            <span>
              v{currentVersion} → v{versionKey}
            </span>
            {sizeLabel && status === 'available' && (
              <>
                <span className="mc-update-meta-dot" aria-hidden="true">
                  ·
                </span>
                <span>{sizeLabel}</span>
              </>
            )}
          </div>
          {notes.length > 0 && (
            <ul className="mc-update-notes">
              {notes.slice(0, 3).map((line, idx) => (
                <li key={idx}>{line}</li>
              ))}
            </ul>
          )}
          {status === 'shell-upgrade-required' && (
            <p className="mc-update-desc">此版本包含底层桌面外壳升级，需下载最新安装包覆盖。</p>
          )}
        </div>
      )}

      {/* Downloading Progress */}
      {status === 'downloading' && (
        <div className="mc-update-toast-body">
          <div className="mc-update-progress-track" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
            <div
              className="mc-update-progress-fill"
              style={{ width: `${Math.max(4, Math.min(100, percent))}%` }}
            />
          </div>
          <div className="mc-update-progress-meta">
            <span>{progressBytesLabel || '正在连接 GitHub…'}</span>
            <span>{percent}%</span>
          </div>
        </div>
      )}

      {/* Installing / Verifying */}
      {status === 'installing' && (
        <div className="mc-update-toast-body">
          <div className="mc-update-progress-track is-indeterminate">
            <div className="mc-update-progress-fill" />
          </div>
          <p className="mc-update-desc">正在校验 SHA-256 并解压资源，完成后自动重启…</p>
        </div>
      )}

      {/* Ready to Restart */}
      {status === 'ready-to-restart' && (
        <div className="mc-update-toast-body">
          <p className="mc-update-desc">
            {updateRestartDeferredReason
              ? `新版本 v${versionKey} 已安装。当前有任务运行中，完成后可点击重启生效。`
              : `新版本 v${versionKey} 已安装完成，重启应用即可切换至最新版本。`}
          </p>
        </div>
      )}

      {/* Error */}
      {status === 'error' && (
        <div className="mc-update-toast-body">
          <p className="mc-update-desc is-error">{updateState.error || '下载或校验更新包失败'}</p>
        </div>
      )}

      {/* Actions */}
      <div className="mc-update-toast-actions">
        {status === 'available' && (
          <>
            <button type="button" className="nc-btn mc-update-btn" onClick={dismissUpdateCard}>
              稍后
            </button>
            <button
              type="button"
              className="nc-btn nc-btn-cta mc-update-btn"
              onClick={() => void startAppUpdate()}
            >
              立即更新
            </button>
          </>
        )}

        {status === 'downloading' && (
          <button
            type="button"
            className="nc-btn mc-update-btn"
            onClick={() => void cancelAppUpdate()}
          >
            取消下载
          </button>
        )}

        {status === 'installing' && (
          <button type="button" className="nc-btn mc-update-btn" disabled>
            <Loader2 size={11} className="nc-spin" /> 正在应用…
          </button>
        )}

        {status === 'ready-to-restart' && (
          <>
            <button type="button" className="nc-btn mc-update-btn" onClick={dismissUpdateCard}>
              稍后重启
            </button>
            <button
              type="button"
              className="nc-btn nc-btn-cta mc-update-btn"
              onClick={() => void restartToApplyUpdate()}
            >
              <RotateCw size={11} /> 立即重启
            </button>
          </>
        )}

        {status === 'shell-upgrade-required' && (
          <>
            <button type="button" className="nc-btn mc-update-btn" onClick={dismissUpdateCard}>
              稍后
            </button>
            <button
              type="button"
              className="nc-btn nc-btn-cta mc-update-btn"
              onClick={() => void openUpdateReleaseUrl(updateState.releasePageUrl || undefined)}
            >
              <ExternalLink size={11} /> 下载安装包
            </button>
          </>
        )}

        {status === 'error' && (
          <>
            <button type="button" className="nc-btn mc-update-btn" onClick={dismissUpdateCard}>
              关闭
            </button>
            <button
              type="button"
              className="nc-btn nc-btn-cta mc-update-btn"
              onClick={() => void startAppUpdate()}
            >
              重试更新
            </button>
          </>
        )}
      </div>
    </aside>
  );
}
