import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Check,
  FolderOpen,
  Link2,
  Loader2,
  Power,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanSearch,
  Sparkles,
  Terminal,
  Unlink2,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import {
  pickRecommendedModelClient,
  resolveDefaultProvider,
  useCanvasStore,
} from '../store/canvas-store';
import type { ModelRole, ProviderId } from '../types';

export function SettingsModal() {
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const settingsTab = useCanvasStore((s) => s.settingsTab);
  const setSettingsTab = useCanvasStore((s) => s.setSettingsTab);
  const view = useCanvasStore((s) => s.view);
  const nodes = useCanvasStore((s) => s.nodes);
  const config = useCanvasStore((s) => s.config);
  const providers = useCanvasStore((s) => s.providers);
  const refreshingProviders = useCanvasStore((s) => s.refreshingProviders);
  const refreshProviders = useCanvasStore((s) => s.refreshProviders);
  const connectProvider = useCanvasStore((s) => s.connectProvider);
  const disconnectProvider = useCanvasStore((s) => s.disconnectProvider);
  const connectAllProviders = useCanvasStore((s) => s.connectAllProviders);
  const testProvider = useCanvasStore((s) => s.testProvider);
  const testingProviderId = useCanvasStore((s) => s.testingProviderId);
  const lastTestResult = useCanvasStore((s) => s.lastTestResult);

  const workspaceDir = useCanvasStore((s) => s.workspaceDir);
  const runtimeInfo = useCanvasStore((s) => s.runtimeInfo);
  const changeWorkspaceDir = useCanvasStore((s) => s.changeWorkspaceDir);
  const openInFileManager = useCanvasStore((s) => s.openInFileManager);
  const stopService = useCanvasStore((s) => s.stopService);
  const restartService = useCanvasStore((s) => s.restartService);
  const devRuntime = useCanvasStore((s) => s.devRuntime);
  const setDevSourceDir = useCanvasStore((s) => s.setDevSourceDir);
  const reloadWindow = useCanvasStore((s) => s.reloadWindow);
  const setRoleModel = useCanvasStore((s) => s.setRoleModel);
  const applyDefaultImageModelToBoard = useCanvasStore((s) => s.applyDefaultImageModelToBoard);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const [selectedId, setSelectedId] = useState<ProviderId>('antigravity-cli');
  const [pathDraft, setPathDraft] = useState('');
  const [workspaceDraft, setWorkspaceDraft] = useState('');

  useEffect(() => {
    if (!settingsOpen) return;
    setWorkspaceDraft(workspaceDir);
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [settingsOpen, setSettingsOpen, workspaceDir]);

  const activeProvider = providers.find((p) => p.id === selectedId) || providers[0] || null;
  const connectedCount = useMemo(
    () => providers.filter((p) => p.connected && p.installed).length,
    [providers]
  );
  const boardGenerateCount = useMemo(
    () => nodes.filter((n) => n.type === 'generate').length,
    [nodes]
  );

  useEffect(() => {
    setPathDraft(activeProvider?.customPath || activeProvider?.binaryPath || '');
  }, [activeProvider?.id, activeProvider?.customPath, activeProvider?.binaryPath]);

  if (!settingsOpen) return null;

  const hasUnconnectedInstalled = providers.some((p) => p.installed && !p.connected);
  const isTestingActive = Boolean(activeProvider && testingProviderId === activeProvider.id);
  const activeTest = activeProvider ? lastTestResult[activeProvider.id] : undefined;

  const ROLE_CARDS: Array<{
    role: ModelRole;
    title: string;
    desc: string;
    icon: typeof Bot;
    preferredProvider: ProviderId | null;
    preferredModel: string | null;
  }> = [
    {
      role: 'chat',
      title: 'Agent 模型',
      desc: '偏重推理与多步画布编排',
      icon: Bot,
      preferredProvider: config?.chatProvider || null,
      preferredModel: config?.chatModel || null,
    },
    {
      role: 'analysis',
      title: '画面分析模型',
      desc: '偏重快速视觉提取与提示词生成',
      icon: ScanSearch,
      preferredProvider: config?.analysisProvider || null,
      preferredModel: config?.analysisModel || null,
    },
    {
      role: 'imageGen',
      title: '默认生图模型',
      desc: '新建图片节点的默认生图配置',
      icon: Sparkles,
      preferredProvider: config?.defaultProvider || null,
      preferredModel: config?.defaultModel || null,
    },
  ];

  const handleRoleReset = async (role: ModelRole, preferredProvider: ProviderId | null) => {
    const candidates = providers.filter(
      (p) => p.connected && p.installed && p.capabilities[role]
    );
    const chosen =
      candidates.find((p) => p.id === preferredProvider) || candidates[0] || null;
    if (!chosen) return;
    const recModel = pickRecommendedModelClient(chosen, role);
    await setRoleModel(role, chosen.id, recModel || null);
    const label = chosen.models.find((m) => m.id === recModel)?.label || recModel || '默认';
    pushToast('info', `已恢复推荐模型：${chosen.shortName} · ${label}`);
  };

  const handlePickBinary = async () => {
    if (!activeProvider) return;
    const picked = await desktopClient.pickFile({
      title: `选择 ${activeProvider.name} 可执行文件`,
    });
    if (!picked) return;
    setPathDraft(picked);
    await testProvider(activeProvider.id, picked);
  };

  const handlePickDevDir = async () => {
    const picked = await desktopClient.pickDirectory({
      title: '选择 Meon Canvas 本机源码目录',
      defaultPath: devRuntime?.devSourceDir || undefined,
    });
    if (!picked) return;
    await setDevSourceDir(picked);
  };

  const frontendModeLabel =
    devRuntime?.frontendMode === 'vite'
      ? 'Vite 热更新'
      : devRuntime?.frontendMode === 'local-dist'
        ? '本机 dist 自动刷新'
        : '应用内置';
  const isEnvOverride = Boolean(devRuntime?.envOverride);
  const trimmedWorkspaceDraft = workspaceDraft.trim();
  const hasWorkspaceDraftChange = Boolean(trimmedWorkspaceDraft && trimmedWorkspaceDraft !== workspaceDir);

  return (
    <div className="nc-lightbox-backdrop nc-settings-backdrop" onClick={() => setSettingsOpen(false)}>
      <div
        className="nc-settings-modal nc-glass"
        role="dialog"
        aria-label="Meon Canvas 设置"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nc-chat-header" style={{ padding: '14px 16px 10px' }}>
          <strong style={{ fontSize: 14 }}>设置</strong>
          <div className="nc-row" style={{ gap: 6 }}>
            {settingsTab === 'cli' && hasUnconnectedInstalled && (
              <button
                type="button"
                className="nc-btn nc-btn-cta"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => void connectAllProviders()}
              >
                <Link2 size={12} /> 一键接入全部
              </button>
            )}
            {(settingsTab === 'cli' || settingsTab === 'models') && (
              <button
                type="button"
                className="nc-btn"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => void refreshProviders()}
                disabled={refreshingProviders}
              >
                <RefreshCw size={12} className={refreshingProviders ? 'nc-spin' : undefined} />
                重新扫描
              </button>
            )}
            <button
              type="button"
              className="nc-tool-btn"
              onClick={() => setSettingsOpen(false)}
              aria-label="关闭"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <div className="mc-settings-tabs" role="tablist" aria-label="设置分类">
          <button
            type="button"
            role="tab"
            aria-selected={settingsTab === 'models'}
            className={`mc-settings-tab ${settingsTab === 'models' ? 'is-active' : ''}`}
            onClick={() => setSettingsTab('models')}
          >
            模型配置
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={settingsTab === 'cli'}
            className={`mc-settings-tab ${settingsTab === 'cli' ? 'is-active' : ''}`}
            onClick={() => setSettingsTab('cli')}
          >
            CLI 接入
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={settingsTab === 'workspace'}
            className={`mc-settings-tab ${settingsTab === 'workspace' ? 'is-active' : ''}`}
            onClick={() => setSettingsTab('workspace')}
          >
            目录与服务
          </button>
        </div>

        <div className="nc-settings-body">
          {/* Tab 1: Role-Based Model Configuration */}
          {settingsTab === 'models' && (
            <div className="nc-settings-section">
              <div className="nc-settings-label">按场景分别指定模型，配置自动保存至 config.json</div>

              {connectedCount === 0 ? (
                <div className="mc-role-empty">
                  <div style={{ fontSize: 13.5, fontWeight: 600, color: 'var(--nc-text)' }}>
                    尚未接入任何本机 Agent CLI
                  </div>
                  <div className="nc-muted">
                    先接入 Antigravity、Codex、Claude Code 或 Gemini CLI 后，即可分别配置推理、分析与生图模型
                  </div>
                  <button
                    type="button"
                    className="nc-btn nc-btn-cta"
                    onClick={() => setSettingsTab('cli')}
                  >
                    <Link2 size={13} /> 前往 CLI 接入
                  </button>
                </div>
              ) : (
                <div className="mc-role-list">
                  {ROLE_CARDS.map((card) => {
                    const Icon = card.icon;
                    const candidates = providers.filter(
                      (p) => p.connected && p.installed && p.capabilities[card.role]
                    );
                    const effective = resolveDefaultProvider(
                      providers,
                      card.role,
                      card.preferredProvider,
                      card.preferredModel
                    );
                    const selectedProviderObj =
                      candidates.find((p) => p.id === effective.provider) || candidates[0] || null;
                    const models = selectedProviderObj?.models || [];
                    const recommendedModelId = selectedProviderObj
                      ? pickRecommendedModelClient(selectedProviderObj, card.role)
                      : '';
                    const recommendedLabel =
                      models.find((m) => m.id === recommendedModelId)?.label || recommendedModelId;
                    const isExplicitlySet = Boolean(
                      card.preferredProvider &&
                        selectedProviderObj &&
                        card.preferredProvider === selectedProviderObj.id &&
                        card.preferredModel &&
                        models.some((m) => m.id === card.preferredModel)
                    );
                    const currentModelValue = isExplicitlySet ? card.preferredModel || '' : '';

                    return (
                      <div key={card.role} className="mc-role-card">
                        <div className="mc-role-head">
                          <div className="mc-role-title-wrap">
                            <span className="mc-role-icon">
                              <Icon size={14} />
                            </span>
                            <div>
                              <div className="mc-role-title">{card.title}</div>
                              <div className="nc-muted" style={{ fontSize: 11.5 }}>{card.desc}</div>
                            </div>
                          </div>
                          {selectedProviderObj && (
                            <button
                              type="button"
                              className="nc-btn"
                              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                              onClick={() => void handleRoleReset(card.role, selectedProviderObj.id)}
                            >
                              <RotateCcw size={11} /> 恢复推荐
                            </button>
                          )}
                        </div>

                        {candidates.length === 0 ? (
                          <div className="nc-muted" style={{ fontSize: 11.5 }}>
                            当前已接入的 CLI 暂不支持该能力，可前往「CLI 接入」添加对应引擎
                          </div>
                        ) : (
                          <div className="mc-role-controls">
                            <label className="mc-role-field">
                              <span className="mc-field-label">CLI 引擎</span>
                              <select
                                className="mc-model-select"
                                aria-label={`${card.title} CLI 引擎`}
                                value={selectedProviderObj?.id || ''}
                                onChange={(e) => {
                                  const nextPid = e.target.value as ProviderId;
                                  const nextP = candidates.find((p) => p.id === nextPid);
                                  const nextModel = nextP
                                    ? pickRecommendedModelClient(nextP, card.role) || null
                                    : null;
                                  void setRoleModel(card.role, nextPid, nextModel);
                                }}
                              >
                                {candidates.map((p) => (
                                  <option key={p.id} value={p.id}>
                                    {p.name}（{p.models.length}）
                                  </option>
                                ))}
                              </select>
                            </label>

                            <label className="mc-role-field">
                              <span className="mc-field-label">模型版本</span>
                              <select
                                className="mc-model-select"
                                aria-label={`${card.title} 模型版本`}
                                value={currentModelValue}
                                onChange={(e) => {
                                  if (!selectedProviderObj) return;
                                  const val = e.target.value || null;
                                  void setRoleModel(card.role, selectedProviderObj.id, val);
                                }}
                              >
                                <option value="">
                                  {recommendedLabel
                                    ? `自动推荐（${recommendedLabel}）`
                                    : '自动推荐'}
                                </option>
                                {models.map((m) => (
                                  <option key={m.id} value={m.id}>
                                    {m.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        )}

                        {card.role === 'imageGen' && selectedProviderObj && (
                          <div className="mc-role-foot">
                            <div className="nc-muted" style={{ fontSize: 11.5, lineHeight: 1.5 }}>
                              {selectedProviderObj.id === 'antigravity-cli'
                                ? 'agy 调用内置 Nano Banana（image-generator）自动选型，CLI 暂未暴露手动锁定 2.5 / 3.0 参数；此处模型控制外层编排与调度速度。'
                                : selectedProviderObj.id === 'codex-cli'
                                  ? '已同步本机 Codex 模型缓存中的全部可见版本，可按需切换。'
                                  : '已同步该 CLI 可用模型版本。'}
                            </div>
                            {view === 'canvas' && boardGenerateCount > 0 && (
                              <button
                                type="button"
                                className="nc-btn"
                                style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                                onClick={applyDefaultImageModelToBoard}
                              >
                                同步到当前画板（{boardGenerateCount}）
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Tab 2: Auto-discovered Local Agent CLIs */}
          {settingsTab === 'cli' && (
          <div className="nc-settings-section">
            <div className="nc-settings-label">本机 Agent CLI（纯本地调用，无需云端服务器）</div>

            <div className="mc-cli-grid">
              {providers.map((p) => {
                const isSelected = p.id === activeProvider?.id;
                const isBusy = testingProviderId === p.id;
                const trimmedDraft = isSelected ? pathDraft.trim() : '';
                const canConnect = Boolean(p.installed || p.customPath || trimmedDraft);
                const connectCustomPath =
                  isSelected &&
                  trimmedDraft &&
                  (!p.installed || Boolean(p.customPath) || trimmedDraft !== (p.binaryPath || ''))
                    ? trimmedDraft
                    : undefined;
                return (
                  <div
                    key={p.id}
                    role="button"
                    tabIndex={0}
                    className={`mc-cli-card ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => setSelectedId(p.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedId(p.id);
                      }
                    }}
                  >
                    <div className="nc-row-between">
                      <span className="nc-row" style={{ gap: 6 }}>
                        <Terminal size={13} style={{ color: 'var(--nc-text-muted)' }} />
                        <strong style={{ fontSize: 12.5 }}>{p.name}</strong>
                      </span>
                      <span className="nc-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {p.version ? `v${p.version}` : p.installed ? '已安装' : '未检测到'}
                      </span>
                    </div>

                    <div className="mc-cli-caps">
                      {p.capabilities.imageGen && <span className="mc-cap-tag">生图</span>}
                      {p.capabilities.analysis && <span className="mc-cap-tag">分析</span>}
                      {p.capabilities.chat && <span className="mc-cap-tag">对话</span>}
                    </div>

                    <div className="nc-row-between" style={{ marginTop: 2 }}>
                      <span className="nc-row" style={{ gap: 6, fontSize: 11.5, color: 'var(--nc-text-muted)' }}>
                        <span
                          className="nc-dot"
                          style={{
                            background: p.connected
                              ? 'var(--nc-ok)'
                              : p.installed
                                ? 'var(--nc-text-faint)'
                                : 'var(--nc-danger)',
                          }}
                        />
                        {p.connected ? '已接入' : p.installed ? '未接入' : '未安装'}
                      </span>

                      {p.connected ? (
                        <button
                          type="button"
                          className="nc-btn"
                          style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                          onClick={(e) => {
                            e.stopPropagation();
                            void disconnectProvider(p.id);
                          }}
                        >
                          <Unlink2 size={11} /> 断开
                        </button>
                      ) : (
                        <button
                          type="button"
                          className={`nc-btn ${canConnect ? 'nc-btn-cta' : ''}`}
                          style={{ height: 24, padding: '0 9px', fontSize: 11 }}
                          disabled={isBusy || !canConnect}
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedId(p.id);
                            void connectProvider(p.id, connectCustomPath);
                          }}
                        >
                          {isBusy ? (
                            <Loader2 size={11} className="nc-spin" />
                          ) : (
                            <Link2 size={11} />
                          )}
                          {canConnect ? '一键接入' : '未安装'}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {activeProvider && (
              <div className="nc-runtime-banner">
                <div className="nc-row-between">
                  <span style={{ fontWeight: 600 }}>{activeProvider.name}</span>
                  <span className="nc-muted">命令：{activeProvider.command}</span>
                </div>
                <div className="nc-muted">{activeProvider.description}</div>

                <div className="mc-path-editor">
                  <input
                    className="nc-input"
                    style={{ height: 28, fontSize: 11.5, fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}
                    value={pathDraft}
                    onChange={(e) => setPathDraft(e.target.value)}
                    placeholder="自动探测路径，或输入自定义可执行文件路径"
                  />
                  {desktopClient.isElectron && (
                    <button
                      type="button"
                      className="nc-btn"
                      style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                      onClick={() => void handlePickBinary()}
                    >
                      选择文件
                    </button>
                  )}
                  <button
                    type="button"
                    className="nc-btn"
                    style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                    disabled={isTestingActive}
                    onClick={() =>
                      void testProvider(
                        activeProvider.id,
                        pathDraft.trim() || null
                      )
                    }
                  >
                    {isTestingActive ? <Loader2 size={11} className="nc-spin" /> : <Check size={11} />}
                    测试连接
                  </button>
                </div>
                <div className="nc-muted">
                  可手填自定义可执行文件路径后直接点上方「一键接入」或「测试连接」，留空使用自动探测
                </div>

                {activeTest && (
                  <div
                    style={{
                      fontSize: 11.5,
                      color: activeTest.ok ? 'var(--nc-ok)' : 'var(--nc-danger)',
                    }}
                  >
                    {activeTest.message}
                  </div>
                )}

                {activeProvider.models.length > 0 && (
                  <div style={{ marginTop: 4 }}>
                    <div className="nc-row-between" style={{ marginBottom: 6, gap: 8 }}>
                      <span className="nc-muted" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        可用模型预览（{activeProvider.models.length} 个）
                      </span>
                      <button
                        type="button"
                        className="mc-link-btn"
                        onClick={() => setSettingsTab('models')}
                      >
                        前往「模型配置」按场景分配 <ArrowRight size={11} />
                      </button>
                    </div>
                    <div className="nc-model-chip-grid" style={{ maxHeight: 92, overflowY: 'auto' }}>
                      {activeProvider.models.map((m) => (
                        <span key={m.id} className="mc-model-preview-chip" title={m.description || m.id}>
                          {m.label}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {/* Tab 3: Local Folder Storage & Service Control */}
          {settingsTab === 'workspace' && (
          <div className="nc-settings-section">
            <div className="nc-settings-label">本地项目目录与服务</div>
            <div className="nc-mount-list">
              <div className="nc-mount-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div className="nc-row-between">
                  <span>工作空间目录</span>
                  <span className="nc-muted">删掉本地文件夹或 config.json 重启即如新</span>
                </div>
                <div className="mc-path-editor">
                  <input
                    className="nc-input"
                    style={{ height: 28, fontSize: 11.5, fontFamily: 'ui-monospace, SFMono-Regular, monospace' }}
                    value={workspaceDraft}
                    onChange={(e) => setWorkspaceDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && workspaceDraft.trim()) {
                        void changeWorkspaceDir(workspaceDraft.trim());
                      }
                    }}
                  />
                  {desktopClient.isElectron && (
                    <button
                      type="button"
                      className="nc-btn"
                      style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                      onClick={() => void changeWorkspaceDir()}
                    >
                      浏览
                    </button>
                  )}
                  <button
                    type="button"
                    className="nc-btn"
                    style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                    onClick={() => void openInFileManager(workspaceDir)}
                  >
                    <FolderOpen size={12} /> 打开
                  </button>
                  <button
                    type="button"
                    className="nc-btn"
                    style={{ height: 28, fontSize: 11.5, flexShrink: 0 }}
                    onClick={() =>
                      hasWorkspaceDraftChange
                        ? void changeWorkspaceDir(trimmedWorkspaceDraft)
                        : desktopClient.isElectron
                          ? void changeWorkspaceDir()
                          : void changeWorkspaceDir(trimmedWorkspaceDraft)
                    }
                  >
                    更换目录
                  </button>
                </div>
              </div>

              <div className="nc-mount-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                <div className="nc-row-between" style={{ flexWrap: 'wrap', gap: 6 }}>
                  <span>项目挂载清单（projects.json）</span>
                  <span className="nc-muted">删除 projects.json 仅清空项目列表，不删本地原文件夹</span>
                </div>
                <div className="mc-path-editor">
                  <span
                    className="nc-mono-path"
                    style={{ flex: 1, minWidth: 0 }}
                    title={
                      runtimeInfo?.projectsRegistryPath ||
                      (workspaceDir ? `${workspaceDir.replace(/[\\/]+$/, '')}/projects.json` : '')
                    }
                  >
                    {runtimeInfo?.projectsRegistryPath ||
                      (workspaceDir ? `${workspaceDir.replace(/[\\/]+$/, '')}/projects.json` : '未生成')}
                  </span>
                  <button
                    type="button"
                    className="nc-btn"
                    style={{ height: 26, fontSize: 11.5, flexShrink: 0 }}
                    disabled={!workspaceDir && !runtimeInfo?.projectsRegistryPath}
                    onClick={() =>
                      void openInFileManager(
                        runtimeInfo?.projectsRegistryPath ||
                          `${workspaceDir.replace(/[\\/]+$/, '')}/projects.json`
                      )
                    }
                  >
                    <FolderOpen size={12} /> 打开
                  </button>
                </div>
              </div>

              <div className="nc-mount-row" style={{ flexWrap: 'wrap' }}>
                <span>本地服务通道</span>
                <div className="nc-row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <span className="nc-mono-path">{runtimeInfo?.httpOrigin || '未启动'}</span>
                  <button
                    type="button"
                    className="nc-btn"
                    style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                    onClick={() => void restartService()}
                  >
                    <RotateCw size={11} /> {desktopClient.isElectron ? '热重启' : '重新连接'}
                  </button>
                  {desktopClient.isElectron && (
                    <button
                      type="button"
                      className="nc-btn nc-btn-danger"
                      style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                      onClick={() => void stopService()}
                    >
                      <Power size={11} /> 停止服务
                    </button>
                  )}
                </div>
              </div>

              {desktopClient.isElectron && (
                <div className="nc-mount-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                  <div className="nc-row-between">
                    <span>本机热更新（免重装调试）</span>
                    <span className="nc-pill">
                      <span
                        className="nc-dot"
                        style={{
                          background:
                            devRuntime?.frontendMode === 'bundled'
                              ? 'var(--nc-text-faint)'
                              : 'var(--nc-ok)',
                        }}
                      />
                      {frontendModeLabel}
                    </span>
                  </div>
                  <div className="nc-row-between" style={{ gap: 8 }}>
                    <span className="nc-mono-path" title={devRuntime?.devSourceDir || ''}>
                      {devRuntime?.devSourceDir || '未绑定（当前使用应用内置代码）'}
                    </span>
                    <div className="nc-row" style={{ gap: 6, flexShrink: 0 }}>
                      <button
                        type="button"
                        className="nc-btn"
                        style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => void handlePickDevDir()}
                      >
                        绑定源码目录
                      </button>
                      {devRuntime?.devSourceDir && (
                        <>
                          <button
                            type="button"
                            className="nc-btn"
                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                            onClick={() => void reloadWindow()}
                          >
                            重载界面
                          </button>
                          <button
                            type="button"
                            className="nc-btn"
                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                            disabled={isEnvOverride}
                            title={isEnvOverride ? '当前由 dev:live 环境变量接管，无法在界面解绑' : undefined}
                            onClick={() => void setDevSourceDir(null)}
                          >
                            解绑
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                  {isEnvOverride && (
                    <div className="nc-muted">
                      当前由 dev:live 环境变量（MEON_DEV_URL / MEON_DEV_DIR）接管，界面解绑已禁用
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          )}
        </div>
      </div>
    </div>
  );
}
