import { useEffect, useState } from 'react';
import { Copy, Download, Loader2, MessageSquare, X } from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import { useCanvasStore } from '../store/canvas-store';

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

  const [selectedVerId, setSelectedVerId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setSelectedVerId(null);
  }, [lightbox?.nodeId, lightbox?.activeVersionId]);

  useEffect(() => {
    if (!lightbox) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (useCanvasStore.getState().settingsOpen) return;
      e.preventDefault();
      e.stopPropagation();
      closeLightbox();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightbox, closeLightbox]);

  if (!lightbox) return null;

  const versions = lightbox.versions || [];
  const activeId = selectedVerId || lightbox.activeVersionId || versions[versions.length - 1]?.id;
  const activeVersion = versions.find((v) => v.id === activeId) || versions[versions.length - 1] || null;
  const displayUrl = activeVersion?.url || lightbox.singleUrl;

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

  return (
    <div className="nc-lightbox-backdrop" onClick={closeLightbox}>
      <div
        className="nc-lightbox-card nc-glass"
        role="dialog"
        aria-label={lightbox.title || '图片预览'}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nc-chat-header">
          <strong style={{ flex: 1, fontSize: 13.5 }}>{lightbox.title}</strong>
          {activeVersion && (
            <span className="nc-pill">
              {activeVersion.provider} · {activeVersion.model}
            </span>
          )}
          <button
            type="button"
            className="nc-btn nc-btn-ghost nc-btn-icon"
            onClick={closeLightbox}
            aria-label="关闭"
          >
            <X size={15} />
          </button>
        </div>

        <div className="nc-lightbox-media">
          {displayUrl ? (
            <img src={displayUrl} alt={lightbox.title} />
          ) : (
            <div className="nc-muted" style={{ padding: 40 }}>
              暂无图片
            </div>
          )}
        </div>

        <div style={{ padding: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
          {versions.length > 0 && (
            <div className="nc-version-strip">
              {versions.map((v, idx) => (
                <button
                  key={v.id}
                  type="button"
                  className={`nc-ver-chip ${activeVersion?.id === v.id ? 'active' : ''}`}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                  onClick={() => {
                    setSelectedVerId(v.id);
                    updateNodeData(lightbox.nodeId, { activeVersionId: v.id });
                  }}
                >
                  v{idx + 1} · {v.model || v.provider}
                </button>
              ))}
            </div>
          )}

          {activeVersion?.promptSnapshot && (
            <div
              style={{
                background: 'var(--nc-pill-bg)',
                border: '1px solid var(--nc-pill-border)',
                borderRadius: 10,
                padding: '8px 10px',
                fontSize: 11.5,
                maxHeight: 76,
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
              }}
            >
              {activeVersion.promptSnapshot}
            </div>
          )}

          <div className="nc-row-between">
            <div className="nc-row">
              {activeVersion?.promptSnapshot && (
                <button type="button" className="nc-btn" onClick={() => void handleCopyPrompt()}>
                  <Copy size={13} /> 复制提示词
                </button>
              )}
              {displayUrl && (
                <button
                  type="button"
                  className="nc-btn"
                  disabled={saving}
                  onClick={() => void handleSaveImage()}
                >
                  {saving ? <Loader2 size={13} className="nc-spin" /> : <Download size={13} />}
                  {saving ? '保存中…' : '下载图片'}
                </button>
              )}
            </div>

            <button
              type="button"
              className="nc-btn nc-btn-cta"
              onClick={() => {
                void sendNodeToAgentChat(lightbox.nodeId);
                closeLightbox();
              }}
            >
              <MessageSquare size={13} /> 找 Agent 聊改
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
