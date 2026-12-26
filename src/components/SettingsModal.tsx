import { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  Bot,
  Check,
  ChevronDown,
  ExternalLink,
  FolderOpen,
  Link2,
  Loader2,
  Power,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanSearch,
  SlidersHorizontal,
  Sparkles,
  Unlink2,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import {
  findModelGroupSelection,
  groupProviderModels,
  pickTierForGroup,
} from '../lib/model-groups';
import {
  pickRecommendedModelClient,
  resolveDefaultProvider,
  useCanvasStore,
} from '../store/canvas-store';
import type { ModelRole, ProviderId } from '../types';
import { BrandSelect } from './BrandSelect';
import { ModelBrandIcon } from './ModelBrandIcon';

const ROLE_META: Array<{
  role: ModelRole;
  title: string;
  tag: string;
  icon: typeof Bot;
}> = [
  { role: 'chat', title: 'Agent 模型', tag: '推理', icon: Bot },
  { role: 'analysis', title: '画面分析', tag: '快速', icon: ScanSearch },
  { role: 'imageGen', title: '默认生图', tag: '出图', icon: Sparkles },
];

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
  const updateState = useCanvasStore((s) => s.updateState);
  const checkForUpdates = useCanvasStore((s) => s.checkForUpdates);
  const startAppUpdate = useCanvasStore((s) => s.startAppUpdate);
  const restartToApplyUpdate = useCanvasStore((s) => s.restartToApplyUpdate);
  const setUpdateSource = useCanvasStore((s) => s.setUpdateSource);
  const openUpdateReleaseUrl = useCanvasStore((s) => s.openUpdateReleaseUrl);

  // All CLI drawers & model lists start collapsed by default
  const [expandedCliId, setExpandedCliId] = useState<ProviderId | null>(null);
  const [expandedModelsCliId, setExpandedModelsCliId] = useState<ProviderId | null>(null);
  const [expandedRoleCliId, setExpandedRoleCliId] = useState<ProviderId | null>(null);
  const [devExpanded, setDevExpanded] = useState(false);
  const [updateSourceExpanded, setUpdateSourceExpanded] = useState(false);
  const [updateSourceDraft, setUpdateSourceDraft] = useState('');
  const [pathDrafts, setPathDrafts] = useState<Partial<Record<ProviderId, string>>>({});
  const [workspaceDraft, setWorkspaceDraft] = useState('');

  useEffect(() => {
    if (!settingsOpen) return;
    setWorkspaceDraft(workspaceDir);
    setUpdateSourceDraft(updateState?.sourceInput || '');
    setExpandedCliId(null);
    setExpandedModelsCliId(null);
    setExpandedRoleCliId(null);
    setDevExpanded(Boolean(devRuntime?.devSourceDir));
    setUpdateSourceExpanded(false);
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [settingsOpen, setSettingsOpen, workspaceDir, devRuntime?.devSourceDir]);

  const connectedCount = useMemo(
    () => providers.filter((p) => p.connected && p.installed).length,
    [providers]
  );
  const boardGenerateCount = useMemo(
    () => nodes.filter((n) => n.type === 'generate').length,
    [nodes]
  );

  if (!settingsOpen) return null;

  const hasUnconnectedInstalled = providers.some((p) => p.installed && !p.connected);

  const getRolePref = (role: ModelRole) => {
    if (role === 'chat') {
      return {
        provider: config?.chatProvider || null,
        model: config?.chatModel || null,
      };
    }
    if (role === 'analysis') {
      return {
        provider: config?.analysisProvider || null,
        model: config?.analysisModel || null,
      };
    }
    return {
      provider: config?.defaultProvider || null,
      model: config?.defaultModel || null,
    };
  };

  const getPathDraft = (pid: ProviderId, fallback: string) =>
    pathDrafts[pid] !== undefined ? pathDrafts[pid]! : fallback;

  const setPathDraft = (pid: ProviderId, val: string) =>
    setPathDrafts((prev) => ({ ...prev, [pid]: val }));

  const handlePickBinary = async (pid: ProviderId, name: string) => {
    const picked = await desktopClient.pickFile({
      title: `选择 ${name} 可执行文件`,
    });
    if (!picked) return;
    setPathDraft(pid, picked);
    await testProvider(pid, picked);
  };

  const handlePickDevDir = async () => {
    const picked = await desktopClient.pickDirectory({
      title: '选择本机源码目录',
      defaultPath: devRuntime?.devSourceDir || undefined,
    });
    if (!picked) return;
    await setDevSourceDir(picked);
  };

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
    pushToast('info', `已恢复推荐：${chosen.shortName} · ${label}`);
  };

  const frontendModeLabel =
    devRuntime?.frontendMode === 'vite'
      ? 'Vite HMR'
      : devRuntime?.frontendMode === 'local-dist'
        ? '本机 dist'
        : '内置';
  const isEnvOverride = Boolean(devRuntime?.envOverride);
  const trimmedWorkspaceDraft = workspaceDraft.trim();
  const hasWorkspaceDraftChange = Boolean(
    trimmedWorkspaceDraft && trimmedWorkspaceDraft !== workspaceDir
  );

  return (
    <div className="nc-lightbox-backdrop nc-settings-backdrop" onClick={() => setSettingsOpen(false)}>
      <div
        className="nc-settings-modal nc-glass"
        role="dialog"
        aria-label="设置"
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
                <Link2 size={12} /> 一键接入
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
                扫描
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
            模型设置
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
          {/* Tab 1: Unified Role-Based Model Settings */}
          {settingsTab === 'models' && (
            <div className="nc-settings-section">
              {connectedCount === 0 ? (
                <div className="mc-role-empty">
                  <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--nc-text)' }}>
                    尚未接入本机 CLI
                  </div>
                  <button
                    type="button"
                    className="nc-btn nc-btn-cta"
                    onClick={() => setSettingsTab('cli')}
                  >
                    <Link2 size={13} /> 前往接入
                  </button>
                </div>
              ) : (
                <div className="mc-role-list">
                  {ROLE_META.map((item) => {
                    const Icon = item.icon;
                    const pref = getRolePref(item.role);
                    const candidates = providers.filter(
                      (p) => p.connected && p.installed && p.capabilities[item.role]
                    );
                    const effective = resolveDefaultProvider(
                      providers,
                      item.role,
                      pref.provider,
                      pref.model
                    );
                    const selectedProvider =
                      candidates.find((p) => p.id === effective.provider) || candidates[0] || null;
                    const models = selectedProvider?.models || [];
                    const groups = groupProviderModels(models);
                    const recModelId = selectedProvider
                      ? pickRecommendedModelClient(selectedProvider, item.role)
                      : '';
                    const recSelection = findModelGroupSelection(groups, recModelId);
                    const recLabel = recSelection
                      ? recSelection.group.hasEfforts
                        ? `${recSelection.group.label} · ${recSelection.tier.effortLabel}`
                        : recSelection.group.label
                      : models.find((m) => m.id === recModelId)?.label || recModelId;
                    const isExplicit = Boolean(
                      pref.provider &&
                        selectedProvider &&
                        pref.provider === selectedProvider.id &&
                        pref.model &&
                        models.some((m) => m.id === pref.model)
                    );
                    const activeModelId = isExplicit ? pref.model || '' : recModelId;
                    const activeSelection = findModelGroupSelection(groups, activeModelId);
                    const activeGroup = activeSelection?.group || null;
                    const activeTier = activeSelection?.tier || null;

                    return (
                      <div key={item.role} className="mc-role-card">
                        <div className="mc-role-head">
                          <div className="mc-role-title-wrap">
                            <span className="mc-role-icon">
                              <Icon size={14} />
                            </span>
                            <span className="mc-role-title">{item.title}</span>
                            <span className="mc-cap-tag">{item.tag}</span>
                          </div>
                          {selectedProvider && (
                            <button
                              type="button"
                              className="nc-tool-btn nc-tip nc-tip-right"
                              style={{ width: 26, height: 26 }}
                              data-tip="恢复推荐"
                              aria-label={`恢复${item.title}推荐`}
                              onClick={() => void handleRoleReset(item.role, selectedProvider.id)}
                            >
                              <RotateCcw size={12} />
                            </button>
                          )}
                        </div>

                        {candidates.length === 0 ? (
                          <div className="nc-muted" style={{ fontSize: 11.5 }}>
                            暂无支持该能力的已接入 CLI
                          </div>
                        ) : (
                          <>
                            <div className="mc-role-controls">
                              <BrandSelect
                                ariaLabel={`${item.title} CLI 引擎`}
                                value={selectedProvider?.id || ''}
                                triggerProvider={selectedProvider?.id}
                                triggerPreferProvider
                                options={candidates.map((p) => ({
                                  value: p.id,
                                  label: `${p.name}（${groupProviderModels(p.models).length}）`,
                                  provider: p.id,
                                  preferProvider: true,
                                }))}
                                onChange={(nextVal) => {
                                  const nextPid = nextVal as ProviderId;
                                  const nextP = candidates.find((p) => p.id === nextPid);
                                  const nextModel = nextP
                                    ? pickRecommendedModelClient(nextP, item.role) || null
                                    : null;
                                  void setRoleModel(item.role, nextPid, nextModel);
                                }}
                              />

                              <BrandSelect
                                ariaLabel={`${item.title} 模型`}
                                value={isExplicit && activeGroup ? activeGroup.key : ''}
                                triggerModel={activeTier?.id || activeGroup?.label || recModelId}
                                triggerProvider={selectedProvider?.id}
                                options={[
                                  {
                                    value: '',
                                    label: recLabel ? `自动推荐（${recLabel}）` : '自动推荐',
                                    model: recModelId,
                                    provider: selectedProvider?.id,
                                  },
                                  ...groups.map((g) => ({
                                    value: g.key,
                                    label: g.label,
                                    model: g.tiers[0]?.id || g.label,
                                    provider: selectedProvider?.id,
                                  })),
                                ]}
                                onChange={(key) => {
                                  if (!selectedProvider) return;
                                  if (!key) {
                                    void setRoleModel(item.role, selectedProvider.id, null);
                                    return;
                                  }
                                  const chosenGroup = groups.find((g) => g.key === key);
                                  if (!chosenGroup) return;
                                  const chosenTier = pickTierForGroup(
                                    chosenGroup,
                                    activeTier?.effortKey,
                                    item.role
                                  );
                                  void setRoleModel(item.role, selectedProvider.id, chosenTier.id);
                                }}
                              />
                            </div>

                            {selectedProvider && activeGroup?.hasEfforts && (
                              <div className="mc-effort-row">
                                <span className="mc-effort-label">推理档位</span>
                                <div className="mc-effort-seg" role="group" aria-label={`${item.title} 推理档位`}>
                                  {activeGroup.tiers.map((t) => {
                                    const isTierActive = activeTier?.id === t.id;
                                    return (
                                      <button
                                        key={t.id}
                                        type="button"
                                        className={`mc-effort-btn ${isTierActive ? 'is-active' : ''}`}
                                        onClick={() =>
                                          void setRoleModel(item.role, selectedProvider.id, t.id)
                                        }
                                      >
                                        {t.effortLabel}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            )}
                          </>
                        )}

                        {item.role === 'imageGen' && selectedProvider && (
                          <div className="mc-role-foot">
                            <span className="nc-muted" style={{ fontSize: 11 }}>
                              {selectedProvider.id === 'antigravity-cli'
                                ? 'Nano Banana 由 agy 自动调度（暂无 2.5 / 3.0 开关）'
                                : 'Codex 已同步本机全部可见版本'}
                            </span>
                            {view === 'canvas' && boardGenerateCount > 0 && (
                              <button
                                type="button"
                                className="nc-btn"
                                style={{ height: 24, padding: '0 8px', fontSize: 11, flexShrink: 0 }}
                                onClick={applyDefaultImageModelToBoard}
                              >
                                同步画板（{boardGenerateCount}）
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

          {/* Tab 2: Collapsible Local CLI List (details & models collapsed by default) */}
          {settingsTab === 'cli' && (
            <div className="nc-settings-section">
              <div className="mc-accordion-list">
                {providers.map((p) => {
                  const isExpanded = expandedCliId === p.id;
                  const modelsOpen = expandedModelsCliId === p.id;
                  const rolePanelOpen = expandedRoleCliId === p.id;
                  const isBusy = testingProviderId === p.id;
                  const draft = getPathDraft(p.id, p.customPath || p.binaryPath || '');
                  const trimmedDraft = draft.trim();
                  const canConnect = Boolean(p.installed || p.customPath || trimmedDraft);
                  const connectCustomPath =
                    trimmedDraft &&
                    (!p.installed || Boolean(p.customPath) || trimmedDraft !== (p.binaryPath || ''))
                      ? trimmedDraft
                      : undefined;
                  const testRes = lastTestResult[p.id];
                  const supportedRoles = ROLE_META.filter((r) => p.capabilities[r.role]);

                  return (
                    <div
                      key={p.id}
                      className={`mc-cli-accordion ${isExpanded ? 'is-open' : ''}`}
                    >
                      <div
                        className="mc-cli-row-head"
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onClick={() => {
                          setExpandedCliId((cur) => (cur === p.id ? null : p.id));
                          setExpandedModelsCliId(null);
                          setExpandedRoleCliId(null);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setExpandedCliId((cur) => (cur === p.id ? null : p.id));
                            setExpandedModelsCliId(null);
                            setExpandedRoleCliId(null);
                          }
                        }}
                      >
                        <div className="mc-cli-row-left">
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
                          <ModelBrandIcon
                            provider={p.id}
                            preferProvider
                            size={14}
                            style={{ color: 'var(--nc-text-muted)' }}
                          />
                          <strong className="mc-cli-row-name">{p.name}</strong>
                          {p.version && (
                            <span className="nc-muted" style={{ fontSize: 11, fontVariantNumeric: 'tabular-nums' }}>
                              v{p.version}
                            </span>
                          )}
                          <div className="mc-cli-caps">
                            {p.capabilities.imageGen && <span className="mc-cap-tag">生图</span>}
                            {p.capabilities.analysis && <span className="mc-cap-tag">分析</span>}
                            {p.capabilities.chat && <span className="mc-cap-tag">对话</span>}
                          </div>
                        </div>

                        <div className="mc-cli-row-right" onClick={(e) => e.stopPropagation()}>
                          {p.connected ? (
                            <button
                              type="button"
                              className="nc-btn"
                              style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                              onClick={() => void disconnectProvider(p.id)}
                            >
                              <Unlink2 size={11} /> 断开
                            </button>
                          ) : (
                            <button
                              type="button"
                              className={`nc-btn ${canConnect ? 'nc-btn-cta' : ''}`}
                              style={{ height: 24, padding: '0 9px', fontSize: 11 }}
                              disabled={isBusy || !canConnect}
                              onClick={() => void connectProvider(p.id, connectCustomPath)}
                            >
                              {isBusy ? (
                                <Loader2 size={11} className="nc-spin" />
                              ) : (
                                <Link2 size={11} />
                              )}
                              {canConnect ? '接入' : '未安装'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="nc-tool-btn"
                            style={{ width: 24, height: 24 }}
                            aria-label={isExpanded ? '收起详情' : '展开详情'}
                            onClick={() => {
                              setExpandedCliId((cur) => (cur === p.id ? null : p.id));
                              setExpandedModelsCliId(null);
                              setExpandedRoleCliId(null);
                            }}
                          >
                            <ChevronDown
                              size={14}
                              className={`mc-chevron ${isExpanded ? 'is-open' : ''}`}
                            />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="mc-cli-drawer">
                          {/* Executable Path & Test */}
                          <div className="mc-path-editor">
                            <input
                              className="nc-input"
                              style={{
                                height: 28,
                                fontSize: 11.5,
                                fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                              }}
                              value={draft}
                              onChange={(e) => setPathDraft(p.id, e.target.value)}
                              placeholder={`自动探测 ${p.command}，或指定路径`}
                            />
                            {desktopClient.isElectron && (
                              <button
                                type="button"
                                className="nc-btn"
                                style={{ height: 28, fontSize: 11, flexShrink: 0 }}
                                onClick={() => void handlePickBinary(p.id, p.name)}
                              >
                                选择
                              </button>
                            )}
                            <button
                              type="button"
                              className="nc-btn"
                              style={{ height: 28, fontSize: 11, flexShrink: 0 }}
                              disabled={isBusy}
                              onClick={() => void testProvider(p.id, trimmedDraft || null)}
                            >
                              {isBusy ? <Loader2 size={11} className="nc-spin" /> : <Check size={11} />}
                              测试
                            </button>
                          </div>

                          {testRes && (
                            <div
                              style={{
                                fontSize: 11,
                                color: testRes.ok ? 'var(--nc-ok)' : 'var(--nc-danger)',
                              }}
                            >
                              {testRes.message}
                            </div>
                          )}

                          {/* Collapsible Node 1: Per-Role Model Settings for this CLI */}
                          {p.connected && supportedRoles.length > 0 && (
                            <div className="mc-sub-collapse">
                              <button
                                type="button"
                                className="mc-sub-collapse-trigger"
                                aria-expanded={rolePanelOpen}
                                onClick={() =>
                                  setExpandedRoleCliId((cur) => (cur === p.id ? null : p.id))
                                }
                              >
                                <span className="nc-row" style={{ gap: 6 }}>
                                  <SlidersHorizontal size={12} />
                                  <span>模型设置</span>
                                </span>
                                <ChevronDown
                                  size={13}
                                  className={`mc-chevron ${rolePanelOpen ? 'is-open' : ''}`}
                                />
                              </button>

                              {rolePanelOpen && (
                                <div className="mc-sub-collapse-body">
                                  {(() => {
                                    const cliGroups = groupProviderModels(p.models);
                                    return supportedRoles.map((item) => {
                                      const pref = getRolePref(item.role);
                                      const isBoundHere = pref.provider === p.id;
                                      const recId = pickRecommendedModelClient(p, item.role);
                                      const recSel = findModelGroupSelection(cliGroups, recId);
                                      const recLabel = recSel
                                        ? recSel.group.hasEfforts
                                          ? `${recSel.group.label} · ${recSel.tier.effortLabel}`
                                          : recSel.group.label
                                        : p.models.find((m) => m.id === recId)?.label || recId;
                                      const activeSel = isBoundHere
                                        ? findModelGroupSelection(cliGroups, pref.model || recId)
                                        : null;
                                      return (
                                        <div key={item.role} style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                          <div className="mc-inline-role-row">
                                            <span className="mc-inline-role-label">{item.title}</span>
                                            <BrandSelect
                                              compact
                                              ariaLabel={`${p.name} ${item.title}`}
                                              value={
                                                !isBoundHere
                                                  ? '__unset__'
                                                  : pref.model && activeSel
                                                    ? activeSel.group.key
                                                    : '__auto__'
                                              }
                                              triggerModel={isBoundHere ? activeSel?.tier.id || recId : undefined}
                                              triggerProvider={p.id}
                                              triggerPreferProvider={!isBoundHere}
                                              options={[
                                                ...(!isBoundHere
                                                  ? [
                                                      {
                                                        value: '__unset__',
                                                        label: '未指定此 CLI',
                                                        provider: p.id,
                                                        preferProvider: true,
                                                      },
                                                    ]
                                                  : []),
                                                {
                                                  value: '__auto__',
                                                  label: recLabel ? `自动推荐（${recLabel}）` : '自动推荐',
                                                  model: recId,
                                                  provider: p.id,
                                                },
                                                ...cliGroups.map((g) => ({
                                                  value: g.key,
                                                  label: g.label,
                                                  model: g.tiers[0]?.id || g.label,
                                                  provider: p.id,
                                                })),
                                              ]}
                                              onChange={(val) => {
                                                if (val === '__unset__') return;
                                                if (val === '__auto__') {
                                                  void setRoleModel(item.role, p.id, null);
                                                  return;
                                                }
                                                const grp = cliGroups.find((g) => g.key === val);
                                                if (!grp) return;
                                                const tier = pickTierForGroup(
                                                  grp,
                                                  activeSel?.tier.effortKey,
                                                  item.role
                                                );
                                                void setRoleModel(item.role, p.id, tier.id);
                                              }}
                                            />
                                          </div>
                                          {isBoundHere && activeSel?.group.hasEfforts && (
                                            <div className="mc-inline-role-row">
                                              <span className="mc-inline-role-label" style={{ opacity: 0.72 }}>
                                                推理档位
                                              </span>
                                              <div className="mc-effort-seg">
                                                {activeSel.group.tiers.map((t) => (
                                                  <button
                                                    key={t.id}
                                                    type="button"
                                                    className={`mc-effort-btn ${
                                                      activeSel.tier.id === t.id ? 'is-active' : ''
                                                    }`}
                                                    onClick={() =>
                                                      void setRoleModel(item.role, p.id, t.id)
                                                    }
                                                  >
                                                    {t.effortLabel}
                                                  </button>
                                                ))}
                                              </div>
                                            </div>
                                          )}
                                        </div>
                                      );
                                    });
                                  })()}
                                </div>
                              )}
                            </div>
                          )}

                          {/* Collapsible Node 2: Expandable Available Models List */}
                          {p.models.length > 0 && (() => {
                            const cliGroups = groupProviderModels(p.models);
                            return (
                              <div className="mc-sub-collapse">
                                <button
                                  type="button"
                                  className="mc-sub-collapse-trigger"
                                  aria-expanded={modelsOpen}
                                  onClick={() =>
                                    setExpandedModelsCliId((cur) => (cur === p.id ? null : p.id))
                                  }
                                >
                                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    可选模型（{cliGroups.length}）
                                  </span>
                                  <ChevronDown
                                    size={13}
                                    className={`mc-chevron ${modelsOpen ? 'is-open' : ''}`}
                                  />
                                </button>

                                {modelsOpen && (
                                  <div className="mc-sub-collapse-body">
                                    <div className="nc-model-chip-grid" style={{ maxHeight: 120 }}>
                                      {cliGroups.map((g) => (
                                        <span
                                          key={g.key}
                                          className="mc-model-preview-chip"
                                          title={
                                            g.hasEfforts
                                              ? `${g.label}：${g.tiers.map((t) => t.effortLabel).join(' / ')}`
                                              : g.description || g.label
                                          }
                                        >
                                          <ModelBrandIcon model={g.label} provider={p.id} size={11} />
                                          <span>{g.label}</span>
                                          {g.hasEfforts && (
                                            <span style={{ opacity: 0.65 }}>
                                              ({g.tiers.map((t) => t.effortLabel[0]).join('/')})
                                            </span>
                                          )}
                                        </span>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 3: Local Storage & Service Control (Minimal Text) */}
          {settingsTab === 'workspace' && (
            <div className="nc-settings-section">
              <div className="nc-mount-list">
                <div className="nc-mount-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                  <span>工作空间</span>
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
                        style={{ height: 28, fontSize: 11, flexShrink: 0 }}
                        onClick={() => void changeWorkspaceDir()}
                      >
                        浏览
                      </button>
                    )}
                    <button
                      type="button"
                      className="nc-btn"
                      style={{ height: 28, fontSize: 11, flexShrink: 0 }}
                      onClick={() => void openInFileManager(workspaceDir)}
                    >
                      <FolderOpen size={12} /> 打开
                    </button>
                    {hasWorkspaceDraftChange && (
                      <button
                        type="button"
                        className="nc-btn nc-btn-cta"
                        style={{ height: 28, fontSize: 11, flexShrink: 0 }}
                        onClick={() => void changeWorkspaceDir(trimmedWorkspaceDraft)}
                      >
                        应用
                      </button>
                    )}
                  </div>
                </div>

                <div className="nc-mount-row">
                  <span style={{ flexShrink: 0 }}>项目清单</span>
                  <div className="nc-row" style={{ gap: 8, minWidth: 0, flex: 1, justifyContent: 'flex-end' }}>
                    <span
                      className="nc-mono-path"
                      style={{ maxWidth: 320 }}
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
                      style={{ height: 24, padding: '0 8px', fontSize: 11, flexShrink: 0 }}
                      disabled={!workspaceDir && !runtimeInfo?.projectsRegistryPath}
                      onClick={() =>
                        void openInFileManager(
                          runtimeInfo?.projectsRegistryPath ||
                            `${workspaceDir.replace(/[\\/]+$/, '')}/projects.json`
                        )
                      }
                    >
                      <FolderOpen size={11} /> 打开
                    </button>
                  </div>
                </div>

                <div className="nc-mount-row" style={{ flexWrap: 'wrap' }}>
                  <span>本地服务</span>
                  <div className="nc-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                    <span className="nc-mono-path">{runtimeInfo?.httpOrigin || '未启动'}</span>
                    <button
                      type="button"
                      className="nc-btn"
                      style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                      onClick={() => void restartService()}
                    >
                      <RotateCw size={11} /> {desktopClient.isElectron ? '热重启' : '重连'}
                    </button>
                    {desktopClient.isElectron && (
                      <button
                        type="button"
                        className="nc-btn nc-btn-danger"
                        style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                        onClick={() => void stopService()}
                      >
                        <Power size={11} /> 停止
                      </button>
                    )}
                  </div>
                </div>

                {desktopClient.isElectron && (
                  <div className="nc-mount-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                    <div className="nc-row-between" style={{ gap: 8, flexWrap: 'wrap' }}>
                      <div className="nc-row" style={{ gap: 8 }}>
                        <span>软件更新</span>
                        <span className="mc-cap-tag" style={{ fontVariantNumeric: 'tabular-nums' }}>
                          v{updateState?.currentVersion || runtimeInfo?.appVersion || '1.14.0'}
                        </span>
                        {updateState?.isHotUpdated && (
                          <span className="mc-cap-tag">热更新</span>
                        )}
                      </div>
                      <div className="nc-row" style={{ gap: 6, flexWrap: 'wrap' }}>
                        {updateState?.status === 'available' && (
                          <button
                            type="button"
                            className="nc-btn nc-btn-cta"
                            style={{ height: 24, padding: '0 9px', fontSize: 11 }}
                            onClick={() => void startAppUpdate()}
                          >
                            <ArrowDownToLine size={11} /> 更新至 v{updateState.latestVersion}
                          </button>
                        )}
                        {updateState?.status === 'ready-to-restart' && (
                          <button
                            type="button"
                            className="nc-btn nc-btn-cta"
                            style={{ height: 24, padding: '0 9px', fontSize: 11 }}
                            onClick={() => void restartToApplyUpdate()}
                          >
                            <RotateCw size={11} /> 重启应用更新
                          </button>
                        )}
                        <button
                          type="button"
                          className="nc-btn"
                          style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                          disabled={
                            updateState?.status === 'checking' ||
                            updateState?.status === 'downloading' ||
                            updateState?.status === 'installing'
                          }
                          onClick={() => void checkForUpdates(true)}
                        >
                          {updateState?.status === 'checking' ? (
                            <>
                              <Loader2 size={11} className="nc-spin" /> 检查中…
                            </>
                          ) : (
                            <>
                              <RefreshCw size={11} /> 检查更新
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="nc-btn"
                          style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                          aria-expanded={updateSourceExpanded}
                          onClick={() => setUpdateSourceExpanded((v) => !v)}
                        >
                          更新源
                          <ChevronDown
                            size={11}
                            className={`mc-chevron ${updateSourceExpanded ? 'is-open' : ''}`}
                          />
                        </button>
                      </div>
                    </div>

                    {updateState && (
                      <div className="mc-update-settings-meta">
                        <span>
                          {updateState.status === 'up-to-date'
                            ? '当前已是最新版本'
                            : updateState.status === 'available'
                              ? `发现新版本 v${updateState.latestVersion}`
                              : updateState.status === 'downloading'
                                ? `正在下载更新（${updateState.percent}%）`
                                : updateState.status === 'installing'
                                  ? '正在校验并安装更新…'
                                  : updateState.status === 'ready-to-restart'
                                    ? `v${updateState.stagedVersion} 已安装，重启后生效`
                                    : updateState.status === 'shell-upgrade-required'
                                      ? `v${updateState.latestVersion} 需下载新版安装包`
                                      : updateState.status === 'error' && updateState.error
                                        ? updateState.error
                                        : updateState.configured
                                          ? `GitHub 源：${updateState.sourceInput || updateState.manifestUrl}`
                                          : '未配置 GitHub 仓库（展开「更新源」填写 owner/repo）'}
                        </span>
                        {updateState.releasePageUrl && (
                          <button
                            type="button"
                            className="mc-inline-link-btn"
                            onClick={() => void openUpdateReleaseUrl(updateState.releasePageUrl || undefined)}
                          >
                            Releases <ExternalLink size={10} />
                          </button>
                        )}
                      </div>
                    )}

                    {updateSourceExpanded && (
                      <div className="mc-path-editor" style={{ paddingTop: 2 }}>
                        <input
                          className="nc-input"
                          style={{
                            height: 28,
                            fontSize: 11.5,
                            fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                          }}
                          placeholder="owner/meon-canvas 或 https://.../latest.json"
                          value={updateSourceDraft}
                          onChange={(e) => setUpdateSourceDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              void setUpdateSource(updateSourceDraft).then((ok) => {
                                if (ok && updateSourceDraft.trim()) void checkForUpdates(true);
                              });
                            }
                          }}
                        />
                        <button
                          type="button"
                          className="nc-btn nc-btn-cta"
                          style={{ height: 28, fontSize: 11, flexShrink: 0 }}
                          onClick={() =>
                            void setUpdateSource(updateSourceDraft).then((ok) => {
                              if (ok && updateSourceDraft.trim()) void checkForUpdates(true);
                            })
                          }
                        >
                          保存并检查
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {desktopClient.isElectron && (
                  <div className="nc-mount-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                    <button
                      type="button"
                      className="mc-sub-collapse-trigger"
                      style={{ padding: 0 }}
                      aria-expanded={devExpanded}
                      onClick={() => setDevExpanded((v) => !v)}
                    >
                      <span className="nc-row" style={{ gap: 8 }}>
                        <span>本机热更新</span>
                        <span className="mc-cap-tag">{frontendModeLabel}</span>
                      </span>
                      <ChevronDown
                        size={13}
                        className={`mc-chevron ${devExpanded ? 'is-open' : ''}`}
                      />
                    </button>

                    {devExpanded && (
                      <div className="nc-row-between" style={{ gap: 8, paddingTop: 4 }}>
                        <span className="nc-mono-path" title={devRuntime?.devSourceDir || ''}>
                          {devRuntime?.devSourceDir || '未绑定源码目录'}
                        </span>
                        <div className="nc-row" style={{ gap: 6, flexShrink: 0 }}>
                          <button
                            type="button"
                            className="nc-btn"
                            style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                            onClick={() => void handlePickDevDir()}
                          >
                            绑定目录
                          </button>
                          {devRuntime?.devSourceDir && (
                            <>
                              <button
                                type="button"
                                className="nc-btn"
                                style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                                onClick={() => void reloadWindow()}
                              >
                                重载
                              </button>
                              <button
                                type="button"
                                className="nc-btn"
                                style={{ height: 24, padding: '0 8px', fontSize: 11 }}
                                disabled={isEnvOverride}
                                onClick={() => void setDevSourceDir(null)}
                              >
                                解绑
                              </button>
                            </>
                          )}
                        </div>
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
