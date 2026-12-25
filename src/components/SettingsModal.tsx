import { useEffect, useState } from 'react';
import {
  Check,
  FolderOpen,
  Link2,
  Loader2,
  Power,
  RefreshCw,
  RotateCw,
  Terminal,
  Unlink2,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import { useCanvasStore } from '../store/canvas-store';
import type { ProviderId } from '../types';

export function SettingsModal() {
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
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
  const chatProvider = useCanvasStore((s) => s.chatProvider);
  const chatModel = useCanvasStore((s) => s.chatModel);
  const setChatModel = useCanvasStore((s) => s.setChatModel);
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

  useEffect(() => {
    setPathDraft(activeProvider?.customPath || activeProvider?.binaryPath || '');
  }, [activeProvider?.id, activeProvider?.customPath, activeProvider?.binaryPath]);

  if (!settingsOpen) return null;

  const hasUnconnectedInstalled = providers.some((p) => p.installed && !p.connected);
  const isTestingActive = Boolean(activeProvider && testingProviderId === activeProvider.id);
  const activeTest = activeProvider ? lastTestResult[activeProvider.id] : undefined;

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
        <div className="nc-chat-header" style={{ padding: '14px 16px' }}>
          <strong style={{ fontSize: 14 }}>设置与本机 CLI 接入</strong>
          <div className="nc-row" style={{ gap: 6 }}>
            {hasUnconnectedInstalled && (
              <button
                type="button"
                className="nc-btn nc-btn-cta"
                style={{ height: 26, fontSize: 11.5 }}
                onClick={() => void connectAllProviders()}
              >
                <Link2 size={12} /> 一键接入全部
              </button>
            )}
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

        <div className="nc-settings-body">
          {/* Section 1: Auto-discovered Local Agent CLIs */}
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
                    <div className="nc-muted" style={{ marginBottom: 6, fontVariantNumeric: 'tabular-nums' }}>
                      可用模型（{activeProvider.models.length} 个 · 点击设为对话默认模型）
                    </div>
                    <div className="nc-model-chip-grid" style={{ maxHeight: 92, overflowY: 'auto' }}>
                      {activeProvider.models.map((m) => {
                        const isActiveChat =
                          chatProvider === activeProvider.id && chatModel === m.id;
                        return (
                          <button
                            key={m.id}
                            type="button"
                            className={`nc-model-chip ${isActiveChat ? 'is-active' : ''}`}
                            onClick={() => {
                              setChatModel(m.id, activeProvider.id);
                              pushToast('success', `默认对话模型已切换为 ${m.label}`);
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
            )}
          </div>

          {/* Section 2: Local Folder Storage & Service Control */}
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
        </div>
      </div>
    </div>
  );
}
