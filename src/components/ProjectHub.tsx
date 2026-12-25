import { useState, type FormEvent } from 'react';
import {
  Check,
  Edit3,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Maximize2,
  Minimize2,
  Moon,
  Plus,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';
import type { ProjectSummary } from '../types';
import { MeonMark } from './MeonMark';

function formatRelativeTime(iso?: string): string {
  if (!iso) return '刚刚';
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(iso);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

function compactPath(fullPath: string): string {
  if (!fullPath) return '默认目录';
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return fullPath;
  return `…/${parts.slice(-2).join('/')}`;
}

export function ProjectHub() {
  const workspaceDir = useCanvasStore((s) => s.workspaceDir);
  const projects = useCanvasStore((s) => s.projects);
  const projectsLoading = useCanvasStore((s) => s.projectsLoading);
  const providers = useCanvasStore((s) => s.providers);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);
  const theme = useCanvasStore((s) => s.theme);

  const createProject = useCanvasStore((s) => s.createProject);
  const openProject = useCanvasStore((s) => s.openProject);
  const renameProject = useCanvasStore((s) => s.renameProject);
  const deleteProject = useCanvasStore((s) => s.deleteProject);
  const changeWorkspaceDir = useCanvasStore((s) => s.changeWorkspaceDir);
  const openInFileManager = useCanvasStore((s) => s.openInFileManager);
  const toggleSettings = useCanvasStore((s) => s.toggleSettings);
  const setSettingsOpen = useCanvasStore((s) => s.setSettingsOpen);
  const toggleTheme = useCanvasStore((s) => s.toggleTheme);
  const toggleFullscreen = useCanvasStore((s) => s.toggleFullscreen);

  const [modalMode, setModalMode] = useState<'create' | 'rename' | 'delete' | null>(null);
  const [targetProject, setTargetProject] = useState<ProjectSummary | null>(null);
  const [nameInput, setNameInput] = useState('');

  const connectedCount = providers.filter((p) => p.connected && p.installed).length;
  const installedCount = providers.filter((p) => p.installed).length;

  const openCreateModal = () => {
    setTargetProject(null);
    setNameInput(`项目 ${projects.length + 1}`);
    setModalMode('create');
  };

  const openRenameModal = (proj: ProjectSummary) => {
    setTargetProject(proj);
    setNameInput(proj.name);
    setModalMode('rename');
  };

  const openDeleteModal = (proj: ProjectSummary) => {
    setTargetProject(proj);
    setModalMode('delete');
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (modalMode === 'create') {
      const clean = nameInput.trim();
      if (!clean) return;
      setModalMode(null);
      await createProject(clean);
    } else if (modalMode === 'rename' && targetProject) {
      const clean = nameInput.trim();
      if (!clean) return;
      setModalMode(null);
      await renameProject(targetProject.id, clean);
    } else if (modalMode === 'delete' && targetProject) {
      setModalMode(null);
      await deleteProject(targetProject.id);
    }
  };

  const hasProjects = projects.length > 0;

  return (
    <div className="mc-hub">
      <header className="mc-hub-header">
        <div className="mc-hub-brand-group">
          <div className="mc-hub-brand">
            <MeonMark size={20} />
            <span>Meon Canvas</span>
          </div>
          {workspaceDir && (
            <button
              type="button"
              className="mc-hub-path-btn nc-tip nc-tip-bottom"
              data-tip={`打开工作目录：${workspaceDir}`}
              onClick={() => void openInFileManager(workspaceDir)}
            >
              <FolderOpen size={13} />
              <span>{compactPath(workspaceDir)}</span>
            </button>
          )}
        </div>

        <div className="mc-hub-actions">
          <button
            type="button"
            className={`mc-cli-pill ${connectedCount === 0 ? 'needs-setup' : ''}`}
            onClick={() => setSettingsOpen(true)}
          >
            <span
              className="nc-dot"
              style={{
                background:
                  connectedCount > 0
                    ? 'var(--nc-ok)'
                    : installedCount > 0
                      ? 'var(--nc-text-muted)'
                      : 'var(--nc-danger)',
              }}
            />
            <span>
              {connectedCount > 0
                ? `已接入 ${connectedCount} 个 CLI`
                : installedCount > 0
                  ? `检测到 ${installedCount} 个 CLI`
                  : '配置本机 CLI'}
            </span>
          </button>

          {hasProjects && (
            <button type="button" className="mc-primary-btn mc-hub-create-btn" onClick={openCreateModal}>
              <Plus size={14} />
              <span>新建项目</span>
            </button>
          )}

          <div className="mc-shell-inline-controls nc-glass">
            <button
              type="button"
              className="nc-tool-btn nc-tip nc-tip-bottom-right"
              data-tip="设置与本机 CLI (⌘,)"
              onClick={toggleSettings}
              aria-label="设置"
            >
              <Settings size={15} />
            </button>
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
        </div>
      </header>

      <main className={`mc-hub-body ${!hasProjects && !projectsLoading ? 'is-empty' : ''}`}>
        {!hasProjects && !projectsLoading ? (
          <section className="mc-hub-empty">
            <button type="button" className="mc-primary-btn mc-hub-empty-cta" onClick={openCreateModal}>
              <FolderPlus size={16} />
              <span>新建项目</span>
            </button>
            <p className="mc-hub-empty-note">每个项目对应本地工作空间中的一个独立文件夹</p>
            <button
              type="button"
              className="mc-hub-empty-link"
              onClick={() => void changeWorkspaceDir()}
            >
              切换工作目录
            </button>
          </section>
        ) : (
          <section className="mc-project-grid" aria-label="项目列表">
            {projects.map((proj) => (
              <article
                key={proj.id}
                className="mc-project-card"
                onClick={() => void openProject(proj.id)}
              >
                <div className="mc-project-cover">
                  {proj.coverUrl ? (
                    <img src={proj.coverUrl} alt={proj.name} className="mc-project-cover-img" />
                  ) : (
                    <div className="mc-project-cover-empty">
                      <ImageIcon size={24} strokeWidth={1.4} />
                    </div>
                  )}

                  <div
                    className="mc-project-card-tools"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <button
                      type="button"
                      className="mc-card-icon-btn nc-tip"
                      data-tip="打开本地文件夹"
                      onClick={() => void openInFileManager(proj.dirPath)}
                      aria-label="打开本地文件夹"
                    >
                      <FolderOpen size={13} />
                    </button>
                    <button
                      type="button"
                      className="mc-card-icon-btn nc-tip"
                      data-tip="重命名"
                      onClick={() => openRenameModal(proj)}
                      aria-label="重命名项目"
                    >
                      <Edit3 size={13} />
                    </button>
                    <button
                      type="button"
                      className="mc-card-icon-btn is-danger nc-tip"
                      data-tip="删除项目"
                      onClick={() => openDeleteModal(proj)}
                      aria-label="删除项目"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>

                <div className="mc-project-meta">
                  <h2 className="mc-project-name" title={proj.name}>
                    {proj.name}
                  </h2>
                  <div className="mc-project-stats">
                    <span>{proj.canvasCount} 画布 · {proj.imageCount} 图片</span>
                    <span>{formatRelativeTime(proj.updatedAt)}</span>
                  </div>
                </div>
              </article>
            ))}
          </section>
        )}
      </main>

      {modalMode && (
        <div className="nc-lightbox-backdrop" onClick={() => setModalMode(null)}>
          <form
            className="nc-lightbox-card nc-glass mc-modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSubmit(e)}
          >
            <div className="nc-row-between">
              <strong style={{ fontSize: 14 }}>
                {modalMode === 'create' && '新建项目'}
                {modalMode === 'rename' && '重命名项目'}
                {modalMode === 'delete' && '删除项目'}
              </strong>
              <button
                type="button"
                className="nc-tool-btn"
                onClick={() => setModalMode(null)}
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>

            {modalMode === 'delete' && targetProject ? (
              <div className="mc-modal-desc">
                确定删除项目「{targetProject.name}」吗？对应的本地文件夹（{targetProject.folderName}）及其中所有画布和图片将被移除。
              </div>
            ) : (
              <>
                <input
                  className="nc-input"
                  autoFocus
                  value={nameInput}
                  onChange={(e) => setNameInput(e.target.value)}
                  placeholder="输入项目名称..."
                />
                {modalMode === 'create' && (
                  <div className="nc-muted">
                    将在本地工作空间创建同名文件夹，并打开 0 节点空白画布
                  </div>
                )}
              </>
            )}

            <div className="nc-row-between" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button type="button" className="nc-btn" onClick={() => setModalMode(null)}>
                取消
              </button>
              <button
                type="submit"
                className={`nc-btn ${modalMode === 'delete' ? 'nc-btn-danger' : 'nc-btn-cta'}`}
              >
                <Check size={13} />
                {modalMode === 'delete' ? '确认删除' : modalMode === 'create' ? '创建并进入' : '保存'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
