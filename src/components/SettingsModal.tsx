import { useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';
import type { ProviderId } from '../types';

export function SettingsModal() {
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const providers = useCanvasStore((s) => s.providers);
  const refreshingProviders = useCanvasStore((s) => s.refreshingProviders);
  const refreshProviders = useCanvasStore((s) => s.refreshProviders);
  const capabilities = useCanvasStore((s) => s.capabilities);
  const runtimeInfo = useCanvasStore((s) => s.runtimeInfo);
  const chatModel = useCanvasStore((s) => s.chatModel);
  const setChatModel = useCanvasStore((s) => s.setChatModel);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const [selectedId, setSelectedId] = useState<ProviderId>('antigravity-cli');

  useEffect(() => {
    if (!settingsOpen) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingsOpen, setSettingsOpen]);

  if (!settingsOpen) return null;

  const activeProvider =
    providers.find((p) => p.id === selectedId) || providers[0] || null;

  const agyCli = providers.find((p) => p.id === 'antigravity-cli');
  const codexCli = providers.find((p) => p.id === 'codex-cli');
  const hostChat = providers.find((p) => p.id === 'antigravity-chat');

  const runtimeCards: Array<{
    id: ProviderId;
    title: string;
    subtitle: string;
    connected: boolean;
    badge: string;
  }> = [
    {
      id: 'antigravity-cli',
      title: 'Antigravity CLI',
      subtitle: agyCli?.version ? `v${agyCli.version}` : agyCli?.available ? '已安装' : '未检测到',
      connected: Boolean(agyCli?.available),
      badge: agyCli?.available ? `${agyCli.models.length} 个模型` : '未就绪',
    },
    {
      id: 'codex-cli',
      title: 'Codex CLI',
      subtitle: codexCli?.version ? `v${codexCli.version}` : codexCli?.available ? '已安装' : '未检测到',
      connected: Boolean(codexCli?.available),
      badge: codexCli?.available ? `${codexCli.models.length} 个模型` : '未就绪',
    },
    {
      id: 'antigravity-chat',
      title: '宿主对话桥接',
      subtitle: capabilities.canSendMessage ? 'aux_pane 已挂载' : '当前视图独立运行',
      connected: Boolean(capabilities.canSendMessage),
      badge: hostChat?.models?.[0]?.label || '内置生图',
    },
  ];

  return (
    <div className="nc-lightbox-backdrop" onClick={() => setSettingsOpen(false)}>
      <div
        className="nc-settings-modal nc-glass"
        role="dialog"
        aria-label="NodeCanvas 设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nc-chat-header" style={{ padding: '14px 16px' }}>
          <strong style={{ fontSize: 14 }}>设置与本机挂载</strong>
          <div className="nc-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="nc-btn"
              style={{ height: 26, fontSize: 11.5 }}
              onClick={() => void refreshProviders()}
              disabled={refreshingProviders}
            >
              <RefreshCw size={12} className={refreshingProviders ? 'nc-spin' : undefined} />
              重新检测
            </button>
            <button
              type="button"
              className="nc-tool-btn"
              onClick={() => setSettingsOpen(false)}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="nc-settings-body">
          {/* Section 1: Connected Local CLI Runtimes & Discovered Models */}
          <div className="nc-settings-section">
            <div className="nc-settings-label">本机运行时 (CLI / 宿主通道)</div>

            <div className="nc-runtime-grid">
              {runtimeCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  className={`nc-runtime-card ${selectedId === card.id ? 'is-selected' : ''}`}
                  onClick={() => setSelectedId(card.id)}
                >
                  <div className="nc-row-between">
                    <strong style={{ fontSize: 12.5 }}>{card.title}</strong>
                    <span className="nc-muted">{card.subtitle}</span>
                  </div>
                  <div className="nc-row" style={{ gap: 6 }}>
                    <span
                      className="nc-dot"
                      style={{ background: card.connected ? 'var(--nc-ok)' : 'var(--nc-danger)' }}
                    />
                    <span style={{ fontSize: 11.5, color: 'var(--nc-text-muted)' }}>
                      {card.connected ? '已接入' : '未连接'} · {card.badge}
                    </span>
                  </div>
                </button>
              ))}
            </div>

            {activeProvider && (
              <div className="nc-runtime-banner">
                <div className="nc-row-between">
                  <span style={{ fontWeight: 600 }}>{activeProvider.name}</span>
                  {activeProvider.sourceHint && (
                    <span className="nc-muted">来源: {activeProvider.sourceHint}</span>
                  )}
                </div>
                <div className="nc-muted">{activeProvider.description}</div>
                {activeProvider.binaryPath && (
                  <div className="nc-mono-path" title={activeProvider.binaryPath}>
                    路径: {activeProvider.binaryPath}
                  </div>
                )}
              </div>
            )}

            {activeProvider && activeProvider.models.length > 0 && (
              <div>
                <div className="nc-muted" style={{ marginBottom: 6 }}>
                  可用模型（{activeProvider.models.length} 个
                  {activeProvider.id === 'antigravity-cli' ? ' · 点击可设为 Agent 默认对话模型' : ''}）
                </div>
                <div className="nc-model-chip-grid">
                  {activeProvider.models.map((m) => {
                    const isActiveChat =
                      activeProvider.id === 'antigravity-cli' && chatModel === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        className={`nc-model-chip ${isActiveChat ? 'is-active' : ''}`}
                        onClick={() => {
                          if (activeProvider.id === 'antigravity-cli') {
                            setChatModel(m.id);
                            pushToast('success', `Agent 默认模型已切换为 ${m.label}`);
                          }
                        }}
                      >
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* Section 2: Mounted Services & Host Channels */}
          <div className="nc-settings-section">
            <div className="nc-settings-label">已挂载服务与画布环境</div>
            <div className="nc-mount-list">
              <div className="nc-mount-row">
                <span>MCP 服务实例</span>
                <div className="nc-row" style={{ gap: 8 }}>
                  <span className="nc-mono-path">
                    {runtimeInfo?.mcpServerName || 'node-canvas_studio'}
                  </span>
                  <span className="nc-pill">
                    <span className="nc-dot" style={{ background: 'var(--nc-ok)' }} />
                    已连接
                  </span>
                </div>
              </div>

              <div className="nc-mount-row">
                <span>本地资产与 SSE 通道</span>
                <div className="nc-row" style={{ gap: 8 }}>
                  <span className="nc-mono-path">{runtimeInfo?.httpOrigin || '未初始化'}</span>
                  <span className="nc-pill">
                    <span
                      className="nc-dot"
                      style={{ background: runtimeInfo?.httpOrigin ? 'var(--nc-ok)' : 'var(--nc-danger)' }}
                    />
                    {runtimeInfo?.httpOrigin ? '运行中' : '未就绪'}
                  </span>
                </div>
              </div>

              <div className="nc-mount-row">
                <span>宿主对话协同 (aux_pane)</span>
                <span className="nc-pill">
                  <span
                    className="nc-dot"
                    style={{
                      background: capabilities.canSendMessage
                        ? 'var(--nc-ok)'
                        : 'var(--nc-text-faint)',
                    }}
                  />
                  {capabilities.canSendMessage ? '已挂载' : '当前为全屏或独立预览'}
                </span>
              </div>

              <div className="nc-mount-row">
                <span>上下文胶囊挂载</span>
                <span className="nc-pill">
                  <span
                    className="nc-dot"
                    style={{
                      background: capabilities.canUpdateContext
                        ? 'var(--nc-ok)'
                        : 'var(--nc-text-faint)',
                    }}
                  />
                  {capabilities.canUpdateContext ? '已挂载' : '当前视图不支持'}
                </span>
              </div>

              <div className="nc-mount-row">
                <span>本地数据目录</span>
                <span className="nc-mono-path" title={runtimeInfo?.dataDir}>
                  {runtimeInfo?.dataDir || '默认插件数据目录'}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
