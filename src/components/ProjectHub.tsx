import {
  Fragment,
  useCallback,
  useEffect,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  Check,
  ChevronRight,
  Edit3,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Image as ImageIcon,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  Pin,
  Plus,
  RefreshCw,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import {
  canDropEntryIntoFolder,
  getActiveDraggedEntry,
  isWorkspaceEntryDrag,
  readDraggedEntry,
  setActiveDraggedEntry,
  writeDraggedEntry,
  type DraggedWorkspaceEntry,
} from '../lib/entry-dnd';
import { formatShortcut } from '../lib/shortcuts';
import { useCanvasStore } from '../store/canvas-store';
import type { BoardSummary, FolderSummary } from '../types';
import {
  GlassFolderCard,
  hashString,
  type ArtPreset,
  type FolderFile,
} from './GlassFolderCard';
import { AnvelMark } from './MeonMark';
import { MoveEntryModal } from './MoveEntryModal';

const FOLDER_ART_CYCLE_LIGHT: readonly (ArtPreset | 'none')[] = [
  'aurora',
  'none',
  'dusk',
  'verdant',
  'ember',
];
const FOLDER_ART_CYCLE_DARK: readonly (ArtPreset | 'none')[] = [
  'ember',
  'dusk',
  'aurora',
  'verdant',
  'none',
];

type EntrySummary = FolderSummary | BoardSummary;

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

function parentDirOfAbs(fullPath: string): string {
  const clean = fullPath.replace(/[\\/]+$/, '');
  const idx = Math.max(clean.lastIndexOf('/'), clean.lastIndexOf('\\'));
  return idx <= 0 ? clean : clean.slice(0, idx);
}

function compactLocation(fullPath: string): string {
  const parent = parentDirOfAbs(fullPath);
  const parts = parent.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 2) return parent || fullPath;
  return `…/${parts.slice(-2).join('/')}`;
}

function CoverImage({ src, alt, className }: { src: string; alt: string; className: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (failed) {
    return (
      <div className="mc-project-cover-empty">
        <ImageIcon size={18} strokeWidth={1.5} />
      </div>
    );
  }

  return <img src={src} alt={alt} className={className} onError={() => setFailed(true)} />;
}

function BoardCover({ board }: { board: BoardSummary }) {
  if (!board.coverUrl) {
    return (
      <div className="mc-project-cover-empty">
        <ImageIcon size={24} strokeWidth={1.4} />
      </div>
    );
  }

  return <CoverImage src={board.coverUrl} alt={board.name} className="mc-project-cover-img" />;
}

export function ProjectHub() {
  const workspaceDir = useCanvasStore((s) => s.workspaceDir);
  const currentDirPath = useCanvasStore((s) => s.currentDirPath);
  const breadcrumbs = useCanvasStore((s) => s.breadcrumbs);
  const folders = useCanvasStore((s) => s.folders);
  const boards = useCanvasStore((s) => s.boards);
  const looseImagesCount = useCanvasStore((s) => s.looseImagesCount);
  const folderCoverBoardPath = useCanvasStore((s) => s.folderCoverBoardPath);
  const projectsLoading = useCanvasStore((s) => s.projectsLoading);
  const providers = useCanvasStore((s) => s.providers);
  const updateState = useCanvasStore((s) => s.updateState);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);
  const theme = useCanvasStore((s) => s.theme);
  const boardActivities = useCanvasStore((s) => s.boardActivities);

  const listDir = useCanvasStore((s) => s.listDir);
  const togglePinRoot = useCanvasStore((s) => s.togglePinRoot);
  const createFolder = useCanvasStore((s) => s.createFolder);
  const createBoard = useCanvasStore((s) => s.createBoard);
  const importRoot = useCanvasStore((s) => s.importRoot);
  const convertFolderToBoard = useCanvasStore((s) => s.convertFolderToBoard);
  const openBoard = useCanvasStore((s) => s.openBoard);
  const setFolderCoverFromBoard = useCanvasStore((s) => s.setFolderCoverFromBoard);
  const renameEntry = useCanvasStore((s) => s.renameEntry);
  const moveEntry = useCanvasStore((s) => s.moveEntry);
  const deleteEntry = useCanvasStore((s) => s.deleteEntry);
  const changeWorkspaceDir = useCanvasStore((s) => s.changeWorkspaceDir);
  const openInFileManager = useCanvasStore((s) => s.openInFileManager);
  const toggleSettings = useCanvasStore((s) => s.toggleSettings);
  const openSettingsTab = useCanvasStore((s) => s.openSettingsTab);
  const toggleTheme = useCanvasStore((s) => s.toggleTheme);
  const toggleFullscreen = useCanvasStore((s) => s.toggleFullscreen);

  const [modalMode, setModalMode] = useState<
    'create-root' | 'create-folder' | 'create-board' | 'import-root' | 'rename' | 'delete' | null
  >(null);
  const [rootKind, setRootKind] = useState<'folder' | 'board'>('folder');
  const [baseDirDraft, setBaseDirDraft] = useState('');
  const [importPathDraft, setImportPathDraft] = useState('');
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);
  const [targetEntry, setTargetEntry] = useState<EntrySummary | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [boardContextMenu, setBoardContextMenu] = useState<{
    board: BoardSummary;
    screenX: number;
    screenY: number;
  } | null>(null);
  const [draggingEntry, setDraggingEntry] = useState<DraggedWorkspaceEntry | null>(null);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [moveModalSource, setMoveModalSource] = useState<{
    path: string;
    name: string;
    kind: 'folder' | 'board';
  } | null>(null);

  const resetHubDragState = useCallback(() => {
    setActiveDraggedEntry(null);
    setDraggingEntry(null);
    setDropTargetPath(null);
  }, []);

  useEffect(() => {
    if (!boardContextMenu) return;
    const close = () => setBoardContextMenu(null);
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setBoardContextMenu(null);
      }
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [boardContextMenu]);

  useEffect(() => {
    if (!modalMode) return;
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (useCanvasStore.getState().settingsOpen) return;
      e.preventDefault();
      e.stopPropagation();
      if (!submitting) setModalMode(null);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [modalMode, submitting]);

  const connectedCount = providers.filter((p) => p.connected && p.installed).length;
  const installedCount = providers.filter((p) => p.installed).length;
  const trimmedName = nameInput.trim();
  const siblingEntries: EntrySummary[] = [...folders, ...boards];

  const isRoot = !currentDirPath;
  const normalizedBaseDir = (baseDirDraft.trim() || workspaceDir).replace(/[\\/]+$/, '');
  const isDuplicateName =
    Boolean(trimmedName) &&
    (modalMode === 'create-folder' || modalMode === 'create-board' || modalMode === 'rename'
      ? siblingEntries.some(
          (item) =>
            item.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
            (modalMode !== 'rename' || item.path !== targetEntry?.path)
        )
      : modalMode === 'create-root'
        ? siblingEntries.some(
            (item) =>
              item.name.trim().toLowerCase() === trimmedName.toLowerCase() &&
              parentDirOfAbs(item.dirPath).replace(/[\\/]+$/, '').toLowerCase() ===
                normalizedBaseDir.toLowerCase()
          )
        : false);

  const resolvedCurrentAbs = isRoot
    ? workspaceDir
    : (() => {
        const sample = folders[0] || boards[0];
        return sample ? parentDirOfAbs(sample.dirPath) : '';
      })();

  const pinnedFolders = isRoot ? folders.filter((f) => f.pinned) : [];
  const regularFolders = isRoot ? folders.filter((f) => !f.pinned) : folders;
  const pinnedBoards = isRoot ? boards.filter((b) => b.pinned) : [];
  const regularBoards = isRoot ? boards.filter((b) => !b.pinned) : boards;
  const pinnedCount = pinnedFolders.length + pinnedBoards.length;

  const hasFolders = folders.length > 0;
  const hasBoards = boards.length > 0;
  const hasItems = hasFolders || hasBoards;
  const settingsShortcut = formatShortcut(['mod', ',']);

  const countWorkingUnderPath = (prefixPath: string) => {
    let total = 0;
    for (const [bPath, act] of Object.entries(boardActivities || {})) {
      if (
        act.totalActive > 0 &&
        (bPath === prefixPath || bPath.startsWith(`${prefixPath}/`))
      ) {
        total += act.totalActive;
      }
    }
    return total;
  };

  const openCreateRootModal = (defaultKind: 'folder' | 'board' = 'folder') => {
    setTargetEntry(null);
    setModalError(null);
    setRootKind(defaultKind);
    setBaseDirDraft(workspaceDir);
    setNameInput(defaultKind === 'board' ? `画板 ${boards.length + 1}` : `项目 ${folders.length + 1}`);
    setModalMode('create-root');
  };

  const openCreateFolderModal = () => {
    setTargetEntry(null);
    setModalError(null);
    setNameInput(`子文件夹 ${folders.length + 1}`);
    setModalMode('create-folder');
  };

  const openCreateBoardModal = () => {
    setTargetEntry(null);
    setModalError(null);
    setNameInput(`画板 ${boards.length + 1}`);
    setModalMode('create-board');
  };

  const handleImportClick = async () => {
    if (desktopClient.isElectron) {
      await importRoot();
      return;
    }
    setModalError(null);
    setImportPathDraft('');
    setModalMode('import-root');
  };

  const handlePickBaseDir = async () => {
    if (!desktopClient.isElectron) return;
    const picked = await desktopClient.pickDirectory({
      title: '选择项目保存位置',
      defaultPath: baseDirDraft.trim() || workspaceDir || undefined,
    });
    if (picked) {
      setBaseDirDraft(picked);
      if (modalError) setModalError(null);
    }
  };

  const openRenameModal = (entry: EntrySummary) => {
    setTargetEntry(entry);
    setModalError(null);
    setNameInput(entry.name);
    setModalMode('rename');
  };

  const openDeleteModal = (entry: EntrySummary) => {
    setTargetEntry(entry);
    setModalError(null);
    setDeleteFromDisk(false);
    setModalMode('delete');
  };

  const targetIsRoot = Boolean(targetEntry && (targetEntry.isRoot || !targetEntry.path.includes('/')));

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    setModalError(null);

    if (modalMode === 'create-root') {
      if (!trimmedName) {
        setModalError(rootKind === 'board' ? '请输入画板名称' : '请输入项目文件夹名称');
        return;
      }
      if (isDuplicateName) {
        setModalError('该保存位置下已存在同名项，请换一个名称');
        return;
      }
      setSubmitting(true);
      const targetBase = baseDirDraft.trim() || undefined;
      const res =
        rootKind === 'board'
          ? await createBoard(trimmedName, '', targetBase)
          : await createFolder(trimmedName, '', targetBase);
      setSubmitting(false);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '新建失败');
    } else if (modalMode === 'import-root') {
      const cleanPath = importPathDraft.trim();
      if (!cleanPath) {
        setModalError('请输入本地文件夹路径');
        return;
      }
      setSubmitting(true);
      const res = await importRoot(cleanPath);
      setSubmitting(false);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '导入失败');
    } else if (modalMode === 'create-folder') {
      if (!trimmedName) {
        setModalError('请输入文件夹名称');
        return;
      }
      if (isDuplicateName) {
        setModalError('当前目录已存在同名项，请换一个名称');
        return;
      }
      setSubmitting(true);
      const res = await createFolder(trimmedName, currentDirPath);
      setSubmitting(false);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '新建文件夹失败');
    } else if (modalMode === 'create-board') {
      if (!trimmedName) {
        setModalError('请输入画板名称');
        return;
      }
      if (isDuplicateName) {
        setModalError('当前目录已存在同名项，请换一个名称');
        return;
      }
      setSubmitting(true);
      const res = await createBoard(trimmedName, currentDirPath);
      setSubmitting(false);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '新建画板失败');
    } else if (modalMode === 'rename' && targetEntry) {
      if (!trimmedName) {
        setModalError('请输入新名称');
        return;
      }
      if (isDuplicateName) {
        setModalError('当前目录已存在同名项，请换一个名称');
        return;
      }
      setSubmitting(true);
      const res = await renameEntry(targetEntry.path, trimmedName);
      setSubmitting(false);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '重命名失败');
    } else if (modalMode === 'delete' && targetEntry) {
      setSubmitting(true);
      const res = await deleteEntry(targetEntry.path, targetIsRoot ? deleteFromDisk : true);
      setSubmitting(false);
      if (res.ok) setModalMode(null);
      else setModalError(res.error || '操作失败');
    }
  };

  const renderFolderCard = (folder: FolderSummary) => {
    const entryIsRoot = Boolean(folder.isRoot || isRoot);
    const previews = (folder.previewUrls || []).slice(0, 4);
    const coverUrl = folder.coverUrl || previews[0] || undefined;
    const orderedPreviews = coverUrl
      ? [...previews.filter((u) => u !== coverUrl), coverUrl]
      : previews;
    const seed = (hashString(folder.path || folder.name) % 97) + 1;
    const cycle = theme === 'light' ? FOLDER_ART_CYCLE_LIGHT : FOLDER_ART_CYCLE_DARK;
    const art = cycle[hashString(folder.name) % cycle.length];

    const files: FolderFile[] =
      orderedPreviews.length > 0
        ? orderedPreviews.map((url, idx) => ({
            name: `${folder.name} #${idx + 1}`,
            image: url,
          }))
        : [
            ...(folder.boardCount > 0
              ? [{ name: `${folder.boardCount} 个画板`, meta: '画板' }]
              : []),
            ...(folder.folderCount > 0
              ? [{ name: `${folder.folderCount} 个子文件夹`, meta: '目录' }]
              : []),
            ...(folder.boardCount === 0 && folder.folderCount === 0
              ? [{ name: '空文件夹', meta: '点击进入' }]
              : []),
          ];

    const statsParts: string[] = [];
    if (folder.folderCount > 0) statsParts.push(`${folder.folderCount} 文件夹`);
    if (folder.boardCount > 0) statsParts.push(`${folder.boardCount} 画板`);
    if (folder.looseImageCount > 0) statsParts.push(`${folder.looseImageCount} 图`);
    const metaText =
      statsParts.length > 0
        ? `${statsParts.join(' · ')} · ${formatRelativeTime(folder.updatedAt)}`
        : `空文件夹 · ${formatRelativeTime(folder.updatedAt)}`;

    const workingCount = countWorkingUnderPath(folder.path);
    const isDraggingThis = draggingEntry?.path === folder.path;
    const isDropTargetThis = dropTargetPath === folder.path;

    return (
      <GlassFolderCard
        key={`folder:${folder.path}`}
        folderPath={folder.path}
        label={folder.name}
        meta={metaText}
        submeta={entryIsRoot ? compactLocation(folder.dirPath) : undefined}
        submetaTitle={entryIsRoot ? folder.dirPath : undefined}
        tone={theme}
        art={coverUrl ? 'none' : art}
        image={coverUrl}
        seed={seed}
        files={files}
        action="more"
        pinned={Boolean(entryIsRoot && folder.pinned)}
        onTogglePin={entryIsRoot ? () => void togglePinRoot(folder.path) : undefined}
        workingCount={workingCount}
        draggable={!modalMode && !moveModalSource}
        isDragging={isDraggingThis}
        isDropTarget={isDropTargetThis}
        onDragStart={(e) => {
          if (modalMode || moveModalSource) {
            e.preventDefault();
            return;
          }
          setBoardContextMenu(null);
          const entry: DraggedWorkspaceEntry = {
            path: folder.path,
            kind: 'folder',
            name: folder.name,
          };
          writeDraggedEntry(e.dataTransfer, entry);
          setDraggingEntry(entry);
        }}
        onDragEnd={resetHubDragState}
        onDragOver={(e) => {
          if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
          const dragged = getActiveDraggedEntry();
          if (dragged && !canDropEntryIntoFolder(dragged, folder.path)) {
            if (dropTargetPath === folder.path) setDropTargetPath(null);
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          if (dropTargetPath !== folder.path) setDropTargetPath(folder.path);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          if (dropTargetPath === folder.path) setDropTargetPath(null);
        }}
        onDrop={(e) => {
          if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
          e.preventDefault();
          e.stopPropagation();
          const dragged = readDraggedEntry(e.dataTransfer);
          resetHubDragState();
          if (dragged && canDropEntryIntoFolder(dragged, folder.path)) {
            void moveEntry(dragged.path, folder.path);
          }
        }}
        width={276}
        appear={false}
        onOpen={() => void listDir(folder.path)}
        menu={[
          { label: '打开文件夹', onSelect: () => void listDir(folder.path) },
          ...(entryIsRoot
            ? [
                {
                  label: folder.pinned ? '取消置顶' : '置顶到最顶部',
                  onSelect: () => void togglePinRoot(folder.path),
                },
              ]
            : []),
          {
            label: '移动到…',
            onSelect: () =>
              setMoveModalSource({ path: folder.path, name: folder.name, kind: 'folder' }),
          },
          {
            label: desktopClient.platform === 'darwin' ? '在访达中显示' : '打开本地目录',
            onSelect: () => void openInFileManager(folder.dirPath),
          },
          { label: '重命名', onSelect: () => openRenameModal(folder) },
          {
            label: entryIsRoot ? '从列表移除 / 删除' : '删除文件夹',
            danger: true,
            onSelect: () => openDeleteModal(folder),
          },
        ]}
      />
    );
  };

  const handleBoardContextMenu = (e: ReactMouseEvent<HTMLElement>, board: BoardSummary) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 208;
    const menuH = 220;
    const screenX = Math.max(12, Math.min(e.clientX, window.innerWidth - menuW - 12));
    const screenY = Math.max(12, Math.min(e.clientY, window.innerHeight - menuH - 12));
    setBoardContextMenu({ board, screenX, screenY });
  };

  const renderBoardCard = (board: BoardSummary) => {
    const entryIsRoot = Boolean(board.isRoot || isRoot);
    const isParentFolderCover = Boolean(!entryIsRoot && folderCoverBoardPath === board.path);
    const boardAct = boardActivities[board.path];
    const isWorking = Boolean(boardAct && boardAct.totalActive > 0);
    const isDraggingThis = draggingEntry?.path === board.path;
    return (
      <article
        key={`board:${board.path}`}
        className={`mc-project-card ${board.pinned ? 'is-pinned' : ''} ${
          isDraggingThis ? 'is-dragging' : ''
        }`}
        draggable={!modalMode && !moveModalSource}
        data-board-path={board.path}
        onDragStart={(e: ReactDragEvent<HTMLElement>) => {
          if (modalMode || moveModalSource) {
            e.preventDefault();
            return;
          }
          setBoardContextMenu(null);
          const entry: DraggedWorkspaceEntry = {
            path: board.path,
            kind: 'board',
            name: board.name,
          };
          writeDraggedEntry(e.dataTransfer, entry);
          setDraggingEntry(entry);
        }}
        onDragEnd={resetHubDragState}
        onClick={() => void openBoard(board.path)}
        onContextMenu={(e) => handleBoardContextMenu(e, board)}
      >
        <div className="mc-project-cover">
          <BoardCover board={board} />

          <div className="mc-entry-badges-left">
            <span className="mc-entry-kind-badge is-board">
              <Layers size={11} /> {isParentFolderCover ? '画板 · 封面' : '画板'}
            </span>
            {isWorking && (
              <span className="mc-entry-working-badge">
                <Loader2 size={10} className="nc-spin" /> 工作中 · {boardAct!.totalActive}
              </span>
            )}
          </div>

          {entryIsRoot && (
            <button
              type="button"
              className={`mc-card-pin-btn ${board.pinned ? 'is-pinned' : ''}`}
              title={board.pinned ? '取消置顶' : '置顶到最顶部'}
              aria-label={board.pinned ? `取消置顶 ${board.name}` : `置顶 ${board.name}`}
              aria-pressed={Boolean(board.pinned)}
              data-action="board-toggle-pin"
              onClick={(e) => {
                e.stopPropagation();
                void togglePinRoot(board.path);
              }}
            >
              <Pin size={12.5} fill={board.pinned ? 'currentColor' : 'none'} />
            </button>
          )}

          <div className="mc-project-card-tools" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="mc-card-icon-btn nc-tip"
              data-tip="打开本地文件夹"
              onClick={() => void openInFileManager(board.dirPath)}
              aria-label="打开本地文件夹"
            >
              <FolderOpen size={13} />
            </button>
            <button
              type="button"
              className="mc-card-icon-btn nc-tip"
              data-tip="重命名"
              onClick={() => openRenameModal(board)}
              aria-label="重命名画板"
            >
              <Edit3 size={13} />
            </button>
            <button
              type="button"
              className="mc-card-icon-btn is-danger nc-tip"
              data-tip={entryIsRoot ? '从列表移除 / 删除' : '删除画板'}
              onClick={() => openDeleteModal(board)}
              aria-label={entryIsRoot ? '移除或删除画板' : '删除画板'}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>

        <div className="mc-project-meta">
          <h2 className="mc-project-name" title={board.name}>
            {board.name}
          </h2>
          <div className="mc-project-stats">
            <span>
              {board.nodeCount} 节点 · {board.imageCount} 图片 · {board.promptCount} 提示词
            </span>
            <span>{formatRelativeTime(board.updatedAt)}</span>
          </div>
          {entryIsRoot && (
            <div className="mc-project-location" title={board.dirPath}>
              {compactLocation(board.dirPath)}
            </div>
          )}
        </div>
      </article>
    );
  };

  const canOpenCurrentDir = Boolean(resolvedCurrentAbs);

  return (
    <div className="mc-hub">
      <header className="mc-hub-header">
        <div className="mc-hub-brand-group">
          <div className="mc-hub-brand">
            <AnvelMark size={22} />
            <span>Anvel</span>
          </div>

          <nav className="mc-breadcrumbs" aria-label="目录层级">
            {breadcrumbs.map((crumb, idx) => {
              const isLast = idx === breadcrumbs.length - 1;
              const isDropEligible = Boolean(
                !isLast && draggingEntry && canDropEntryIntoFolder(draggingEntry, crumb.path)
              );
              const isCrumbDropTarget = !isLast && dropTargetPath === crumb.path;
              return (
                <Fragment key={crumb.path || '__root__'}>
                  {idx > 0 && <ChevronRight size={13} className="mc-breadcrumb-sep" aria-hidden="true" />}
                  {isLast ? (
                    <span className="mc-breadcrumb-current" title={crumb.name}>
                      {crumb.name}
                    </span>
                  ) : (
                    <button
                      type="button"
                      className={`mc-breadcrumb-btn ${isDropEligible ? 'is-drop-eligible' : ''} ${
                        isCrumbDropTarget ? 'is-drop-target' : ''
                      }`}
                      data-breadcrumb-path={crumb.path || '__root__'}
                      data-drop-target={isCrumbDropTarget ? 'true' : undefined}
                      title={
                        isDropEligible
                          ? `松开移入「${crumb.name}」`
                          : `返回 ${crumb.name}`
                      }
                      onClick={() => void listDir(crumb.path)}
                      onDragOver={(e) => {
                        if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                        const dragged = getActiveDraggedEntry();
                        if (dragged && !canDropEntryIntoFolder(dragged, crumb.path)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        e.dataTransfer.dropEffect = 'move';
                        if (dropTargetPath !== crumb.path) setDropTargetPath(crumb.path);
                      }}
                      onDragLeave={(e) => {
                        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                        if (dropTargetPath === crumb.path) setDropTargetPath(null);
                      }}
                      onDrop={(e) => {
                        if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                        e.preventDefault();
                        e.stopPropagation();
                        const dragged = readDraggedEntry(e.dataTransfer);
                        resetHubDragState();
                        if (dragged && canDropEntryIntoFolder(dragged, crumb.path)) {
                          void moveEntry(dragged.path, crumb.path);
                        }
                      }}
                    >
                      {crumb.name}
                    </button>
                  )}
                </Fragment>
              );
            })}
          </nav>
        </div>

        <div className="mc-hub-actions">
          <button
            type="button"
            className={`mc-cli-pill ${connectedCount === 0 ? 'needs-setup' : ''}`}
            onClick={() => openSettingsTab('cli')}
          >
            <span
              className="nc-dot"
              style={{
                background:
                  connectedCount > 0
                    ? 'var(--nc-ok)'
                    : installedCount > 0
                      ? 'var(--nc-text-muted)'
                      : '#f59e0b',
              }}
            />
            <span>
              {connectedCount > 0
                ? `已接入 ${connectedCount} 个 CLI`
                : installedCount > 0
                  ? `检测到 ${installedCount} 个 CLI`
                  : '一键接入 CLI'}
            </span>
          </button>

          {hasItems && (
            <>
              {isRoot ? (
                <>
                  <button
                    type="button"
                    className="mc-secondary-btn mc-hub-create-btn"
                    onClick={() => void handleImportClick()}
                  >
                    <FolderInput size={14} />
                    <span>导入文件夹</span>
                  </button>
                  <button
                    type="button"
                    className="mc-primary-btn mc-hub-create-btn"
                    onClick={() => openCreateRootModal('folder')}
                  >
                    <Plus size={14} />
                    <span>新建项目</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="mc-secondary-btn mc-hub-create-btn"
                    onClick={openCreateFolderModal}
                  >
                    <FolderPlus size={14} />
                    <span>新建子文件夹</span>
                  </button>
                  <button
                    type="button"
                    className="mc-primary-btn mc-hub-create-btn"
                    onClick={openCreateBoardModal}
                  >
                    <Plus size={14} />
                    <span>新建画板</span>
                  </button>
                </>
              )}
            </>
          )}

          <div className="mc-shell-inline-controls nc-glass">
            <button
              type="button"
              className="nc-tool-btn nc-tip nc-tip-bottom-right"
              data-tip="刷新目录"
              onClick={() => void listDir(currentDirPath)}
              disabled={projectsLoading}
              aria-label="刷新目录"
            >
              <RefreshCw size={14} className={projectsLoading ? 'nc-spin' : undefined} />
            </button>
            {canOpenCurrentDir && (
              <button
                type="button"
                className="nc-tool-btn nc-tip nc-tip-bottom-right"
                data-tip={isRoot ? `打开默认目录：${workspaceDir}` : `打开当前目录：${resolvedCurrentAbs}`}
                onClick={() => void openInFileManager(resolvedCurrentAbs)}
                aria-label="打开目录"
              >
                <FolderOpen size={14} />
              </button>
            )}
            <button
              type="button"
              className="nc-tool-btn nc-tip nc-tip-bottom-right"
              data-tip={
                updateState?.status === 'available' && updateState.latestVersion
                  ? `设置 · 发现新版本 v${updateState.latestVersion}`
                  : updateState?.status === 'ready-to-restart'
                    ? '设置 · 新版本已就绪，重启生效'
                    : `设置 · 模型、CLI 与版本 (${settingsShortcut})`
              }
              onClick={toggleSettings}
              aria-label="设置"
            >
              <Settings size={15} />
              {(updateState?.status === 'available' ||
                updateState?.status === 'ready-to-restart') && <span className="nc-tool-badge" />}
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

      <main className={`mc-hub-body ${!hasItems && looseImagesCount === 0 ? 'is-empty' : ''}`}>
        {looseImagesCount > 0 && !isRoot && (
          <div className="mc-loose-banner">
            <span className="mc-loose-banner-text">
              <ImageIcon size={14} />
              检测到当前文件夹内有{' '}
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{looseImagesCount}</strong>{' '}
              张未归档图片
            </span>
            <button
              type="button"
              className="nc-btn nc-btn-cta"
              style={{ height: 28, fontSize: 12 }}
              onClick={() => void convertFolderToBoard(currentDirPath)}
            >
              <Layers size={13} /> 将此文件夹转为画板（导入 {looseImagesCount} 张图）
            </button>
          </div>
        )}

        {projectsLoading && !hasItems ? (
          <div className="mc-hub-loading" role="status" aria-live="polite">
            <Loader2 size={20} className="nc-spin" />
            <span>正在读取本地目录…</span>
          </div>
        ) : !hasItems ? (
          <section className="mc-hub-empty">
            <div className="mc-hub-empty-btns">
              {isRoot ? (
                <>
                  <button
                    type="button"
                    className="mc-primary-btn mc-hub-empty-cta"
                    onClick={() => openCreateRootModal('folder')}
                  >
                    <FolderPlus size={16} />
                    <span>新建项目</span>
                  </button>
                  <button
                    type="button"
                    className="mc-secondary-btn mc-hub-empty-cta"
                    onClick={() => void handleImportClick()}
                  >
                    <FolderInput size={16} />
                    <span>导入已有文件夹</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="mc-primary-btn mc-hub-empty-cta"
                    onClick={openCreateBoardModal}
                  >
                    <Plus size={16} />
                    <span>新建画板</span>
                  </button>
                  <button
                    type="button"
                    className="mc-secondary-btn mc-hub-empty-cta"
                    onClick={openCreateFolderModal}
                  >
                    <FolderPlus size={16} />
                    <span>新建子文件夹</span>
                  </button>
                </>
              )}
            </div>
            <p className="mc-hub-empty-note">
              {isRoot
                ? '可任选本地位置新建项目，或零拷贝导入他人分享的文件夹（清单保存在 projects.json）'
                : '可在此文件夹内继续新建子文件夹或画板，或直接放入图片转为画板'}
            </p>
            {isRoot && (
              <button
                type="button"
                className="mc-hub-empty-link"
                onClick={() => void changeWorkspaceDir()}
              >
                切换默认工作目录
              </button>
            )}
          </section>
        ) : (
          <div className="mc-hub-sections">
            {isRoot && pinnedCount > 0 && (
              <section
                aria-label="已置顶项目"
                className="mc-hub-pinned-section"
                data-testid="hub-pinned-section"
              >
                <div className="mc-hub-section-label is-pinned">
                  <span>已置顶</span>
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{pinnedCount}</span>
                </div>
                {pinnedFolders.length > 0 && (
                  <div className="mc-folder-grid">{pinnedFolders.map(renderFolderCard)}</div>
                )}
                {pinnedBoards.length > 0 && (
                  <div
                    className="mc-project-grid"
                    style={pinnedFolders.length > 0 ? { marginTop: 22 } : undefined}
                  >
                    {pinnedBoards.map(renderBoardCard)}
                  </div>
                )}
              </section>
            )}

            {regularFolders.length > 0 && (
              <section aria-label="文件夹列表" data-testid="hub-folders-section">
                {(regularBoards.length > 0 || pinnedCount > 0) && (
                  <div className="mc-hub-section-label">
                    <span>{pinnedCount > 0 ? '其他文件夹' : '文件夹'}</span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {regularFolders.length}
                    </span>
                  </div>
                )}
                <div className="mc-folder-grid">{regularFolders.map(renderFolderCard)}</div>
              </section>
            )}

            {regularBoards.length > 0 && (
              <section aria-label="画板列表" data-testid="hub-boards-section">
                {(regularFolders.length > 0 || pinnedCount > 0) && (
                  <div className="mc-hub-section-label">
                    <span>{pinnedCount > 0 ? '其他画板' : '画板'}</span>
                    <span style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {regularBoards.length}
                    </span>
                  </div>
                )}
                <div className="mc-project-grid">{regularBoards.map(renderBoardCard)}</div>
              </section>
            )}
          </div>
        )}
      </main>

      {boardContextMenu && (() => {
        const targetBoard = boardContextMenu.board;
        const entryIsRoot = Boolean(targetBoard.isRoot || isRoot);
        const canSetFolderCover = !entryIsRoot && Boolean(currentDirPath);
        const hasBoardCover = Boolean(targetBoard.coverUrl);
        const isCurrentFolderCover = folderCoverBoardPath === targetBoard.path;
        return (
          <div
            className="nc-context-menu nc-glass"
            style={{ left: boardContextMenu.screenX, top: boardContextMenu.screenY }}
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            <button
              type="button"
              className="nc-context-item"
              onClick={() => {
                setBoardContextMenu(null);
                void openBoard(targetBoard.path);
              }}
            >
              <span className="nc-context-item-main">打开画板</span>
            </button>

            {entryIsRoot && (
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  setBoardContextMenu(null);
                  void togglePinRoot(targetBoard.path);
                }}
              >
                <span className="nc-context-item-main">
                  {targetBoard.pinned ? '取消置顶' : '置顶到最顶部'}
                </span>
              </button>
            )}

            {canSetFolderCover && (
              <button
                type="button"
                className="nc-context-item"
                data-action="set-folder-cover"
                disabled={!hasBoardCover}
                onClick={() => {
                  setBoardContextMenu(null);
                  void setFolderCoverFromBoard(targetBoard.path);
                }}
              >
                <span className="nc-context-item-main">设为封面</span>
                {isCurrentFolderCover ? (
                  <span className="nc-context-shortcut">当前封面</span>
                ) : !hasBoardCover ? (
                  <span className="nc-context-shortcut">暂无图片</span>
                ) : null}
              </button>
            )}

            <div className="nc-context-sep" />

            <button
              type="button"
              className="nc-context-item"
              onClick={() => {
                setBoardContextMenu(null);
                void openInFileManager(targetBoard.dirPath);
              }}
            >
              <span className="nc-context-item-main">
                {desktopClient.platform === 'darwin' ? '在访达中显示' : '打开本地目录'}
              </span>
            </button>

            <button
              type="button"
              className="nc-context-item"
              data-action="hub-move-board"
              onClick={() => {
                setBoardContextMenu(null);
                setMoveModalSource({
                  path: targetBoard.path,
                  name: targetBoard.name,
                  kind: 'board',
                });
              }}
            >
              <span className="nc-context-item-main">移动到…</span>
            </button>

            <button
              type="button"
              className="nc-context-item"
              onClick={() => {
                setBoardContextMenu(null);
                openRenameModal(targetBoard);
              }}
            >
              <span className="nc-context-item-main">重命名</span>
            </button>

            <button
              type="button"
              className="nc-context-item is-danger"
              onClick={() => {
                setBoardContextMenu(null);
                openDeleteModal(targetBoard);
              }}
            >
              <span className="nc-context-item-main">
                {entryIsRoot ? '从列表移除 / 删除' : '删除画板'}
              </span>
            </button>
          </div>
        );
      })()}

      {draggingEntry && (
        <div className="mc-hub-drag-hint nc-glass" role="status" aria-live="polite">
          <FolderInput size={13} />
          <span>
            正在移动「{draggingEntry.name}」· 拖至任意文件夹卡片
            {!isRoot ? '或顶部路径' : ''}即可移入
          </span>
        </div>
      )}

      {moveModalSource && (
        <MoveEntryModal
          source={moveModalSource}
          onClose={() => setMoveModalSource(null)}
        />
      )}

      {modalMode && (
        <div
          className="nc-lightbox-backdrop"
          onClick={() => {
            if (!submitting) setModalMode(null);
          }}
        >
          <form
            className="nc-lightbox-card nc-glass mc-modal-card"
            role="dialog"
            aria-label={
              modalMode === 'create-root'
                ? '新建项目'
                : modalMode === 'import-root'
                  ? '导入已有文件夹'
                  : modalMode === 'create-folder'
                    ? '新建子文件夹'
                    : modalMode === 'create-board'
                      ? '新建画板'
                      : modalMode === 'rename'
                        ? '重命名'
                        : targetIsRoot
                          ? '移除项目'
                          : '删除确认'
            }
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleSubmit(e)}
          >
            <div className="nc-row-between">
              <strong style={{ fontSize: 14 }}>
                {modalMode === 'create-root' && '新建项目'}
                {modalMode === 'import-root' && '导入已有文件夹'}
                {modalMode === 'create-folder' && '新建子文件夹'}
                {modalMode === 'create-board' && '新建画板文件夹'}
                {modalMode === 'rename' &&
                  (targetEntry?.kind === 'board' ? '重命名画板' : '重命名文件夹')}
                {modalMode === 'delete' &&
                  (targetIsRoot
                    ? deleteFromDisk
                      ? '永久删除项目'
                      : '移除项目'
                    : targetEntry?.kind === 'board'
                      ? '删除画板'
                      : '删除文件夹')}
              </strong>
              <button
                type="button"
                className="nc-tool-btn"
                disabled={submitting}
                onClick={() => setModalMode(null)}
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>

            {modalMode === 'create-root' ? (
              <>
                <div className="mc-segmented" role="tablist" aria-label="创建类型">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rootKind === 'folder'}
                    className={`mc-segmented-btn ${rootKind === 'folder' ? 'is-active' : ''}`}
                    onClick={() => {
                      setRootKind('folder');
                      if (nameInput.startsWith('画板 ')) setNameInput(`项目 ${folders.length + 1}`);
                      setModalError(null);
                    }}
                  >
                    <Folder size={13} /> 项目文件夹
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={rootKind === 'board'}
                    className={`mc-segmented-btn ${rootKind === 'board' ? 'is-active' : ''}`}
                    onClick={() => {
                      setRootKind('board');
                      if (nameInput.startsWith('项目 ')) setNameInput(`画板 ${boards.length + 1}`);
                      setModalError(null);
                    }}
                  >
                    <Layers size={13} /> 空白画板
                  </button>
                </div>

                <label className="mc-field-group">
                  <span className="mc-field-label">名称</span>
                  <input
                    className="nc-input"
                    autoFocus
                    value={nameInput}
                    disabled={submitting}
                    onChange={(e) => {
                      setNameInput(e.target.value);
                      if (modalError) setModalError(null);
                    }}
                    placeholder={rootKind === 'board' ? '输入画板名称...' : '输入项目文件夹名称...'}
                  />
                </label>

                <label className="mc-field-group">
                  <span className="mc-field-label">保存位置（任意本地目录）</span>
                  <div className="mc-path-editor">
                    <input
                      className="nc-input"
                      style={{
                        height: 30,
                        fontSize: 11.5,
                        fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                      }}
                      value={baseDirDraft}
                      disabled={submitting}
                      onChange={(e) => {
                        setBaseDirDraft(e.target.value);
                        if (modalError) setModalError(null);
                      }}
                      placeholder={workspaceDir || '输入本地保存目录...'}
                    />
                    {desktopClient.isElectron && (
                      <button
                        type="button"
                        className="nc-btn"
                        style={{ height: 30, fontSize: 11.5, flexShrink: 0 }}
                        disabled={submitting}
                        onClick={() => void handlePickBaseDir()}
                      >
                        选择位置
                      </button>
                    )}
                  </div>
                </label>

                {isDuplicateName ? (
                  <div className="mc-modal-error" role="alert">
                    该保存位置下已存在同名项，请换一个名称
                  </div>
                ) : (
                  <div className="nc-muted">
                    {rootKind === 'board'
                      ? '将在所选目录下创建画板文件夹（含 canvas.json），并登记到 projects.json'
                      : '将在所选目录下创建项目文件夹，并登记到 projects.json，内部可继续嵌套画板'}
                  </div>
                )}
              </>
            ) : modalMode === 'import-root' ? (
              <>
                <label className="mc-field-group">
                  <span className="mc-field-label">文件夹绝对路径</span>
                  <input
                    className="nc-input"
                    style={{ fontFamily: 'ui-monospace, SFMono-Regular, monospace', fontSize: 12 }}
                    autoFocus
                    value={importPathDraft}
                    disabled={submitting}
                    onChange={(e) => {
                      setImportPathDraft(e.target.value);
                      if (modalError) setModalError(null);
                    }}
                    placeholder="/path/to/shared-project-folder"
                  />
                </label>
                <div className="nc-muted">
                  零拷贝直接挂载原文件夹（不搬家、不复制），立即读取其中的画板、图片与提示词
                </div>
              </>
            ) : modalMode === 'delete' && targetEntry ? (
              targetIsRoot ? (
                <>
                  <div className="mc-modal-desc">
                    {deleteFromDisk ? (
                      <>
                        确定永久删除「{targetEntry.name}」的本地文件夹（{targetEntry.dirPath}
                        ）吗？其中的所有画布、图片与提示词将被永久移除且无法恢复。
                      </>
                    ) : (
                      <>
                        确定从 Anvel 项目列表中移除「{targetEntry.name}」吗？原文件夹（
                        {targetEntry.dirPath}）会保留在磁盘中，随时可重新导入。
                      </>
                    )}
                  </div>
                  <label className="mc-modal-checkbox">
                    <input
                      type="checkbox"
                      checked={deleteFromDisk}
                      disabled={submitting}
                      onChange={(e) => setDeleteFromDisk(e.target.checked)}
                    />
                    <span>
                      同时永久删除本地文件夹（
                      {targetEntry.kind === 'board'
                        ? `${targetEntry.nodeCount} 节点 · ${targetEntry.imageCount} 图片`
                        : `${targetEntry.folderCount} 文件夹 · ${targetEntry.boardCount} 画板`}
                      ，不可恢复）
                    </span>
                  </label>
                </>
              ) : (
                <div className="mc-modal-desc">
                  {targetEntry.kind === 'board' ? (
                    <>
                      确定永久删除画板「{targetEntry.name}」吗？将永久移除本地画板文件夹及其中{' '}
                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {targetEntry.nodeCount}
                      </strong>{' '}
                      个节点、
                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {targetEntry.imageCount}
                      </strong>{' '}
                      张图片与{' '}
                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {targetEntry.promptCount}
                      </strong>{' '}
                      条提示词，无法撤销。
                    </>
                  ) : (
                    <>
                      确定永久删除文件夹「{targetEntry.name}」吗？将永久移除本地目录及其中{' '}
                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {targetEntry.folderCount}
                      </strong>{' '}
                      个子文件夹、
                      <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {targetEntry.boardCount}
                      </strong>{' '}
                      个画板
                      {targetEntry.looseImageCount > 0 && (
                        <>
                          与{' '}
                          <strong style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {targetEntry.looseImageCount}
                          </strong>{' '}
                          张图片
                        </>
                      )}
                      ，无法撤销。
                    </>
                  )}
                </div>
              )
            ) : (
              <>
                <input
                  className="nc-input"
                  autoFocus
                  value={nameInput}
                  disabled={submitting}
                  onChange={(e) => {
                    setNameInput(e.target.value);
                    if (modalError) setModalError(null);
                  }}
                  placeholder={modalMode === 'create-board' ? '输入画板名称...' : '输入文件夹名称...'}
                />
                {isDuplicateName ? (
                  <div className="mc-modal-error" role="alert">
                    当前目录已存在同名项，请换一个名称
                  </div>
                ) : modalMode === 'create-folder' ? (
                  <div className="nc-muted">
                    将在当前目录创建子文件夹，内部可继续新建子文件夹或画板
                  </div>
                ) : modalMode === 'create-board' ? (
                  <div className="nc-muted">
                    将在当前目录创建画板文件夹（含 canvas.json），直接进入 0 节点空白画布
                  </div>
                ) : null}
              </>
            )}

            {modalError && (
              <div className="mc-modal-error" role="alert">
                {modalError}
              </div>
            )}

            <div className="nc-row-between" style={{ justifyContent: 'flex-end', gap: 8 }}>
              <button
                type="button"
                className="nc-btn"
                autoFocus={modalMode === 'delete'}
                disabled={submitting}
                onClick={() => setModalMode(null)}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={
                  submitting ||
                  (modalMode === 'import-root'
                    ? !importPathDraft.trim()
                    : modalMode !== 'delete' && (!trimmedName || isDuplicateName))
                }
                className={`nc-btn ${
                  modalMode === 'delete' && (!targetIsRoot || deleteFromDisk)
                    ? 'nc-btn-danger'
                    : 'nc-btn-cta'
                }`}
              >
                {submitting ? <Loader2 size={13} className="nc-spin" /> : <Check size={13} />}
                {modalMode === 'delete'
                  ? targetIsRoot && !deleteFromDisk
                    ? '从列表移除'
                    : '确认永久删除'
                  : modalMode === 'import-root'
                    ? '导入文件夹'
                    : modalMode === 'create-root'
                      ? rootKind === 'board'
                        ? '创建并进入'
                        : '创建项目'
                      : modalMode === 'create-board'
                        ? '创建并进入'
                        : modalMode === 'create-folder'
                          ? '创建文件夹'
                          : '保存'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
