import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import {
  ArrowRight,
  ArrowUp,
  AtSign,
  Bot,
  Check,
  ChevronDown,
  Image as ImageIcon,
  Link2,
  Loader2,
  Merge,
  RotateCcw,
  Sparkles,
  Square,
  Type,
  X,
} from 'lucide-react';
import {
  groupProviderModels,
  pickTierForGroup,
  type ModelGroup,
} from '../lib/model-groups';
import { useCanvasStore } from '../store/canvas-store';
import type { CanvasNode, ProviderId } from '../types';
import { ImeTextarea, isImeEvent } from './ImeInputs';
import { ModelBrandIcon } from './ModelBrandIcon';

export function AgentChatPanel() {
  const chatOpen = useCanvasStore((s) => s.chatOpen);
  const toggleChat = useCanvasStore((s) => s.toggleChat);
  const chatSession = useCanvasStore((s) => s.chatSession);
  const chatFocusedNodeIds = useCanvasStore((s) => s.chatFocusedNodeIds);
  const chatProvider = useCanvasStore((s) => s.chatProvider);
  const chatModel = useCanvasStore((s) => s.chatModel);
  const setChatModel = useCanvasStore((s) => s.setChatModel);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const openSettingsTab = useCanvasStore((s) => s.openSettingsTab);
  const providers = useCanvasStore((s) => s.providers);
  const toggleChatNode = useCanvasStore((s) => s.toggleChatNode);
  const attachSelectedNodesToChat = useCanvasStore((s) => s.attachSelectedNodesToChat);
  const detachChatNode = useCanvasStore((s) => s.detachChatNode);
  const sendChatMessage = useCanvasStore((s) => s.sendChatMessage);
  const stopChatTurn = useCanvasStore((s) => s.stopChatTurn);
  const resetChatSession = useCanvasStore((s) => s.resetChatSession);
  const openLightbox = useCanvasStore((s) => s.openLightbox);
  const nodes = useCanvasStore((s) => s.nodes);

  const [draft, setDraft] = useState('');
  const [atMenuOpen, setAtMenuOpen] = useState(false);
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [atQuery, setAtQuery] = useState('');
  const [atActiveIdx, setAtActiveIdx] = useState(0);

  const listRef = useRef<HTMLDivElement | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composerRef = useRef<HTMLDivElement | null>(null);

  const messages = chatSession?.messages || [];
  const isStreaming = messages.some((m) => m.status === 'streaming');

  const connectedChatProviders = useMemo(
    () => providers.filter((p) => p.connected && p.installed && p.capabilities.chat),
    [providers]
  );

  const modelGroups = useMemo(() => {
    const items: Array<{ providerId: ProviderId; providerShort: string; group: ModelGroup }> = [];
    for (const p of connectedChatProviders) {
      for (const group of groupProviderModels(p.models || [])) {
        items.push({
          providerId: p.id,
          providerShort: p.shortName,
          group,
        });
      }
    }
    return items;
  }, [connectedChatProviders]);

  const activeGroupChoice = useMemo(() => {
    for (const entry of modelGroups) {
      if (entry.providerId !== chatProvider) continue;
      const tier = entry.group.tiers.find((t) => t.id === chatModel);
      if (tier) return { ...entry, tier };
    }
    const first = modelGroups[0];
    if (!first) return null;
    return { ...first, tier: first.group.tiers[0] };
  }, [modelGroups, chatProvider, chatModel]);

  const focusedNodes = useMemo(() => {
    const map = new Map(nodes.map((n) => [n.id, n]));
    return chatFocusedNodeIds
      .map((id) => map.get(id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n))
      .map((n) => {
        let thumbUrl: string | null = null;
        if (n.type === 'image') thumbUrl = n.data.url || null;
        if (n.type === 'generate') {
          const vs = n.data.versions || [];
          const active = vs.find((v) => v.id === n.data.activeVersionId) || vs[vs.length - 1];
          thumbUrl = active?.url || null;
        }
        return {
          id: n.id,
          type: n.type,
          title: n.data.title || n.id,
          thumbUrl,
        };
      });
  }, [nodes, chatFocusedNodeIds]);

  const atCandidates = useMemo(() => {
    const q = atQuery.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter((n) => (n.data?.title || n.id).toLowerCase().includes(q));
  }, [nodes, atQuery]);

  const lastMessageText = messages[messages.length - 1]?.text || '';
  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages.length, lastMessageText, chatOpen]);

  useEffect(() => {
    if (!atMenuOpen && !modelMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (composerRef.current && !composerRef.current.contains(e.target as Node)) {
        setAtMenuOpen(false);
        setModelMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [atMenuOpen, modelMenuOpen]);

  const handleSelectAtNode = (node: CanvasNode) => {
    const isAlreadyFocused = chatFocusedNodeIds.includes(node.id);
    if (!isAlreadyFocused) {
      toggleChatNode(node.id);
    } else if (!draft.match(/@([^\s]*)$/)) {
      // Only toggle off when clicking directly in the `@` picker, not while completing `@query`
      toggleChatNode(node.id);
    }

    if (draft.match(/@([^\s]*)$/)) {
      const nextDraft = draft.replace(/@([^\s]*)$/, '');
      setDraft(nextDraft);
    }
    setAtQuery('');
    setAtMenuOpen(false);
    textareaRef.current?.focus();
  };

  const handleDraftChange = (value: string) => {
    setDraft(value);
    const match = value.match(/(?:^|\s)@([^\s]*)$/);
    if (match) {
      setAtQuery(match[1] || '');
      setAtActiveIdx(0);
      setAtMenuOpen(true);
    } else if (atMenuOpen && atQuery) {
      setAtQuery('');
      setAtMenuOpen(false);
    }
  };

  const handleSend = async (customText?: string) => {
    const text = (customText ?? draft).trim();
    if (!text || isStreaming) return;
    if (!customText) {
      setDraft('');
      setAtMenuOpen(false);
      setAtQuery('');
    }
    await sendChatMessage(text);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (isImeEvent(e)) return;
    if (atMenuOpen && atCandidates.length > 0) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setAtActiveIdx((i) => Math.min(atCandidates.length - 1, i + 1));
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setAtActiveIdx((i) => Math.max(0, i - 1));
        return;
      }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        const target = atCandidates[atActiveIdx] || atCandidates[0];
        if (target) handleSelectAtNode(target);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setAtMenuOpen(false);
        return;
      }
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend();
    }
  };

  const quickPrompts =
    focusedNodes.length > 0
      ? [
          '优化已引用节点的提示词，增强电影质感与光影细节',
          '基于当前引用画面微调构图并重新生图写回画布',
          '基于当前主体衍生两套不同风格的提示词分支并连线',
        ]
      : [
          '新建两套不同风格的提示词节点并连线生图',
          '分析当前画布的提示词与参考图并给出优化建议',
          '根据当前画布提示词直接生成一张预览图',
        ];

  return (
    <>
      {/* Floating Liquid Glass Agent Chat Card */}
      {chatOpen && (
        <aside className="nc-chat-float-card nc-glass" aria-label="创作 Agent">
          {/* Flat Header without dividing border or noisy dropdowns */}
          <div className="nc-chat-header">
            <div className="nc-row" style={{ gap: 7, minWidth: 0 }}>
              <Bot size={15} />
              <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>创作 Agent</strong>
            </div>

            <div className="nc-row" style={{ gap: 2 }}>
              <button
                type="button"
                className="nc-tool-btn nc-tip nc-tip-bottom-right"
                data-tip="开启新对话"
                aria-label="开启新对话"
                onClick={() => void resetChatSession()}
              >
                <RotateCcw size={14} />
              </button>

              <button
                type="button"
                className="nc-tool-btn nc-tip nc-tip-bottom-right"
                data-tip="收起"
                aria-label="收起对话面板"
                onClick={toggleChat}
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {/* Messages Feed / Flat Empty View */}
          <div ref={listRef} className="nc-chat-messages">
            {messages.length === 0 ? (
              <div className="nc-chat-empty">
                <div className="nc-chat-empty-orb">
                  <Sparkles size={18} />
                </div>
                {connectedChatProviders.length === 0 ? (
                  <>
                    <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--nc-text)' }}>
                      先接入一个本地 Agent CLI
                    </div>
                    <div className="nc-muted" style={{ textAlign: 'center', maxWidth: 220 }}>
                      支持 Antigravity、Codex、Claude Code 与 Gemini CLI，纯本地调用
                    </div>
                    <button
                      type="button"
                      className="nc-btn nc-btn-cta"
                      style={{ marginTop: 4 }}
                      onClick={() => setSettingsOpen(true)}
                    >
                      <Link2 size={13} /> 前往一键接入
                    </button>
                  </>
                ) : (
                  <>
                    <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--nc-text)' }}>
                      创作 Agent 助手
                    </div>
                    <div className="nc-chat-quick-list">
                      {quickPrompts.map((qp) => (
                        <button
                          key={qp}
                          type="button"
                          className="nc-chat-quick-row"
                          onClick={() => void handleSend(qp)}
                        >
                          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{qp}</span>
                          <ArrowRight size={13} style={{ flexShrink: 0, opacity: 0.65 }} />
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`nc-chat-bubble ${msg.role === 'user' ? 'is-user' : 'is-assistant'}`}
                >
                  {msg.attachedNodes && msg.attachedNodes.length > 0 && (
                    <div className="nc-row" style={{ flexWrap: 'wrap', gap: 4, marginBottom: 4 }}>
                      {msg.attachedNodes.map((an) => (
                        <span key={an.nodeId} className="nc-pill" style={{ fontSize: 11 }}>
                          @{an.title}
                        </span>
                      ))}
                    </div>
                  )}

                  {msg.status === 'streaming' && msg.statusNote && (
                    <div className="nc-chat-status">
                      <Loader2 size={12} className="nc-spin" />
                      <span>{msg.statusNote}</span>
                    </div>
                  )}

                  <div className="nc-chat-text">
                    {msg.text || (msg.status === 'streaming' ? '正在思考与操作画布...' : '')}
                  </div>

                  {msg.generatedImages && msg.generatedImages.length > 0 && (
                    <div className="nc-chat-images">
                      {msg.generatedImages.map((img) => (
                        <img
                          key={`${img.nodeId}-${img.assetId}`}
                          src={img.url}
                          alt={img.filename || '生成图片'}
                          className="nc-chat-img-thumb"
                          onClick={() =>
                            openLightbox({
                              nodeId: img.nodeId,
                              title: img.filename || 'Agent 生成图',
                              versions: [],
                              activeVersionId: null,
                              singleUrl: img.url,
                            })
                          }
                        />
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Single-Layer Rounded Input Box with @ Mentions, Bottom-Left Model Select & In-Box Send */}
          <div className="nc-chat-composer" ref={composerRef}>
            {atMenuOpen && (
              <div className="nc-at-popover nc-glass">
                <div
                  className="nc-row-between"
                  style={{ padding: '3px 6px 5px', fontSize: 11, color: 'var(--nc-text-muted)' }}
                >
                  <span>选择要引用的画布节点</span>
                  <button
                    type="button"
                    className="nc-hover-action-pill"
                    style={{ height: 21, fontSize: 11 }}
                    onClick={() => {
                      attachSelectedNodesToChat();
                      setAtMenuOpen(false);
                    }}
                  >
                    引用当前画布选中
                  </button>
                </div>

                {atCandidates.length === 0 ? (
                  <div className="nc-muted" style={{ padding: '8px 6px', textAlign: 'center' }}>
                    暂无匹配节点
                  </div>
                ) : (
                  atCandidates.map((n, idx) => {
                    const attached = chatFocusedNodeIds.includes(n.id);
                    return (
                      <button
                        key={n.id}
                        type="button"
                        className={`nc-at-option ${attached ? 'is-attached' : ''} ${
                          idx === atActiveIdx ? 'is-active' : ''
                        }`}
                        onClick={() => handleSelectAtNode(n)}
                      >
                        <span className="nc-row" style={{ gap: 6, minWidth: 0 }}>
                          {n.type === 'generate' && <Sparkles size={12} />}
                          {n.type === 'image' && <ImageIcon size={12} />}
                          {n.type === 'prompt' && <Type size={12} />}
                          {n.type === 'concat' && <Merge size={12} />}
                          <span
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {n.data?.title || n.id}
                          </span>
                        </span>
                        {attached && <Check size={12} />}
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {modelMenuOpen && (
              <div className="nc-at-popover nc-glass">
                <div
                  className="nc-row-between"
                  style={{ padding: '3px 6px 5px', fontSize: 11, color: 'var(--nc-text-muted)' }}
                >
                  <span>切换已接入 CLI 模型</span>
                  <button
                    type="button"
                    className="mc-link-btn"
                    onClick={() => {
                      setModelMenuOpen(false);
                      openSettingsTab('models');
                    }}
                  >
                    场景配置
                  </button>
                </div>
                {modelGroups.length === 0 ? (
                  <button
                    type="button"
                    className="nc-at-option"
                    onClick={() => {
                      setModelMenuOpen(false);
                      setSettingsOpen(true);
                    }}
                  >
                    <span>尚未接入 CLI，点击前往配置</span>
                  </button>
                ) : (
                  <>
                    <div className="nc-dock-popover-list" style={{ maxHeight: 210 }}>
                      {modelGroups.map((entry) => {
                        const isCurrent =
                          entry.providerId === activeGroupChoice?.providerId &&
                          entry.group.key === activeGroupChoice?.group.key;
                        return (
                          <button
                            key={`${entry.providerId}:${entry.group.key}`}
                            type="button"
                            className={`nc-at-option ${isCurrent ? 'is-attached' : ''}`}
                            onClick={() => {
                              const picked = pickTierForGroup(
                                entry.group,
                                activeGroupChoice?.tier.effortKey,
                                'chat'
                              );
                              setChatModel(picked.id, entry.providerId);
                              if (!entry.group.hasEfforts) {
                                setModelMenuOpen(false);
                              }
                            }}
                          >
                            <span
                              className="nc-row"
                              style={{
                                gap: 6,
                                minWidth: 0,
                                overflow: 'hidden',
                              }}
                            >
                              <ModelBrandIcon
                                model={entry.group.label}
                                provider={entry.providerId}
                                size={13}
                              />
                              <span
                                style={{
                                  overflow: 'hidden',
                                  textOverflow: 'ellipsis',
                                  whiteSpace: 'nowrap',
                                }}
                              >
                                <span className="nc-muted" style={{ marginRight: 5 }}>
                                  {entry.providerShort}
                                </span>
                                {entry.group.label}
                              </span>
                            </span>
                            <span className="nc-row" style={{ gap: 5, flexShrink: 0 }}>
                              {isCurrent && entry.group.hasEfforts && activeGroupChoice?.tier.effortLabel && (
                                <span className="mc-cap-tag" style={{ height: 18, fontSize: 10.5 }}>
                                  {activeGroupChoice.tier.effortLabel}
                                </span>
                              )}
                              {isCurrent && <Check size={12} style={{ flexShrink: 0 }} />}
                            </span>
                          </button>
                        );
                      })}
                    </div>

                    {activeGroupChoice?.group.hasEfforts && (
                      <div className="mc-popover-effort-bar">
                        <span className="mc-effort-label">推理档位</span>
                        <div className="mc-effort-seg" role="group" aria-label="对话推理档位">
                          {activeGroupChoice.group.tiers.map((t) => (
                            <button
                              key={t.id}
                              type="button"
                              className={`mc-effort-btn ${
                                activeGroupChoice.tier.id === t.id ? 'is-active' : ''
                              }`}
                              onClick={() => {
                                setChatModel(t.id, activeGroupChoice.providerId);
                                setModelMenuOpen(false);
                              }}
                            >
                              {t.effortLabel}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            )}

            <div className="nc-chat-composer-box">
              {focusedNodes.length > 0 && (
                <div className="nc-at-strip">
                  {focusedNodes.map((n) => (
                    <span key={n.id} className="nc-at-chip">
                      {n.thumbUrl ? (
                        <img src={n.thumbUrl} alt={n.title} className="nc-at-chip-thumb" />
                      ) : (
                        <ImageIcon size={11} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
                      )}
                      <span className="nc-at-chip-title">{n.title}</span>
                      <button
                        type="button"
                        className="nc-at-chip-remove"
                        aria-label={`移除引用 ${n.title}`}
                        onClick={() => detachChatNode(n.id)}
                      >
                        <X size={11} />
                      </button>
                    </span>
                  ))}
                </div>
              )}

              <ImeTextarea
                ref={textareaRef}
                className="nc-chat-input"
                value={draft}
                placeholder="描述你的创作或改图想法，输入 @ 引用画布节点..."
                onValueChange={handleDraftChange}
                onKeyDown={handleKeyDown}
              />

              <div className="nc-chat-composer-foot">
                <div className="nc-row" style={{ gap: 4, minWidth: 0 }}>
                  <button
                    type="button"
                    className={`nc-tool-btn nc-tip nc-tip-left ${atMenuOpen ? 'is-active' : ''}`}
                    style={{ width: 28, height: 28 }}
                    data-tip="引用画布节点 (@)"
                    aria-label="引用画布节点"
                    onClick={() => {
                      setAtQuery('');
                      setModelMenuOpen(false);
                      setAtMenuOpen((v) => !v);
                    }}
                  >
                    <AtSign size={14} />
                  </button>

                  <button
                    type="button"
                    className={`nc-chat-model-btn ${modelMenuOpen ? 'is-open' : ''}`}
                    onClick={() => {
                      setAtMenuOpen(false);
                      setModelMenuOpen((v) => !v);
                    }}
                  >
                    <ModelBrandIcon
                      model={activeGroupChoice?.tier.id}
                      provider={activeGroupChoice?.providerId}
                      size={12}
                    />
                    <span className="nc-chat-model-btn-label">
                      {activeGroupChoice
                        ? `${activeGroupChoice.providerShort} · ${activeGroupChoice.tier.label}`
                        : '未接入 CLI'}
                    </span>
                    <ChevronDown size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                  </button>
                </div>

                {isStreaming ? (
                  <button
                    type="button"
                    className="nc-chat-send-btn is-stop nc-tip nc-tip-right"
                    data-tip="停止"
                    aria-label="停止生成"
                    onClick={() => void stopChatTurn()}
                  >
                    <Square size={12} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="nc-chat-send-btn"
                    aria-label="发送消息"
                    disabled={!draft.trim()}
                    onClick={() => void handleSend()}
                  >
                    <ArrowUp size={16} strokeWidth={2.2} />
                  </button>
                )}
              </div>
            </div>
          </div>
        </aside>
      )}

      {/* Bottom-Right 40px Circular Monochrome Liquid Glass Orb (Zero Static Label; Hover Tooltip Only) */}
      <div className="nc-orb-wrap">
        <button
          type="button"
          className={`nc-agent-orb ${!chatOpen ? 'nc-tip nc-tip-right' : ''} ${chatOpen ? 'is-open' : ''} ${
            isStreaming ? 'is-streaming' : ''
          }`}
          data-tip={!chatOpen ? (isStreaming ? '创作 Agent 运行中...' : '创作 Agent（边聊边改图）') : undefined}
          onClick={toggleChat}
          aria-label="创作 Agent"
        >
          {isStreaming ? <Loader2 size={17} className="nc-spin" /> : <Sparkles size={17} />}
        </button>
      </div>
    </>
  );
}
