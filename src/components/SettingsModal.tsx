import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownToLine,
  Bot,
  Check,
  ChevronDown,
  Cpu,
  ExternalLink,
  FolderOpen,
  Info,
  Layers,
  Link2,
  Loader2,
  Moon,
  Play,
  Power,
  QrCode,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScanSearch,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Terminal,
  Unlink2,
  X,
} from 'lucide-react';
import releaseNotesData from '../../release-notes.json';
import inspirationVideoCoverUrl from '../assets/inspiration-video-cover.jpg';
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
import type { ModelRole, ProviderId, ReleaseNoteEntry } from '../types';
import { BrandSelect } from './BrandSelect';
import { AnvelMark } from './MeonMark';
import { ModelBrandIcon } from './ModelBrandIcon';

const LOCAL_RELEASE_NOTES: ReleaseNoteEntry[] = Array.isArray(releaseNotesData?.releases)
  ? (releaseNotesData.releases as ReleaseNoteEntry[])
  : [];

const GITHUB_REPO_URL = 'https://github.com/heyMeons/meon-canvas';
const BILIBILI_INSPIRATION_URL = 'https://www.bilibili.com/video/BV1h1kcBfEuJ/';

function AngelHaloIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <ellipse cx="12" cy="14.5" rx="8.6" ry="3.7" />
      <path d="M12 4.2V6.8" />
      <path d="M6.6 5.8L8.1 7.8" />
      <path d="M17.4 5.8L15.9 7.8" />
    </svg>
  );
}

function DevilHornsIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.85"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6.5 4.2C3.5 9.2 4.6 15.6 8.4 18.8C9.2 17.1 9.8 15.6 10.6 14.4C7.8 12.2 6.8 8.4 6.5 4.2Z" />
      <path d="M17.5 4.2C20.5 9.2 19.4 15.6 15.6 18.8C14.8 17.1 14.2 15.6 13.4 14.4C16.2 12.2 17.2 8.4 17.5 4.2Z" />
    </svg>
  );
}

const ROLE_META: Array<{
  role: ModelRole;
  title: string;
  desc: string;
  icon: typeof Bot;
}> = [
  { role: 'chat', title: 'Agent 对话', desc: '画布编排、提示词优化与任务调度', icon: Bot },
  { role: 'analysis', title: '画面分析', desc: '识别人物框选与风格构图拆解', icon: ScanSearch },
  { role: 'imageGen', title: '默认生图', desc: '新建图片节点与全屏标注精修默认引擎', icon: Sparkles },
];

type ResolvedNavTab = 'models' | 'general' | 'about';

function normalizeNavTab(tab: string): ResolvedNavTab {
  if (tab === 'about') return 'about';
  if (tab === 'general' || tab === 'workspace') return 'general';
  return 'models';
}

function formatCheckedTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function SettingsModal() {
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const settingsTab = useCanvasStore((s) => s.settingsTab);
  const setSettingsTab = useCanvasStore((s) => s.setSettingsTab);
  const view = useCanvasStore((s) => s.view);
  const nodes = useCanvasStore((s) => s.nodes);
  const config = useCanvasStore((s) => s.config);
  const theme = useCanvasStore((s) => s.theme);
  const setTheme = useCanvasStore((s) => s.setTheme);
  const sidebarOpen = useCanvasStore((s) => s.sidebarOpen);
  const setSidebarOpen = useCanvasStore((s) => s.setSidebarOpen);
  const providers = useCanvasStore((s) => s.providers);
  const refreshingProviders = useCanvasStore((s) => s.refreshingProviders);
  const refreshProviders = useCanvasStore((s) => s.refreshProviders);
  const connectProvider = useCanvasStore((s) => s.connectProvider);
  const disconnectProvider = useCanvasStore((s) => s.disconnectProvider);
  const connectAllProviders = useCanvasStore((s) => s.connectAllProviders);
  const testProvider = useCanvasStore((s) => s.testProvider);
  const testingProviderId = useCanvasStore((s) => s.testingProviderId);
  const lastTestResult = useCanvasStore((s) => s.lastTestResult);
  const providerSetupStates = useCanvasStore((s) => s.providerSetupStates);
  const fetchProviderSetupStatus = useCanvasStore((s) => s.fetchProviderSetupStatus);
  const startProviderSetup = useCanvasStore((s) => s.startProviderSetup);
  const cancelProviderSetup = useCanvasStore((s) => s.cancelProviderSetup);
  const verifyProviderSetup = useCanvasStore((s) => s.verifyProviderSetup);
  const openProviderTerminalLogin = useCanvasStore((s) => s.openProviderTerminalLogin);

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

  const [expandedCliId, setExpandedCliId] = useState<ProviderId | null>(null);
  const [expandedModelsCliId, setExpandedModelsCliId] = useState<ProviderId | null>(null);
  const [expandedRoleCliId, setExpandedRoleCliId] = useState<ProviderId | null>(null);
  const [devExpanded, setDevExpanded] = useState(false);
  const [updateSourceExpanded, setUpdateSourceExpanded] = useState(false);
  const [updateSourceDraft, setUpdateSourceDraft] = useState('');
  const [expandedReleaseVer, setExpandedReleaseVer] = useState<string | null>(
    LOCAL_RELEASE_NOTES[0]?.version || null
  );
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
    void fetchProviderSetupStatus();
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [
    settingsOpen,
    setSettingsOpen,
    workspaceDir,
    devRuntime?.devSourceDir,
    updateState?.sourceInput,
    fetchProviderSetupStatus,
  ]);

  // Auto-expand any provider currently displaying QR / installing / awaiting login
  useEffect(() => {
    if (!settingsOpen) return;
    const activeEntry = Object.values(providerSetupStates).find(
      (st) =>
        st &&
        (st.phase === 'checking' ||
          st.phase === 'installing' ||
          st.phase === 'awaiting_qr' ||
          st.phase === 'awaiting_login' ||
          st.phase === 'verifying')
    );
    if (activeEntry) {
      setExpandedCliId(activeEntry.providerId);
    }
  }, [settingsOpen, providerSetupStates]);

  const connectedCount = useMemo(
    () => providers.filter((p) => p.connected && p.installed).length,
    [providers]
  );
  const boardGenerateCount = useMemo(
    () => nodes.filter((n) => n.type === 'generate').length,
    [nodes]
  );

  // Merge remote release history (from latest.json) with bundled release-notes.json
  const mergedReleaseNotes = useMemo<ReleaseNoteEntry[]>(() => {
    const byVer = new Map<string, ReleaseNoteEntry>();
    const addEntry = (entry: ReleaseNoteEntry) => {
      const key = String(entry.version || '').trim().replace(/^v/i, '');
      if (!key) return;
      if (!byVer.has(key)) {
        byVer.set(key, { ...entry, version: key });
      }
    };
    if (
      updateState?.latestVersion &&
      Array.isArray(updateState.notes) &&
      updateState.notes.length > 0 &&
      !(updateState.releaseHistory || []).some((r) => r.version === updateState.latestVersion) &&
      !LOCAL_RELEASE_NOTES.some((r) => r.version === updateState.latestVersion)
    ) {
      addEntry({
        version: updateState.latestVersion,
        date: updateState.publishedAt ? updateState.publishedAt.slice(0, 10) : '',
        title: updateState.notes[0] || `Anvel v${updateState.latestVersion}`,
        summary: '',
        highlights: updateState.notes,
      });
    }
    for (const item of updateState?.releaseHistory || []) addEntry(item);
    for (const item of LOCAL_RELEASE_NOTES) addEntry(item);
    return Array.from(byVer.values());
  }, [
    updateState?.latestVersion,
    updateState?.publishedAt,
    updateState?.notes,
    updateState?.releaseHistory,
  ]);

  if (!settingsOpen) return null;

  const activeNav = normalizeNavTab(settingsTab);

  const hasUnconnectedReady = providers.some(
    (p) => p.installed && !p.connected && p.authenticated !== false
  );

  const getRolePref = (role: ModelRole) => {
    if (role === 'chat') {
      return { provider: config?.chatProvider || null, model: config?.chatModel || null };
    }
    if (role === 'analysis') {
      return { provider: config?.analysisProvider || null, model: config?.analysisModel || null };
    }
    return { provider: config?.defaultProvider || null, model: config?.defaultModel || null };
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
    const chosen = candidates.find((p) => p.id === preferredProvider) || candidates[0] || null;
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

  const currentVersion =
    updateState?.currentVersion ||
    runtimeInfo?.appVersion ||
    LOCAL_RELEASE_NOTES[0]?.version ||
    '1.19.0';
  const updateStatus = updateState?.status || 'idle';
  const isCheckingUpdate = updateStatus === 'checking';
  const isUpdateBusy =
    updateStatus === 'checking' ||
    updateStatus === 'downloading' ||
    updateStatus === 'installing';
  const hasUpdate =
    updateStatus === 'available' ||
    updateStatus === 'ready-to-restart' ||
    updateStatus === 'shell-upgrade-required';
  const checkedAtText = formatCheckedTime(updateState?.lastCheckedAt);
  const releaseHref =
    updateState?.releasePageUrl || 'https://github.com/heyMeons/meon-canvas/releases';
  const openExternal = (url: string) => {
    void desktopClient.openExternalUrl(url);
  };
  const releaseInlineLink = (
    <a
      href={releaseHref}
      target="_blank"
      rel="noopener noreferrer"
      className="mc-about-inline-link"
      data-testid="about-releases-inline-link"
      title="在新标签页打开 GitHub Releases"
      onClick={(e) => {
        if (desktopClient.isElectron) {
          e.preventDefault();
          void openUpdateReleaseUrl(releaseHref);
        }
      }}
    >
      <span>GitHub Releases</span>
      <ExternalLink size={11} />
    </a>
  );

  const navItems: Array<{
    id: ResolvedNavTab;
    label: string;
    icon: typeof Cpu;
    badge?: string | null;
    dot?: boolean;
  }> = [
    {
      id: 'models',
      label: '模型与引擎',
      icon: Cpu,
      badge: connectedCount > 0 ? String(connectedCount) : null,
      dot: connectedCount === 0,
    },
    {
      id: 'general',
      label: '通用',
      icon: Settings,
    },
    {
      id: 'about',
      label: '关于',
      icon: Info,
      dot: hasUpdate,
    },
  ];

  const pageTitle =
    activeNav === 'models' ? '模型与引擎' : activeNav === 'general' ? '通用' : '关于';

  return (
    <div className="nc-lightbox-backdrop nc-settings-backdrop" onClick={() => setSettingsOpen(false)}>
      <div
        className="nc-settings-modal mc-settings-split nc-glass"
        role="dialog"
        aria-label="设置"
        data-testid="settings-modal"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left Navigation Pane (macOS System Settings / MeonBar style) */}
        <aside className="mc-settings-nav" aria-label="设置导航">
          <div className="mc-settings-nav-head">
            <strong className="mc-settings-nav-title">设置</strong>
          </div>

          <nav className="mc-settings-nav-list" role="tablist" aria-orientation="vertical">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isSelected = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  className={`mc-settings-nav-item ${isSelected ? 'is-active' : ''}`}
                  data-settings-tab={item.id}
                  onClick={() => setSettingsTab(item.id)}
                >
                  <span className="mc-settings-nav-icon" aria-hidden="true">
                    <Icon size={14} strokeWidth={1.85} />
                  </span>
                  <span className="mc-settings-nav-label">{item.label}</span>
                  {item.badge && <span className="mc-settings-nav-count">{item.badge}</span>}
                  {item.dot && <span className="mc-tab-dot" aria-hidden="true" />}
                </button>
              );
            })}
          </nav>

          <div className="mc-settings-nav-foot">
            <button
              type="button"
              className={`mc-settings-nav-ver ${hasUpdate ? 'is-update' : ''}`}
              data-testid="settings-header-version"
              onClick={() => setSettingsTab('about')}
              title="查看版本与更新说明"
            >
              <span className="mc-settings-nav-ver-brand">
                <AnvelMark size={16} />
                <span>Anvel v{currentVersion}</span>
              </span>
              {hasUpdate && <span className="mc-ver-dot" />}
            </button>

            {desktopClient.isElectron && (
              <button
                type="button"
                className="mc-settings-nav-stop"
                onClick={() => void stopService()}
              >
                <Power size={13} />
                <span>停止本地服务</span>
              </button>
            )}
          </div>
        </aside>

        {/* Right Detail Pane */}
        <div className="mc-settings-main">
          <header className="mc-settings-main-head">
            <h2 className="mc-settings-main-title">{pageTitle}</h2>
            <div className="nc-row" style={{ gap: 6 }}>
              {activeNav === 'models' && hasUnconnectedReady && (
                <button
                  type="button"
                  className="nc-btn nc-btn-cta"
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => void connectAllProviders()}
                >
                  <Link2 size={12} /> 一键接入全部
                </button>
              )}
              {activeNav === 'models' && (
                <button
                  type="button"
                  className="nc-btn"
                  style={{ height: 26, fontSize: 11.5 }}
                  onClick={() => void refreshProviders()}
                  disabled={refreshingProviders}
                >
                  <RefreshCw size={12} className={refreshingProviders ? 'nc-spin' : undefined} />
                  刷新
                </button>
              )}
              <button
                type="button"
                className="nc-tool-btn"
                onClick={() => setSettingsOpen(false)}
                aria-label="关闭设置"
              >
                <X size={15} />
              </button>
            </div>
          </header>

          <div className="nc-settings-body mc-settings-main-body">
            {/* Pane 1: Unified Models + CLI Engines */}
            {activeNav === 'models' && (
              <div className="mc-settings-pane" data-testid="settings-models-pane">
                {/* Group 1: Default Model Routing */}
                <section className="mc-settings-group" aria-label="默认模型分配">
                  <div className="mc-settings-group-head">
                    <h3 className="mc-settings-group-title">默认模型</h3>
                    {view === 'canvas' && boardGenerateCount > 0 && connectedCount > 0 && (
                      <button
                        type="button"
                        className="nc-btn"
                        style={{ height: 24, padding: '0 9px', fontSize: 11 }}
                        onClick={applyDefaultImageModelToBoard}
                      >
                        同步到当前画板（{boardGenerateCount}）
                      </button>
                    )}
                  </div>

                  {connectedCount === 0 ? (
                    <div className="mc-settings-card">
                      <div className="mc-settings-empty-inline">
                        <div className="mc-settings-empty-copy">
                          <strong>尚未接入任何 AI 引擎</strong>
                          <span>
                            在下方选择任意引擎点击「一键接入」，自动下载并通过扫码或浏览器登录后即可自动分配模型。
                          </span>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mc-settings-card mc-settings-list-card">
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
                          candidates.find((p) => p.id === effective.provider) ||
                          candidates[0] ||
                          null;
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
                          <div key={item.role} className="mc-settings-list-row is-column">
                            <div className="mc-role-row-main">
                              <div className="mc-row-leading">
                                <span className="mc-row-icon-box">
                                  <Icon size={14} />
                                </span>
                                <div className="mc-row-text">
                                  <span className="mc-row-title">{item.title}</span>
                                  <span className="mc-row-desc">{item.desc}</span>
                                </div>
                              </div>

                              {selectedProvider && (
                                <button
                                  type="button"
                                  className="nc-tool-btn nc-tip nc-tip-right"
                                  style={{ width: 26, height: 26 }}
                                  data-tip="恢复自动推荐"
                                  aria-label={`恢复${item.title}推荐`}
                                  onClick={() => void handleRoleReset(item.role, selectedProvider.id)}
                                >
                                  <RotateCcw size={12} />
                                </button>
                              )}
                            </div>

                            {candidates.length === 0 ? (
                              <div className="nc-muted" style={{ fontSize: 11.5, paddingLeft: 40 }}>
                                暂无支持该能力的已接入引擎
                              </div>
                            ) : (
                              <div className="mc-role-row-controls">
                                <BrandSelect
                                  compact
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
                                  compact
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

                                {selectedProvider && activeGroup?.hasEfforts && (
                                  <div className="mc-effort-seg" role="group" aria-label={`${item.title} 推理档位`}>
                                    {activeGroup.tiers.map((t) => (
                                      <button
                                        key={t.id}
                                        type="button"
                                        className={`mc-effort-btn ${
                                          activeTier?.id === t.id ? 'is-active' : ''
                                        }`}
                                        onClick={() =>
                                          void setRoleModel(item.role, selectedProvider.id, t.id)
                                        }
                                      >
                                        {t.effortLabel}
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* Group 2: Connected & Supported Local CLI Engines */}
                <section className="mc-settings-group" aria-label="本地 AI 引擎">
                  <div className="mc-settings-group-head">
                    <h3 className="mc-settings-group-title">已支持引擎</h3>
                    <span className="mc-settings-group-sub">
                      已接入 {connectedCount} / {providers.length}
                    </span>
                  </div>

                  <div className="mc-settings-card mc-settings-list-card">
                    {providers.map((p) => {
                      const isExpanded = expandedCliId === p.id;
                      const modelsOpen = expandedModelsCliId === p.id;
                      const rolePanelOpen = expandedRoleCliId === p.id;
                      const isBusy = testingProviderId === p.id;
                      const setupState = providerSetupStates[p.id];
                      const isSetupActive = Boolean(
                        setupState &&
                          (setupState.phase === 'checking' ||
                            setupState.phase === 'installing' ||
                            setupState.phase === 'awaiting_qr' ||
                            setupState.phase === 'awaiting_login' ||
                            setupState.phase === 'verifying')
                      );
                      const showSetupCard = Boolean(
                        setupState &&
                          setupState.phase !== 'idle' &&
                          !(setupState.phase === 'connected' && p.connected)
                      );
                      const draft = getPathDraft(p.id, p.customPath || p.binaryPath || '');
                      const trimmedDraft = draft.trim();
                      const connectCustomPath =
                        trimmedDraft &&
                        (!p.installed || Boolean(p.customPath) || trimmedDraft !== (p.binaryPath || ''))
                          ? trimmedDraft
                          : undefined;
                      const needsAuth = p.installed && !p.connected && p.authenticated === false;
                      const needsInstall = !p.installed && !connectCustomPath;
                      const canAutoSetup = Boolean(p.setup?.canAutoInstall || needsAuth);
                      const testRes = lastTestResult[p.id];
                      const supportedRoles = ROLE_META.filter((r) => p.capabilities[r.role]);
                      const capsText = [
                        p.capabilities.imageGen ? '生图' : '',
                        p.capabilities.analysis ? '分析' : '',
                        p.capabilities.chat ? '对话' : '',
                      ]
                        .filter(Boolean)
                        .join(' · ');

                      const setupStatusTag =
                        setupState?.phase === 'installing'
                          ? '安装中'
                          : setupState?.phase === 'awaiting_qr'
                            ? '等待扫码'
                            : setupState?.phase === 'awaiting_login'
                              ? '等待登录'
                              : setupState?.phase === 'verifying' || setupState?.phase === 'checking'
                                ? '检测中'
                                : null;

                      const handleStartOneClick = () => {
                        setExpandedCliId(p.id);
                        setExpandedModelsCliId(null);
                        setExpandedRoleCliId(null);
                        void startProviderSetup(p.id, connectCustomPath);
                      };

                      return (
                        <div key={p.id} className="mc-engine-list-item">
                          <div
                            className="mc-engine-row"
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
                            <div className="mc-row-leading">
                              <span className="mc-row-icon-box is-brand">
                                <ModelBrandIcon provider={p.id} preferProvider size={16} />
                              </span>
                              <div className="mc-row-text">
                                <div className="mc-row-title-line">
                                  <span className="mc-row-title">{p.name}</span>
                                  {p.version && <span className="mc-row-ver">v{p.version}</span>}
                                  {p.connected && <span className="mc-status-tag is-ok">已接入</span>}
                                  {needsAuth && !isSetupActive && (
                                    <span className="mc-status-tag is-warn">待登录</span>
                                  )}
                                </div>
                                <span className="mc-row-desc">
                                  {capsText || p.description}
                                </span>
                              </div>
                            </div>

                            <div className="mc-engine-row-actions" onClick={(e) => e.stopPropagation()}>
                              {isSetupActive ? (
                                <button
                                  type="button"
                                  className="nc-btn"
                                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                                  onClick={() => setExpandedCliId(p.id)}
                                >
                                  <Loader2 size={11} className="nc-spin" />
                                  {setupStatusTag || '接入中'}
                                </button>
                              ) : p.connected ? (
                                <button
                                  type="button"
                                  className="nc-btn"
                                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                                  onClick={() => void disconnectProvider(p.id)}
                                >
                                  <Unlink2 size={11} /> 断开
                                </button>
                              ) : needsInstall && canAutoSetup ? (
                                <button
                                  type="button"
                                  className="nc-btn nc-btn-cta"
                                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                                  onClick={handleStartOneClick}
                                >
                                  <ArrowDownToLine size={11} /> 一键接入
                                </button>
                              ) : needsAuth ? (
                                <button
                                  type="button"
                                  className="nc-btn nc-btn-cta"
                                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                                  onClick={handleStartOneClick}
                                >
                                  {p.setup?.loginMode === 'qr' ? (
                                    <>
                                      <QrCode size={11} /> 扫码登录
                                    </>
                                  ) : (
                                    <>
                                      <Link2 size={11} /> 登录接入
                                    </>
                                  )}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="nc-btn nc-btn-cta"
                                  style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                                  disabled={isBusy}
                                  onClick={() => void connectProvider(p.id, connectCustomPath)}
                                >
                                  {isBusy ? (
                                    <Loader2 size={11} className="nc-spin" />
                                  ) : (
                                    <Link2 size={11} />
                                  )}
                                  接入
                                </button>
                              )}

                              <button
                                type="button"
                                className="nc-tool-btn"
                                style={{ width: 26, height: 26 }}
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
                            <div className="mc-engine-drawer">
                              {showSetupCard && setupState && (
                                <div
                                  className={`mc-cli-setup-card ${
                                    setupState.phase === 'error' ? 'is-error' : ''
                                  }`}
                                >
                                  {setupState.phase === 'awaiting_qr' ? (
                                    <div className="mc-cli-qr-layout">
                                      <div className="mc-cli-qr-box">
                                        {setupState.qrDataUrl ? (
                                          <img
                                            src={setupState.qrDataUrl}
                                            alt={`${p.name} 登录二维码`}
                                            className="mc-cli-qr-img"
                                          />
                                        ) : (
                                          <div className="mc-cli-qr-loading">
                                            <Loader2 size={20} className="nc-spin" />
                                            <span>生成二维码…</span>
                                          </div>
                                        )}
                                      </div>
                                      <div className="mc-cli-qr-info">
                                        <div className="mc-cli-setup-title">{setupState.stepLabel}</div>
                                        {setupState.detail && (
                                          <div className="mc-cli-setup-detail">{setupState.detail}</div>
                                        )}
                                        <div className="mc-cli-setup-actions">
                                          <button
                                            type="button"
                                            className="nc-btn"
                                            style={{ height: 26, fontSize: 11.5 }}
                                            onClick={handleStartOneClick}
                                          >
                                            <RefreshCw size={11} /> 刷新二维码
                                          </button>
                                          <button
                                            type="button"
                                            className="nc-btn"
                                            style={{ height: 26, fontSize: 11.5 }}
                                            onClick={() => void cancelProviderSetup(p.id)}
                                          >
                                            取消
                                          </button>
                                        </div>
                                      </div>
                                    </div>
                                  ) : (
                                    <>
                                      <div className="mc-cli-setup-head">
                                        {setupState.phase === 'error' ? (
                                          <AlertCircle
                                            size={14}
                                            style={{ color: 'var(--nc-danger)', flexShrink: 0 }}
                                          />
                                        ) : (
                                          <Loader2
                                            size={14}
                                            className="nc-spin"
                                            style={{ color: 'var(--nc-text)', flexShrink: 0 }}
                                          />
                                        )}
                                        <span className="mc-cli-setup-title">{setupState.stepLabel}</span>
                                      </div>
                                      {setupState.detail && (
                                        <div className="mc-cli-setup-detail">{setupState.detail}</div>
                                      )}
                                      {setupState.logs && setupState.logs.length > 0 && (
                                        <div className="mc-cli-setup-log">
                                          {setupState.logs.slice(-2).join('\n')}
                                        </div>
                                      )}
                                      <div className="mc-cli-setup-actions">
                                        {setupState.phase === 'awaiting_login' && setupState.loginUrl && (
                                          <button
                                            type="button"
                                            className="nc-btn nc-btn-cta"
                                            style={{ height: 26, fontSize: 11.5 }}
                                            onClick={() =>
                                              void desktopClient.openExternalUrl(setupState.loginUrl!)
                                            }
                                          >
                                            <ExternalLink size={11} /> 打开登录页
                                          </button>
                                        )}
                                        {setupState.phase === 'awaiting_login' &&
                                          p.setup?.loginMode === 'terminal' && (
                                            <button
                                              type="button"
                                              className="nc-btn nc-btn-cta"
                                              style={{ height: 26, fontSize: 11.5 }}
                                              onClick={() =>
                                                void openProviderTerminalLogin(p.id, connectCustomPath)
                                              }
                                            >
                                              <Terminal size={11} /> 打开终端登录
                                            </button>
                                          )}
                                        {setupState.phase === 'awaiting_login' && (
                                          <button
                                            type="button"
                                            className="nc-btn"
                                            style={{ height: 26, fontSize: 11.5 }}
                                            onClick={() =>
                                              void verifyProviderSetup(p.id, connectCustomPath)
                                            }
                                          >
                                            <Check size={11} /> 检查登录状态
                                          </button>
                                        )}
                                        {setupState.phase === 'error' && (
                                          <button
                                            type="button"
                                            className="nc-btn nc-btn-cta"
                                            style={{ height: 26, fontSize: 11.5 }}
                                            onClick={handleStartOneClick}
                                          >
                                            <RotateCw size={11} /> 重试
                                          </button>
                                        )}
                                        {setupState.phase === 'error' && setupState.manualUrl && (
                                          <button
                                            type="button"
                                            className="nc-btn"
                                            style={{ height: 26, fontSize: 11.5 }}
                                            onClick={() =>
                                              void desktopClient.openExternalUrl(setupState.manualUrl!)
                                            }
                                          >
                                            <ExternalLink size={11} />
                                            {setupState.manualUrl.includes('nodejs.org')
                                              ? '下载 Node.js'
                                              : '查看安装说明'}
                                          </button>
                                        )}
                                        <button
                                          type="button"
                                          className="nc-btn"
                                          style={{ height: 26, fontSize: 11.5 }}
                                          onClick={() => void cancelProviderSetup(p.id)}
                                        >
                                          {setupState.phase === 'error' ? '关闭' : '取消'}
                                        </button>
                                      </div>
                                    </>
                                  )}
                                </div>
                              )}

                              {!showSetupCard && !p.connected && (needsInstall || needsAuth) && (
                                <div className="mc-cli-setup-hint">
                                  <span>
                                    {needsInstall
                                      ? `${p.setup?.installSummary || '支持自动下载安装'}；${p.setup?.loginSummary || '安装完成后引导登录'}。`
                                      : p.authMessage ||
                                        p.setup?.loginSummary ||
                                        '点击右侧按钮完成登录后即可接入。'}
                                  </span>
                                </div>
                              )}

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
                                  placeholder={`自动探测 ${p.command}，或指定可执行文件路径`}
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
                                  {isBusy ? (
                                    <Loader2 size={11} className="nc-spin" />
                                  ) : (
                                    <Check size={11} />
                                  )}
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
                                      <span>按任务指定此引擎</span>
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
                                            <div
                                              key={item.role}
                                              style={{ display: 'flex', flexDirection: 'column', gap: 5 }}
                                            >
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
                                                  triggerModel={
                                                    isBoundHere ? activeSel?.tier.id || recId : undefined
                                                  }
                                                  triggerProvider={p.id}
                                                  triggerPreferProvider={!isBoundHere}
                                                  options={[
                                                    ...(!isBoundHere
                                                      ? [
                                                          {
                                                            value: '__unset__',
                                                            label: '未指定此引擎',
                                                            provider: p.id,
                                                            preferProvider: true,
                                                          },
                                                        ]
                                                      : []),
                                                    {
                                                      value: '__auto__',
                                                      label: recLabel
                                                        ? `自动推荐（${recLabel}）`
                                                        : '自动推荐',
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
                                            </div>
                                          );
                                        });
                                      })()}
                                    </div>
                                  )}
                                </div>
                              )}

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
                                        可用模型（{cliGroups.length}）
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
                </section>
              </div>
            )}

            {/* Pane 2: General Settings (Appearance + Workspace Directory + Local Service) */}
            {activeNav === 'general' && (
              <div className="mc-settings-pane" data-testid="settings-general-pane">
                {/* Group 1: Appearance & Interface */}
                <section className="mc-settings-group" aria-label="外观与界面">
                  <div className="mc-settings-group-head">
                    <h3 className="mc-settings-group-title">外观与界面</h3>
                  </div>

                  <div className="mc-settings-card mc-settings-list-card">
                    <div className="mc-settings-list-row">
                      <div className="mc-row-leading">
                        <span className="mc-row-icon-box">
                          {theme === 'dark' ? <Moon size={14} /> : <Sun size={14} />}
                        </span>
                        <div className="mc-row-text">
                          <span className="mc-row-title">界面外观</span>
                          <span className="mc-row-desc">切换纯中性深色或浅色工作台主题</span>
                        </div>
                      </div>

                      <div className="mc-effort-seg" role="radiogroup" aria-label="界面外观">
                        <button
                          type="button"
                          role="radio"
                          aria-checked={theme === 'dark'}
                          className={`mc-effort-btn ${theme === 'dark' ? 'is-active' : ''}`}
                          onClick={() => setTheme('dark')}
                        >
                          深色
                        </button>
                        <button
                          type="button"
                          role="radio"
                          aria-checked={theme === 'light'}
                          className={`mc-effort-btn ${theme === 'light' ? 'is-active' : ''}`}
                          onClick={() => setTheme('light')}
                        >
                          浅色
                        </button>
                      </div>
                    </div>

                    <div className="mc-settings-list-row">
                      <div className="mc-row-leading">
                        <span className="mc-row-icon-box">
                          <Layers size={14} />
                        </span>
                        <div className="mc-row-text">
                          <span className="mc-row-title">工作区目录侧边栏</span>
                          <span className="mc-row-desc">在画布与图库左侧显示树状目录与并发状态</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        role="switch"
                        aria-checked={sidebarOpen}
                        className={`mc-switch ${sidebarOpen ? 'is-on' : ''}`}
                        onClick={() => setSidebarOpen(!sidebarOpen)}
                        aria-label="切换左侧目录侧边栏"
                      >
                        <span className="mc-switch-thumb" />
                      </button>
                    </div>
                  </div>
                </section>

                {/* Group 2: Local Workspace & Storage */}
                <section className="mc-settings-group" aria-label="本地存储与目录">
                  <div className="mc-settings-group-head">
                    <h3 className="mc-settings-group-title">本地存储</h3>
                  </div>

                  <div className="mc-settings-card mc-settings-list-card">
                    <div className="mc-settings-list-row is-column">
                      <div className="mc-row-text">
                        <span className="mc-row-title">默认工作空间目录</span>
                        <span className="mc-row-desc">所有新建项目文件夹与配置默认保存在此本地目录</span>
                      </div>
                      <div className="mc-path-editor">
                        <input
                          className="nc-input"
                          style={{
                            height: 28,
                            fontSize: 11.5,
                            fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                          }}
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

                    <div className="mc-settings-list-row">
                      <div className="mc-row-text" style={{ minWidth: 0, flex: 1 }}>
                        <span className="mc-row-title">项目清单（projects.json）</span>
                        <span
                          className="nc-mono-path"
                          style={{ maxWidth: '100%', textAlign: 'left' }}
                          title={
                            runtimeInfo?.projectsRegistryPath ||
                            (workspaceDir ? `${workspaceDir.replace(/[\\/]+$/, '')}/projects.json` : '')
                          }
                        >
                          {runtimeInfo?.projectsRegistryPath ||
                            (workspaceDir ? `${workspaceDir.replace(/[\\/]+$/, '')}/projects.json` : '未生成')}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="nc-btn"
                        style={{ height: 26, padding: '0 9px', fontSize: 11, flexShrink: 0 }}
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
                </section>

                {/* Group 3: Local Service & Developer Mode */}
                <section className="mc-settings-group" aria-label="本地服务">
                  <div className="mc-settings-group-head">
                    <h3 className="mc-settings-group-title">本地服务</h3>
                  </div>

                  <div className="mc-settings-card mc-settings-list-card">
                    <div className="mc-settings-list-row">
                      <div className="mc-row-text">
                        <span className="mc-row-title">运行端口</span>
                        <span className="nc-mono-path" style={{ textAlign: 'left' }}>
                          {runtimeInfo?.httpOrigin || '未启动'}
                        </span>
                      </div>
                      <div className="nc-row" style={{ gap: 6, flexShrink: 0 }}>
                        <button
                          type="button"
                          className="nc-btn"
                          style={{ height: 26, padding: '0 9px', fontSize: 11.5 }}
                          onClick={() => void restartService()}
                        >
                          <RotateCw size={11} /> {desktopClient.isElectron ? '热重启' : '重连'}
                        </button>
                      </div>
                    </div>

                    {desktopClient.isElectron && (
                      <div className="mc-settings-list-row is-column">
                        <button
                          type="button"
                          className="mc-sub-collapse-trigger"
                          style={{ padding: 0 }}
                          aria-expanded={devExpanded}
                          onClick={() => setDevExpanded((v) => !v)}
                        >
                          <span className="nc-row" style={{ gap: 8 }}>
                            <span className="mc-row-title">开发者本机热更新</span>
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
                </section>
              </div>
            )}

            {/* Pane 3: About Anvel — Updates & Changelog + Product Philosophy + Naming & Icon Inspiration */}
            {activeNav === 'about' && (
              <div className="mc-settings-pane mc-about-page" data-testid="settings-about-page">
                {/* 1. Brand Header + Live Update Center */}
                <div
                  className={`mc-about-hero-card ${hasUpdate ? 'is-update-ready' : ''}`}
                  data-testid="settings-version-card"
                >
                  <div className="mc-about-hero-top">
                    <div className="mc-about-brand-lockup">
                      <div className="mc-about-logo-frame">
                        <AnvelMark size={44} />
                      </div>
                      <div className="mc-about-brand-copy">
                        <div className="mc-about-brand-row">
                          <strong className="mc-about-brand-name">Anvel</strong>
                          <span className="mc-about-phonetic">/ˈæn.vel/</span>
                          <span className="mc-version-code" data-testid="settings-version-code">
                            v{currentVersion}
                          </span>
                          {updateState?.isHotUpdated && <span className="mc-cap-tag">热更新</span>}
                          {desktopClient.isElectron && updateStatus !== 'idle' && (
                            <span
                              className={`mc-version-status-pill ${
                                updateStatus === 'up-to-date'
                                  ? 'is-ok'
                                  : hasUpdate
                                    ? 'is-highlight'
                                    : updateStatus === 'error'
                                      ? 'is-error'
                                      : ''
                              }`}
                              data-testid="settings-version-status"
                            >
                              {updateStatus === 'checking' ? (
                                <>
                                  <Loader2 size={10} className="nc-spin" /> 检查中…
                                </>
                              ) : updateStatus === 'up-to-date' ? (
                                <>
                                  <Check size={10} /> 已是最新
                                </>
                              ) : updateStatus === 'available' && updateState?.latestVersion ? (
                                <>发现新版 v{updateState.latestVersion}</>
                              ) : updateStatus === 'downloading' ? (
                                <>
                                  <Loader2 size={10} className="nc-spin" /> 下载中{' '}
                                  {updateState?.percent || 0}%
                                </>
                              ) : updateStatus === 'installing' ? (
                                <>
                                  <Loader2 size={10} className="nc-spin" /> 安装中…
                                </>
                              ) : updateStatus === 'ready-to-restart' &&
                                updateState?.stagedVersion ? (
                                <>v{updateState.stagedVersion} 待重启</>
                              ) : updateStatus === 'shell-upgrade-required' &&
                                updateState?.latestVersion ? (
                                <>需新版安装包 v{updateState.latestVersion}</>
                              ) : updateStatus === 'error' ? (
                                '检查失败'
                              ) : null}
                            </span>
                          )}
                        </div>
                        <p className="mc-about-tagline">
                          纯本地桌面端节点式 AI 图像创作无限画布
                        </p>
                      </div>
                    </div>

                    <a
                      href={GITHUB_REPO_URL}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="nc-btn mc-about-github-btn"
                      data-testid="about-github-link"
                      title="在新标签页打开 GitHub 项目说明"
                      onClick={(e) => {
                        if (desktopClient.isElectron) {
                          e.preventDefault();
                          openExternal(GITHUB_REPO_URL);
                        }
                      }}
                    >
                      <svg
                        width="13"
                        height="13"
                        viewBox="0 0 24 24"
                        fill="currentColor"
                        aria-hidden="true"
                      >
                        <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0 1 12 6.844a9.59 9.59 0 0 1 2.504.337c1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.02 10.02 0 0 0 22 12.017C22 6.484 17.522 2 12 2Z" />
                      </svg>
                      <span>GitHub</span>
                      <ExternalLink size={11} />
                    </a>
                  </div>

                  <div className="mc-about-update-bar">
                    <span
                      className={`mc-about-update-hint ${
                        updateStatus === 'error' ? 'mc-version-error-text' : ''
                      }`}
                    >
                      {!desktopClient.isElectron ? (
                        <>桌面端支持 {releaseInlineLink} 自动检测与一键防变砖热更新</>
                      ) : updateStatus === 'error' && updateState?.error ? (
                        updateState.error
                      ) : updateStatus === 'available' && updateState?.latestVersion ? (
                        <>
                          来自 {releaseInlineLink} · 可一键热更新至 v{updateState.latestVersion}
                          （自动校验并保留全部本地项目）
                        </>
                      ) : updateStatus === 'ready-to-restart' && updateState?.stagedVersion ? (
                        <>v{updateState.stagedVersion} 已校验就绪，点击立即重启即可生效</>
                      ) : updateStatus === 'up-to-date' ? (
                        <>
                          {releaseInlineLink} 远端最新 v{updateState?.latestVersion || currentVersion}
                          {checkedAtText ? ` · 检查于 ${checkedAtText}` : ''}
                        </>
                      ) : updateState?.configured ? (
                        <>
                          更新源：{releaseInlineLink}
                          {checkedAtText ? ` · 检查于 ${checkedAtText}` : ''}
                        </>
                      ) : (
                        <>未配置 {releaseInlineLink} 更新源（点击「更新源」填写 owner/repo）</>
                      )}
                    </span>

                    <div className="nc-row" style={{ gap: 6, flexShrink: 0, flexWrap: 'wrap' }}>
                      {desktopClient.isElectron &&
                        updateStatus === 'available' &&
                        updateState?.latestVersion && (
                          <button
                            type="button"
                            className="nc-btn nc-btn-cta"
                            style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                            onClick={() => void startAppUpdate()}
                          >
                            <ArrowDownToLine size={11.5} /> 立即更新
                          </button>
                        )}
                      {desktopClient.isElectron && updateStatus === 'ready-to-restart' && (
                        <button
                          type="button"
                          className="nc-btn nc-btn-cta"
                          style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                          onClick={() => void restartToApplyUpdate()}
                        >
                          <RotateCw size={11.5} /> 立即重启
                        </button>
                      )}
                      {desktopClient.isElectron && updateStatus === 'shell-upgrade-required' && (
                        <button
                          type="button"
                          className="nc-btn nc-btn-cta"
                          style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                          onClick={() => void openUpdateReleaseUrl(releaseHref)}
                        >
                          <ExternalLink size={11.5} /> 前往下载
                        </button>
                      )}
                      <button
                        type="button"
                        className="nc-btn"
                        data-testid="manual-check-update-btn"
                        style={{ height: 26, padding: '0 10px', fontSize: 11.5 }}
                        disabled={isUpdateBusy}
                        onClick={() => void checkForUpdates(true)}
                      >
                        {isCheckingUpdate ? (
                          <>
                            <Loader2 size={11.5} className="nc-spin" /> 检查中…
                          </>
                        ) : (
                          <>
                            <RefreshCw size={11.5} /> 检查更新
                          </>
                        )}
                      </button>
                      {desktopClient.isElectron && (
                        <button
                          type="button"
                          className="nc-btn"
                          style={{ height: 26, padding: '0 8px', fontSize: 11.5 }}
                          aria-expanded={updateSourceExpanded}
                          onClick={() => setUpdateSourceExpanded((v) => !v)}
                        >
                          更新源
                          <ChevronDown
                            size={11}
                            className={`mc-chevron ${updateSourceExpanded ? 'is-open' : ''}`}
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  {desktopClient.isElectron &&
                    (updateStatus === 'downloading' || updateStatus === 'installing') && (
                      <div
                        className={`mc-update-progress-track ${
                          updateStatus === 'installing' || !(updateState?.totalBytes || 0)
                            ? 'is-indeterminate'
                            : ''
                        }`}
                      >
                        <div
                          className="mc-update-progress-fill"
                          style={{
                            width:
                              updateStatus === 'installing'
                                ? '100%'
                                : `${Math.max(4, updateState?.percent || 0)}%`,
                          }}
                        />
                      </div>
                    )}

                  {hasUpdate && updateState?.notes && updateState.notes.length > 0 && (
                    <div className="mc-about-incoming-notes">
                      <div className="mc-about-incoming-head">
                        <span>
                          新版本 v{updateState.latestVersion || updateState.stagedVersion} 更新内容
                        </span>
                      </div>
                      <ul className="mc-about-notes-list">
                        {updateState.notes.map((note, idx) => (
                          <li key={idx}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {desktopClient.isElectron && updateSourceExpanded && (
                    <div className="mc-path-editor" style={{ paddingTop: 4 }}>
                      <input
                        className="nc-input"
                        style={{
                          height: 28,
                          fontSize: 11.5,
                          fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                        }}
                        placeholder="heyMeons/meon-canvas 或 https://.../latest.json"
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

                {/* 2. Per-Version Release Notes Timeline */}
                <section className="mc-about-block" aria-label="版本更新说明">
                  <div className="mc-about-block-head">
                    <h3 className="mc-about-block-title">版本更新说明</h3>
                    <span className="mc-about-block-sub">
                      每次发布自动随更新包同步各版核心变更
                    </span>
                  </div>
                  <div className="mc-release-timeline" data-testid="about-release-timeline">
                    {mergedReleaseNotes.map((entry, idx) => {
                      const isCurrent = entry.version === currentVersion;
                      const isOpen =
                        expandedReleaseVer === entry.version ||
                        (expandedReleaseVer === null && idx === 0);
                      return (
                        <div
                          key={entry.version}
                          className={`mc-release-item ${isOpen ? 'is-open' : ''}`}
                        >
                          <button
                            type="button"
                            className="mc-release-head"
                            aria-expanded={isOpen}
                            onClick={() =>
                              setExpandedReleaseVer((cur) =>
                                cur === entry.version ? '' : entry.version
                              )
                            }
                          >
                            <div className="mc-release-head-left">
                              <span className="mc-release-ver">v{entry.version}</span>
                              {isCurrent && <span className="mc-cap-tag">当前</span>}
                              <span className="mc-release-title">{entry.title}</span>
                            </div>
                            <div className="mc-release-head-right">
                              {entry.date && <span className="mc-release-date">{entry.date}</span>}
                              <ChevronDown
                                size={13}
                                className={`mc-chevron ${isOpen ? 'is-open' : ''}`}
                              />
                            </div>
                          </button>

                          {isOpen && (
                            <div className="mc-release-body">
                              {entry.summary && (
                                <p className="mc-release-summary">{entry.summary}</p>
                              )}
                              {entry.highlights.length > 0 && (
                                <ul className="mc-about-notes-list">
                                  {entry.highlights.map((h, hIdx) => (
                                    <li key={hIdx}>{h}</li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>

                {/* 3. Product Introduction */}
                <section className="mc-about-block" aria-label="产品介绍">
                  <div className="mc-about-block-head">
                    <h3 className="mc-about-block-title">产品介绍</h3>
                    <span className="mc-about-block-sub">为什么做 Anvel</span>
                  </div>
                  <div className="mc-about-pillars">
                    <div className="mc-about-pillar">
                      <div className="mc-about-pillar-title">打破额度门槛，复用已有会员</div>
                      <p className="mc-about-pillar-desc">
                        不收平台抽成、不强制另购按张积分，直接调用你本机已登录的 Agent CLI 会员（豆包 Seedream、Antigravity、Codex、Claude Code、Gemini CLI），零额外订阅即可畅用无限画布。
                      </p>
                    </div>
                    <div className="mc-about-pillar">
                      <div className="mc-about-pillar-title">上下文精准隔离，越改越轻快</div>
                      <p className="mc-about-pillar-desc">
                        将传统线性对话框拆解为独立节点与显式连线——发给模型的只有当前直连的参考图与指令，彻底卸下冗长历史对话包袱，出图更稳、不跑偏、不拖慢。
                      </p>
                    </div>
                    <div className="mc-about-pillar">
                      <div className="mc-about-pillar-title">文件夹即项目，所见即所得 Mix</div>
                      <p className="mc-about-pillar-desc">
                        所有画板、原图资产、版本与对话均以明文保存在本地文件夹，拷走即备份；自由混搭不同图像的主体、服装、滤镜与零依赖本地 Skill，并在画布与图库间无缝切换。
                      </p>
                    </div>
                  </div>
                </section>

                {/* 4. Naming, Icon & Video Inspiration */}
                <section className="mc-about-block" aria-label="灵感来源">
                  <div className="mc-about-block-head">
                    <h3 className="mc-about-block-title">灵感来源</h3>
                  </div>

                  <div className="mc-about-origin-grid">
                    <div className="mc-about-origin-card">
                      <div className="mc-about-origin-kicker">命名灵感 · 空间嵌套</div>
                      <div className="mc-about-etymology" aria-label="Angel 与 Devil 重组为 Anvel">
                        <span className="mc-ety-root">Angel</span>
                        <span className="mc-ety-op">×</span>
                        <span className="mc-ety-root">Devil</span>
                        <span className="mc-ety-op">→</span>
                        <span className="mc-ety-word">
                          <span>An</span>
                          <span className="mc-ety-v">v</span>
                          <span>el</span>
                        </span>
                      </div>
                      <p className="mc-about-origin-desc">
                        提炼 <strong>Angel（天使）</strong> 与 <strong>Devil（恶魔）</strong> 的核心音节重组为 5 字母原创词，将 Devil 最具锐度的字母 <strong>v</strong> 精准嵌入 Angel 首尾之间（<span className="mc-nowrap">An + v + el</span>）。尾音收敛为 <strong className="mc-nowrap">-vel</strong>，避开负面联想与铁砧词义，保留经典天使后缀 <strong className="mc-nowrap">-el</strong> 的留白与克制。
                      </p>
                    </div>

                    <div className="mc-about-origin-card">
                      <div className="mc-about-origin-kicker">图标灵感 · 双角入环</div>
                      <div className="mc-about-icon-story">
                        <div className="mc-about-icon-showcase">
                          <AnvelMark size={52} />
                        </div>
                        <p className="mc-about-origin-desc">
                          图形与字母 <strong>v</strong> 构成视觉同构：锐利的恶魔双角穿插互锁在圆满的天使光环之中，以深底流光与全彩镭射折射对立共生的创作张力。
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="mc-about-duality">
                    <div className="mc-duality-col">
                      <div className="mc-duality-head">
                        <AngelHaloIcon size={15} />
                        <strong>Angel · 天使</strong>
                        <span>秩序、理性与守护</span>
                      </div>
                      <p>
                        纯本地明文文件夹存储、零云端锁死、节点级上下文隔离、守护原图构图与光影氛围，以及复用已有会员的克制理性。
                      </p>
                    </div>
                    <div className="mc-duality-col">
                      <div className="mc-duality-head">
                        <DevilHornsIcon size={15} />
                        <strong>Devil · 恶魔</strong>
                        <span>直觉、锋芒与破界</span>
                      </div>
                      <p>
                        打破线性对话框的束缚，用自由连线把不同人物、风格与本地 Skill 大胆碰撞 Mix，在同一块画布上让<span className="mc-nowrap">「控制」</span>与<span className="mc-nowrap">「破界」</span>共生出全新画面。
                      </p>
                    </div>
                  </div>

                  <a
                    href={BILIBILI_INSPIRATION_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mc-about-video-card"
                    data-testid="about-inspiration-video-card"
                    onClick={(e) => {
                      if (desktopClient.isElectron) {
                        e.preventDefault();
                        openExternal(BILIBILI_INSPIRATION_URL);
                      }
                    }}
                  >
                    <div className="mc-about-video-head">
                      <span className="mc-about-video-kicker">
                        <Play size={11} />
                        <span>视频灵感 · Bilibili</span>
                      </span>
                      <span className="mc-about-video-cta">
                        前往 B 站观看 <ExternalLink size={11} />
                      </span>
                    </div>
                    <div className="mc-about-video-body">
                      <div className="mc-about-video-thumb">
                        <img
                          src={inspirationVideoCoverUrl}
                          alt="【TF家族】2026新年音乐会「荣耀」:《来自天堂的魔鬼》纯享版（DAY2）视频封面"
                          className="mc-about-video-cover"
                          draggable={false}
                        />
                        <span className="mc-about-video-duration">04:41</span>
                      </div>
                      <div className="mc-about-video-info">
                        <div className="mc-about-video-title">
                          【TF家族】2026新年音乐会「荣耀」:《来自天堂的魔鬼》纯享版（DAY2）
                        </div>
                        <div className="mc-about-video-meta">
                          <span>UP 主：TF家族</span>
                          <span>·</span>
                          <span>2026-01-16</span>
                          <span>·</span>
                          <span>音乐现场</span>
                          <span>·</span>
                          <span className="mc-about-video-bv">BV1h1kcBfEuJ</span>
                        </div>
                        <p className="mc-about-video-note">
                          这个视频也是这个产品的灵感来源。舞台以暗调光影、阶梯钢琴与黑白双色编排演绎《来自天堂的魔鬼》，呼应 Anvel（Angel × Devil）对立共生的创作意象。
                        </p>
                      </div>
                    </div>
                  </a>
                </section>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
