import { useState } from 'react';
import { Copy, Download, MessageSquare, X } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';

export function LightboxModal() {
  const lightbox = useCanvasStore((s) => s.lightbox);
  const closeLightbox = useCanvasStore((s) => s.closeLightbox);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const sendNodeToAgentChat = useCanvasStore((s) => s.sendNodeToAgentChat);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const [selectedVerId, setSelectedVerId] = useState<string | null>(null);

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

  return (
    <div className="nc-lightbox-backdrop" onClick={closeLightbox}>
      <div className="nc-lightbox-card nc-glass" onClick={(e) => e.stopPropagation()}>
        <div className="nc-chat-header">
          <strong style={{ flex: 1, fontSize: 13.5 }}>{lightbox.title}</strong>
          {activeVersion && (
            <span className="nc-pill">
              {activeVersion.provider} · {activeVersion.model}
            </span>
          )}
          <button type="button" className="nc-btn nc-btn-ghost nc-btn-icon" onClick={closeLightbox}>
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
                <a
                  className="nc-btn"
                  href={displayUrl}
                  download={`${lightbox.title || 'meon-canvas'}.png`}
                  style={{ textDecoration: 'none' }}
                >
                  <Download size={13} /> 下载图片
                </a>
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
