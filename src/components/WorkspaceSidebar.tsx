import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
  type FormEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  AlertCircle,
  Check,
  ChevronRight,
  Edit3,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  Home,
  Layers,
  Loader2,
  Maximize2,
  Minimize2,
  Moon,
  MoreHorizontal,
  PanelLeftClose,
  Pin,
  Plus,
  Search,
  Settings,
  Sun,
  Trash2,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import {
  canDropEntryIntoFolder,
  getActiveDraggedEntry,
  getParentEntryPath,
  isWorkspaceEntryDrag,
  readDraggedEntry,
  setActiveDraggedEntry,
  writeDraggedEntry,
} from '../lib/entry-dnd';
import { formatShortcut } from '../lib/shortcuts';
import { useCanvasStore } from '../store/canvas-store';
import type { BoardActivitySummary, WorkspaceTreeNode } from '../types';
import { AnvelMark } from './MeonMark';
import { MoveEntryModal } from './MoveEntryModal';

type SidebarModalState =
  | { mode: 'create-root'; kind: 'folder' | 'board' }
  | { mode: 'create-folder'; parentPath: string; parentName: string }
  | { mode: 'create-board'; parentPath: string; parentName: string }
  | { mode: 'import-root' }
  | { mode: 'rename'; node: WorkspaceTreeNode }
  | { mode: 'delete'; node: WorkspaceTreeNode };

type SubtreeStatusAggregate = {
  workingCount: number;
  workingJobs: number;
  unreadCount: number;
  errorCount: number;
  totalBoards: number;
  totalImages: number;
};

function computeSubtreeStats(
  node: WorkspaceTreeNode,
  activities: Record<string, BoardActivitySummary>,
  unreadMap: Record<string, { at: string; summary?: string }>
): SubtreeStatusAggregate {
  if (node.kind === 'board') {
    const act = activities[node.path];
    const isWorking = Boolean(act && act.totalActive > 0);
    const isError = !isWorking && act?.status === 'error';
    const isUnread = !isWorking && Boolean(unreadMap[node.path]);
    return {
      workingCount: isWorking ? 1 : 0,
      workingJobs: act?.totalActive || 0,
      unreadCount: isUnread ? 1 : 0,
      errorCount: isError ? 1 : 0,
      totalBoards: 1,
      totalImages: node.imageCount || 0,
    };
  }
  const agg: SubtreeStatusAggregate = {
    workingCount: 0,
    workingJobs: 0,
    unreadCount: 0,
    errorCount: 0,
    totalBoards: 0,
    totalImages: node.looseImageCount || 0,
  };
  for (const child of node.children || []) {
    const sub = computeSubtreeStats(child, activities, unreadMap);
    agg.workingCount += sub.workingCount;
    agg.workingJobs += sub.workingJobs;
    agg.unreadCount += sub.unreadCount;
    agg.errorCount += sub.errorCount;
    agg.totalBoards += sub.totalBoards;
    agg.totalImages += sub.totalImages;
  }
  return agg;
}

function filterTreeByQuery(nodes: WorkspaceTreeNode[], query: string): WorkspaceTreeNode[] {
  const q = query.trim().toLowerCase();
  if (!q) return nodes;
  const result: WorkspaceTreeNode[] = [];
  for (const node of nodes) {
    const selfMatch = node.name.toLowerCase().includes(q);
    if (node.kind === 'board') {
      if (selfMatch) result.push(node);
      continue;
    }
    const matchedChildren = filterTreeByQuery(node.children || [], q);
    if (selfMatch || matchedChildren.length > 0) {
      result.push({
        ...node,
        children: selfMatch ? node.children || [] : matchedChildren,
      });
    }
  }
  return result;
}

function collectBoardNodesMap(
  nodes: WorkspaceTreeNode[],
  out: Map<string, WorkspaceTreeNode> = new Map()
): Map<string, WorkspaceTreeNode> {
  for (const n of nodes) {
    if (n.kind === 'board') {
      out.set(n.path, n);
    } else if (n.children) {
      collectBoardNodesMap(n.children, out);
    }
  }
  return out;
}

export function WorkspaceSidebar() {
  const sidebarOpen = useCanvasStore((s) => s.sidebarOpen);
  const sidebarWidth = useCanvasStore((s) => s.sidebarWidth);
  const workspaceDir = useCanvasStore((s) => s.workspaceDir);
  const workspaceTree = useCanvasStore((s) => s.workspaceTree);
  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const boardActivities = useCanvasStore((s) => s.boardActivities);
  const unreadCompletedBoards = useCanvasStore((s) => s.unreadCompletedBoards);
  const expandedFolderPaths = useCanvasStore((s) => s.expandedFolderPaths);
  const savingState = useCanvasStore((s) => s.savingState);
  const providers = useCanvasStore((s) => s.providers);
  const updateState = useCanvasStore((s) => s.updateState);
  const settingsOpen = useCanvasStore((s) => s.settingsOpen);
  const theme = useCanvasStore((s) => s.theme);
  const isFullscreen = useCanvasStore((s) => s.isFullscreen);

  const toggleSidebar = useCanvasStore((s) => s.toggleSidebar);
  const setSidebarWidth = useCanvasStore((s) => s.setSidebarWidth);
  const fetchWorkspaceTree = useCanvasStore((s) => s.fetchWorkspaceTree);
  const toggleFolderExpanded = useCanvasStore((s) => s.toggleFolderExpanded);
  const togglePinRoot = useCanvasStore((s) => s.togglePinRoot);
  const openBoard = useCanvasStore((s) => s.openBoard);
  const openFolderInHub = useCanvasStore((s) => s.openFolderInHub);
  const createFolder = useCanvasStore((s) => s.createFolder);
  const createBoard = useCanvasStore((s) => s.createBoard);
  const importRoot = useCanvasStore((s) => s.importRoot);
  const renameEntry = useCanvasStore((s) => s.renameEntry);
  const moveEntry = useCanvasStore((s) => s.moveEntry);
  const deleteEntry = useCanvasStore((s) => s.deleteEntry);
  const openInFileManager = useCanvasStore((s) => s.openInFileManager);
  const toggleSettings = useCanvasStore((s) => s.toggleSettings);
  const toggleTheme = useCanvasStore((s) => s.toggleTheme);
  const toggleFullscreen = useCanvasStore((s) => s.toggleFullscreen);

  const [query, setQuery] = useState('');
  const [resizing, setResizing] = useState(false);
  const [createMenuOpen, setCreateMenuOpen] = useState(false);
  const [pinnedExpanded, setPinnedExpanded] = useState<Record<string, boolean>>({});
  const [rowMenu, setRowMenu] = useState<{
    node: WorkspaceTreeNode;
    x: number;
    y: number;
  } | null>(null);
  const [modal, setModal] = useState<SidebarModalState | null>(null);
  const [nameInput, setNameInput] = useState('');
  const [importPathInput, setImportPathInput] = useState('');
  const [deleteFromDisk, setDeleteFromDisk] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [draggingPath, setDraggingPath] = useState<string | null>(null);
  const [draggingNested, setDraggingNested] = useState(false);
  const [dropTargetPath, setDropTargetPath] = useState<string | null>(null);
  const [moveModalSource, setMoveModalSource] = useState<{
    path: string;
    name: string;
    kind: 'folder' | 'board';
  } | null>(null);

  const createMenuRef = useRef<HTMLDivElement | null>(null);
  const springTimerRef = useRef<number | null>(null);
  const springTargetRef = useRef<string | null>(null);

  const clearSpringTimer = useCallback(() => {
    if (springTimerRef.current !== null) {
      window.clearTimeout(springTimerRef.current);
      springTimerRef.current = null;
    }
    springTargetRef.current = null;
  }, []);

  const resetDragState = useCallback(() => {
    clearSpringTimer();
    setActiveDraggedEntry(null);
    setDraggingPath(null);
    setDraggingNested(false);
    setDropTargetPath(null);
  }, [clearSpringTimer]);

  useEffect(() => clearSpringTimer, [clearSpringTimer]);

  useEffect(() => {
    void fetchWorkspaceTree();
  }, [fetchWorkspaceTree]);

  useEffect(() => {
    if (!createMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (createMenuRef.current && !createMenuRef.current.contains(e.target as Node)) {
        setCreateMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCreateMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [createMenuOpen]);

  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setRowMenu(null);
      }
    };
    window.addEventListener('click', close);
    window.addEventListener('scroll', close, true);
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('keydown', onKey, true);
    };
  }, [rowMenu]);

  useEffect(() => {
    if (!modal) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        e.stopPropagation();
        setModal(null);
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [modal, submitting]);

  const handleResizePointerDown = useCallback(
    (e: ReactMouseEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = sidebarWidth;
      setResizing(true);
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev: MouseEvent) => {
        const delta = ev.clientX - startX;
        setSidebarWidth(startW + delta);
      };
      const onUp = () => {
        setResizing(false);
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };
      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    },
    [sidebarWidth, setSidebarWidth]
  );

  const pinnedRoots = useMemo(
    () => workspaceTree.filter((n) => n.isRoot && n.pinned),
    [workspaceTree]
  );

  const filteredTree = useMemo(
    () => filterTreeByQuery(workspaceTree, query),
    [workspaceTree, query]
  );

  const boardNodeMap = useMemo(() => collectBoardNodesMap(workspaceTree), [workspaceTree]);

  // Live multi-board activity strip items: working boards first, then unread completed, then errored
  const liveBoards = useMemo(() => {
    const paths = new Set<string>([
      ...Object.keys(boardActivities || {}),
      ...Object.keys(unreadCompletedBoards || {}),
    ]);
    const list: Array<{
      path: string;
      name: string;
      state: 'working' | 'unread' | 'error';
      totalActive: number;
      detail?: string;
    }> = [];

    for (const bPath of paths) {
      const act = boardActivities[bPath];
      const unread = unreadCompletedBoards[bPath];
      const treeBoard = boardNodeMap.get(bPath);
      const name = treeBoard?.name || act?.boardName || bPath.split('/').pop() || '画板';
      if (act && act.totalActive > 0) {
        const parts: string[] = [];
        if (act.runningJobs > 0) parts.push(`生图 ${act.runningJobs}`);
        if (act.runningAnalyses > 0) parts.push(`分析 ${act.runningAnalyses}`);
        if (act.chatStreaming) parts.push('对话');
        list.push({
          path: bPath,
          name,
          state: 'working',
          totalActive: act.totalActive,
          detail: parts.join(' · ') || '工作中',
        });
      } else if (unread) {
        list.push({
          path: bPath,
          name,
          state: 'unread',
          totalActive: 0,
          detail: unread.summary || '新产出待查看',
        });
      } else if (act?.status === 'error') {
        list.push({
          path: bPath,
          name,
          state: 'error',
          totalActive: 0,
          detail: act.lastError || '任务失败，需处理',
        });
      }
    }

    const rank = { working: 0, unread: 1, error: 2 };
    list.sort((a, b) => rank[a.state] - rank[b.state]);
    return list;
  }, [boardActivities, unreadCompletedBoards, boardNodeMap]);

  const connectedCount = providers.filter((p) => p.connected && p.installed).length;
  const hasSettingsDot =
    connectedCount === 0 ||
    updateState?.status === 'available' ||
    updateState?.status === 'ready-to-restart';

  const settingsShortcut = formatShortcut(['mod', ',']);
  const sidebarShortcut = formatShortcut(['mod', '\\']);

  const openModal = (next: SidebarModalState) => {
    setModalError(null);
    setDeleteFromDisk(false);
    if (next.mode === 'create-root') {
      setNameInput(next.kind === 'board' ? '新画板' : '新项目');
    } else if (next.mode === 'create-folder') {
      setNameInput('新子文件夹');
    } else if (next.mode === 'create-board') {
      setNameInput('新画板');
    } else if (next.mode === 'rename') {
      setNameInput(next.node.name);
    } else if (next.mode === 'import-root') {
      setImportPathInput('');
    }
    setModal(next);
  };

  const handleImportAction = async () => {
    setCreateMenuOpen(false);
    if (desktopClient.isElectron) {
      await importRoot();
      await fetchWorkspaceTree();
      return;
    }
    openModal({ mode: 'import-root' });
  };

  const handleModalSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!modal || submitting) return;
    setModalError(null);
    setSubmitting(true);
    try {
      if (modal.mode === 'create-root') {
        const clean = nameInput.trim();
        if (!clean) {
          setModalError('请输入名称');
          return;
        }
        const res =
          modal.kind === 'board'
            ? await createBoard(clean, '')
            : await createFolder(clean, '');
        if (res.ok) {
          setModal(null);
          void fetchWorkspaceTree();
        } else {
          setModalError(res.error || '创建失败');
        }
      } else if (modal.mode === 'create-folder') {
        const clean = nameInput.trim();
        if (!clean) {
          setModalError('请输入文件夹名称');
          return;
        }
        const res = await createFolder(clean, modal.parentPath);
        if (res.ok) {
          setModal(null);
          useCanvasStore.getState().setFolderExpanded(modal.parentPath, true);
          void fetchWorkspaceTree();
        } else {
          setModalError(res.error || '新建文件夹失败');
        }
      } else if (modal.mode === 'create-board') {
        const clean = nameInput.trim();
        if (!clean) {
          setModalError('请输入画板名称');
          return;
        }
        const res = await createBoard(clean, modal.parentPath);
        if (res.ok) {
          setModal(null);
          if (modal.parentPath) {
            useCanvasStore.getState().setFolderExpanded(modal.parentPath, true);
          }
          void fetchWorkspaceTree();
        } else {
          setModalError(res.error || '新建画板失败');
        }
      } else if (modal.mode === 'import-root') {
        const clean = importPathInput.trim();
        if (!clean) {
          setModalError('请输入本地文件夹路径');
          return;
        }
        const res = await importRoot(clean);
        if (res.ok) {
          setModal(null);
          void fetchWorkspaceTree();
        } else {
          setModalError(res.error || '导入失败');
        }
      } else if (modal.mode === 'rename') {
        const clean = nameInput.trim();
        if (!clean) {
          setModalError('请输入新名称');
          return;
        }
        const res = await renameEntry(modal.node.path, clean);
        if (res.ok) {
          setModal(null);
          void fetchWorkspaceTree();
        } else {
          setModalError(res.error || '重命名失败');
        }
      } else if (modal.mode === 'delete') {
        const res = await deleteEntry(
          modal.node.path,
          modal.node.isRoot ? deleteFromDisk : true
        );
        if (res.ok) {
          setModal(null);
          void fetchWorkspaceTree();
        } else {
          setModalError(res.error || '删除失败');
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const openRowMenu = (e: ReactMouseEvent, node: WorkspaceTreeNode) => {
    e.preventDefault();
    e.stopPropagation();
    const menuW = 192;
    const menuH = 220;
    const x = Math.max(10, Math.min(e.clientX, window.innerWidth - menuW - 10));
    const y = Math.max(10, Math.min(e.clientY, window.innerHeight - menuH - 10));
    setRowMenu({ node, x, y });
  };

  const renderBoardStatusBadge = (
    node: WorkspaceTreeNode,
    isActive: boolean
  ) => {
    const act = boardActivities[node.path];
    const unread = unreadCompletedBoards[node.path];
    const isWorking = Boolean(act && act.totalActive > 0);
    const isError = !isWorking && act?.status === 'error';
    const isUnread = !isWorking && !isActive && Boolean(unread);

    if (isWorking) {
      return (
        <span
          className="mc-tree-status is-working"
          title={`正在执行 ${act!.totalActive} 项后台任务`}
          data-board-status="working"
        >
          <Loader2 size={11} className="nc-spin" />
          <span>{act!.totalActive}</span>
        </span>
      );
    }
    if (isError) {
      return (
        <span
          className="mc-tree-status is-error"
          title={act?.lastError || '最近一次任务执行失败，点击进入查看'}
          data-board-status="error"
        >
          <AlertCircle size={12} />
        </span>
      );
    }
    if (isUnread) {
      return (
        <span
          className="mc-tree-status is-unread"
          title={unread?.summary ? `${unread.summary} · 点击查看` : '后台生成已完成，点击查看'}
          data-board-status="ready_unread"
        >
          <span className="mc-tree-unread-dot" />
        </span>
      );
    }
    if (isActive && savingState === 'saving') {
      return (
        <span className="mc-tree-status is-saving" title="正在自动保存…" data-board-status="saving">
          <span className="mc-tree-saving-dot" />
        </span>
      );
    }
    const imgCount = node.imageCount || 0;
    const isEmpty = (node.nodeCount || 0) === 0 && imgCount === 0;
    return (
      <span
        className={`mc-tree-count ${isEmpty ? 'is-empty' : ''}`}
        title={isEmpty ? '空白画板' : `${imgCount} 张图片 · ${node.nodeCount || 0} 个节点`}
        data-board-status={isEmpty ? 'empty' : 'idle'}
      >
        {imgCount > 0 ? imgCount : ''}
      </span>
    );
  };

  const renderTreeNode = (
    node: WorkspaceTreeNode,
    depth: number,
    section: 'pinned' | 'main'
  ) => {
    const isActive = node.kind === 'board' && activeBoard?.path === node.path;
    const isFolder = node.kind === 'folder';
    const forceExpand = Boolean(query.trim());
    const expanded = forceExpand
      ? true
      : section === 'pinned'
        ? Boolean(pinnedExpanded[node.path])
        : Boolean(expandedFolderPaths[node.path]);

    const subStats = isFolder
      ? computeSubtreeStats(node, boardActivities, unreadCompletedBoards)
      : null;

    const thumbs =
      section === 'pinned'
        ? (node.kind === 'folder'
            ? node.previewUrls || []
            : node.coverUrl
              ? [node.coverUrl]
              : []
          ).slice(0, 3)
        : [];

    const indentPx = 10 + depth * 15;
    const isDraggingSelf = draggingPath === node.path;
    const isDropHighlighted = isFolder && dropTargetPath === node.path;
    const resolvedTargetFolder = isFolder ? node.path : getParentEntryPath(node.path);

    const handleRowDragStart = (e: ReactDragEvent<HTMLDivElement>) => {
      if (modal || moveModalSource) {
        e.preventDefault();
        return;
      }
      e.stopPropagation();
      setRowMenu(null);
      writeDraggedEntry(e.dataTransfer, {
        path: node.path,
        kind: node.kind,
        name: node.name,
      });
      setDraggingPath(node.path);
      setDraggingNested(node.path.includes('/'));
    };

    const handleRowDragOver = (e: ReactDragEvent<HTMLDivElement>) => {
      if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
      const dragged = getActiveDraggedEntry();
      if (dragged && !canDropEntryIntoFolder(dragged, resolvedTargetFolder)) {
        if (dropTargetPath === resolvedTargetFolder) {
          setDropTargetPath(null);
        }
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = 'move';
      if (dropTargetPath !== resolvedTargetFolder) {
        setDropTargetPath(resolvedTargetFolder);
      }

      // Spring-open collapsed folders after hovering 520ms (Finder-style)
      if (isFolder && !expanded) {
        const key = `${section}:${node.path}`;
        if (springTargetRef.current !== key) {
          clearSpringTimer();
          springTargetRef.current = key;
          springTimerRef.current = window.setTimeout(() => {
            if (section === 'pinned') {
              setPinnedExpanded((prev) => ({ ...prev, [node.path]: true }));
            } else {
              useCanvasStore.getState().setFolderExpanded(node.path, true);
            }
            springTimerRef.current = null;
            springTargetRef.current = null;
          }, 520);
        }
      } else {
        clearSpringTimer();
      }
    };

    const handleRowDragLeave = (e: ReactDragEvent<HTMLDivElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      if (springTargetRef.current === `${section}:${node.path}`) {
        clearSpringTimer();
      }
      if (dropTargetPath === resolvedTargetFolder) {
        setDropTargetPath(null);
      }
    };

    const handleRowDrop = (e: ReactDragEvent<HTMLDivElement>) => {
      if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
      e.preventDefault();
      e.stopPropagation();
      const dragged = readDraggedEntry(e.dataTransfer);
      resetDragState();
      if (dragged && canDropEntryIntoFolder(dragged, resolvedTargetFolder)) {
        void moveEntry(dragged.path, resolvedTargetFolder);
      }
    };

    return (
      <div key={`${section}:${node.path}`} className="mc-tree-branch">
        <div
          className={`mc-tree-row ${isActive ? 'is-active' : ''} ${
            isFolder ? 'is-folder' : 'is-board'
          } ${section === 'pinned' && depth === 0 ? 'is-pinned-root' : ''} ${
            isDraggingSelf ? 'is-dragging' : ''
          } ${isDropHighlighted ? 'is-drop-target' : ''}`}
          style={{ paddingLeft: indentPx }}
          draggable={!modal && !moveModalSource}
          data-tree-path={node.path}
          data-tree-kind={node.kind}
          data-drop-target={isDropHighlighted ? 'true' : undefined}
          onDragStart={handleRowDragStart}
          onDragEnd={resetDragState}
          onDragOver={handleRowDragOver}
          onDragLeave={handleRowDragLeave}
          onDrop={handleRowDrop}
          onContextMenu={(e) => openRowMenu(e, node)}
          onClick={() => {
            if (isFolder) {
              if (section === 'pinned') {
                setPinnedExpanded((prev) => ({ ...prev, [node.path]: !prev[node.path] }));
              } else {
                toggleFolderExpanded(node.path);
              }
            } else if (!isActive) {
              void openBoard(node.path);
            }
          }}
        >
          {/* Disclosure arrow for folders, spacer for boards */}
          {isFolder ? (
            <span className={`mc-tree-chevron ${expanded ? 'is-open' : ''}`} aria-hidden="true">
              <ChevronRight size={12} />
            </span>
          ) : (
            <span className="mc-tree-chevron-spacer" aria-hidden="true" />
          )}

          {/* Icon */}
          <span className="mc-tree-icon" aria-hidden="true">
            {isFolder ? (
              expanded ? <FolderOpen size={14} strokeWidth={1.7} /> : <Folder size={14} strokeWidth={1.7} />
            ) : (
              <Layers size={13.5} strokeWidth={1.75} />
            )}
          </span>

          {/* Label */}
          <span className="mc-tree-label" title={node.name}>
            {node.name}
          </span>

          {/* SOOTY-inspired mini stacked preview thumbs on pinned top-level items */}
          {section === 'pinned' && depth === 0 && thumbs.length > 0 && (
            <span className="mc-pinned-thumbs" aria-hidden="true">
              {thumbs.map((url, idx) => (
                <img
                  key={`${node.path}-thumb-${idx}`}
                  src={url}
                  alt=""
                  className="mc-pinned-thumb"
                  loading="lazy"
                />
              ))}
            </span>
          )}

          {/* Status indicator / count (switches smoothly with hover actions) */}
          <span className="mc-tree-trail">
            {isDropHighlighted ? (
              <span className="mc-tree-drop-pill">移入</span>
            ) : isFolder ? (
              subStats && subStats.workingCount > 0 ? (
                <span
                  className="mc-tree-status is-working"
                  title={`包含 ${subStats.workingCount} 个正在工作的画板`}
                >
                  <Loader2 size={11} className="nc-spin" />
                  <span>{subStats.workingJobs}</span>
                </span>
              ) : subStats && subStats.errorCount > 0 ? (
                <span className="mc-tree-status is-error" title="目录下有画板任务失败">
                  <AlertCircle size={12} />
                </span>
              ) : subStats && subStats.unreadCount > 0 ? (
                <span className="mc-tree-status is-unread" title="目录下有画板完成新产出">
                  <span className="mc-tree-unread-dot" />
                </span>
              ) : (
                <span className="mc-tree-count">
                  {subStats && subStats.totalBoards > 0 ? subStats.totalBoards : ''}
                </span>
              )
            ) : (
              renderBoardStatusBadge(node, isActive)
            )}
          </span>

          {/* Hover quick actions */}
          <span className="mc-tree-hover-actions" onClick={(e) => e.stopPropagation()}>
            {node.isRoot && (
              <button
                type="button"
                className={`mc-tree-mini-btn ${node.pinned ? 'is-pinned' : ''}`}
                title={node.pinned ? '取消置顶' : '置顶到顶部'}
                aria-label={node.pinned ? `取消置顶 ${node.name}` : `置顶 ${node.name}`}
                data-action="sidebar-toggle-pin"
                onClick={() => void togglePinRoot(node.path)}
              >
                <Pin size={11.5} />
              </button>
            )}
            {isFolder && (
              <button
                type="button"
                className="mc-tree-mini-btn"
                title={`在「${node.name}」下新建画板`}
                aria-label={`在 ${node.name} 下新建画板`}
                onClick={() =>
                  openModal({
                    mode: 'create-board',
                    parentPath: node.path,
                    parentName: node.name,
                  })
                }
              >
                <Plus size={12} />
              </button>
            )}
            <button
              type="button"
              className="mc-tree-mini-btn"
              title="更多操作"
              aria-label={`${node.name} 更多操作`}
              onClick={(e) => openRowMenu(e, node)}
            >
              <MoreHorizontal size={12} />
            </button>
          </span>
        </div>

        {/* Children */}
        {isFolder && expanded && (
          <div className="mc-tree-children">
            {(node.children || []).length > 0 ? (
              (node.children || []).map((child) => renderTreeNode(child, depth + 1, section))
            ) : (
              <button
                type="button"
                className="mc-tree-empty-hint"
                style={{ paddingLeft: indentPx + 24 }}
                onDragOver={(e) => {
                  if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                  const dragged = getActiveDraggedEntry();
                  if (dragged && !canDropEntryIntoFolder(dragged, node.path)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.dataTransfer.dropEffect = 'move';
                  if (dropTargetPath !== node.path) setDropTargetPath(node.path);
                }}
                onDrop={(e) => {
                  if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                  e.preventDefault();
                  e.stopPropagation();
                  const dragged = readDraggedEntry(e.dataTransfer);
                  resetDragState();
                  if (dragged && canDropEntryIntoFolder(dragged, node.path)) {
                    void moveEntry(dragged.path, node.path);
                  }
                }}
                onClick={() =>
                  openModal({
                    mode: 'create-board',
                    parentPath: node.path,
                    parentName: node.name,
                  })
                }
              >
                <Plus size={11} /> 新建画板
              </button>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      <aside
        className={`mc-sidebar-shell ${sidebarOpen ? 'is-open' : 'is-collapsed'} ${
          resizing ? 'is-resizing' : ''
        }`}
        style={{ '--mc-sidebar-w': `${sidebarWidth}px` } as React.CSSProperties}
        aria-label="项目目录侧边栏"
        aria-hidden={!sidebarOpen}
        data-testid="workspace-sidebar"
      >
        <div className="mc-sidebar">
          {/* Top Header */}
          <div className="mc-sidebar-head">
            <button
              type="button"
              className="mc-sidebar-brand-btn"
              onClick={() => void openFolderInHub('')}
              title="返回全部项目文件夹视图"
            >
              <AnvelMark size={18} />
              <span>Anvel</span>
            </button>

            <div className="mc-sidebar-head-actions">
              <div className="mc-sidebar-create-wrap" ref={createMenuRef}>
                <button
                  type="button"
                  className={`nc-tool-btn mc-sidebar-icon-btn ${createMenuOpen ? 'is-active' : ''}`}
                  onClick={() => setCreateMenuOpen((v) => !v)}
                  title="新建项目、文件夹或画板"
                  aria-label="新建"
                  aria-expanded={createMenuOpen}
                >
                  <Plus size={14} />
                </button>
                {createMenuOpen && (
                  <div className="mc-sidebar-popover nc-glass" role="menu">
                    {activeBoard && (
                      <button
                        type="button"
                        className="nc-context-item"
                        onClick={() => {
                          setCreateMenuOpen(false);
                          const parent = activeBoard.path.includes('/')
                            ? activeBoard.path.slice(0, activeBoard.path.lastIndexOf('/'))
                            : '';
                          if (parent) {
                            openModal({
                              mode: 'create-board',
                              parentPath: parent,
                              parentName: parent.split('/').pop() || '当前目录',
                            });
                          } else {
                            openModal({ mode: 'create-root', kind: 'board' });
                          }
                        }}
                      >
                        <span className="nc-context-item-main">
                          <Layers size={13} /> 新建同级画板
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      className="nc-context-item"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        openModal({ mode: 'create-root', kind: 'folder' });
                      }}
                    >
                      <span className="nc-context-item-main">
                        <FolderPlus size={13} /> 新建项目文件夹
                      </span>
                    </button>
                    <button
                      type="button"
                      className="nc-context-item"
                      onClick={() => {
                        setCreateMenuOpen(false);
                        openModal({ mode: 'create-root', kind: 'board' });
                      }}
                    >
                      <span className="nc-context-item-main">
                        <Plus size={13} /> 新建独立画板
                      </span>
                    </button>
                    <div className="nc-context-sep" />
                    <button
                      type="button"
                      className="nc-context-item"
                      onClick={() => void handleImportAction()}
                    >
                      <span className="nc-context-item-main">
                        <FolderInput size={13} /> 导入本地文件夹
                      </span>
                    </button>
                  </div>
                )}
              </div>

              <button
                type="button"
                className="nc-tool-btn mc-sidebar-icon-btn"
                onClick={() => void openFolderInHub('')}
                title="全部项目首页"
                aria-label="全部项目首页"
              >
                <Home size={13.5} />
              </button>

              <button
                type="button"
                className="nc-tool-btn mc-sidebar-icon-btn"
                onClick={toggleSidebar}
                title={`收起侧边栏 (${sidebarShortcut})`}
                aria-label="收起侧边栏"
                data-action="collapse-sidebar"
              >
                <PanelLeftClose size={14} />
              </button>
            </div>
          </div>

          {/* Compact Search Bar */}
          <div className="mc-sidebar-search-wrap">
            <div className="mc-sidebar-search">
              <Search size={12.5} className="mc-sidebar-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="mc-sidebar-search-input"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="筛选项目或画板"
                aria-label="筛选项目或画板"
              />
              {query && (
                <button
                  type="button"
                  className="mc-sidebar-search-clear"
                  onClick={() => setQuery('')}
                  aria-label="清空筛选"
                >
                  <X size={11.5} />
                </button>
              )}
            </div>
          </div>

          {/* Scrollable Directory Tree Body */}
          <div className="mc-sidebar-scroll">
            {/* Dynamic Live Activity Strip (only appears when boards are working / unread / error) */}
            {liveBoards.length > 0 && !query.trim() && (
              <section className="mc-sidebar-section" aria-label="画板动态">
                <div className="mc-sidebar-section-head">
                  <span>动态</span>
                  <span className="mc-sidebar-section-count">{liveBoards.length}</span>
                </div>
                <div className="mc-sidebar-live-list">
                  {liveBoards.map((item) => {
                    const isCurrent = activeBoard?.path === item.path;
                    return (
                      <button
                        key={`live:${item.path}`}
                        type="button"
                        className={`mc-live-board-row is-${item.state} ${isCurrent ? 'is-current' : ''}`}
                        onClick={() => {
                          if (!isCurrent) void openBoard(item.path);
                        }}
                        title={`${item.name} · ${item.detail}`}
                      >
                        <span className="mc-live-board-indicator" aria-hidden="true">
                          {item.state === 'working' ? (
                            <Loader2 size={11.5} className="nc-spin" />
                          ) : item.state === 'error' ? (
                            <AlertCircle size={11.5} />
                          ) : (
                            <span className="mc-tree-unread-dot" />
                          )}
                        </span>
                        <span className="mc-live-board-name">{item.name}</span>
                        <span className="mc-live-board-meta">
                          {item.state === 'working'
                            ? item.detail
                            : item.state === 'error'
                              ? '失败'
                              : '新产出'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Dynamic Pinned Section (hidden when empty) */}
            {pinnedRoots.length > 0 && !query.trim() && (
              <section
                className="mc-sidebar-section"
                aria-label="已置顶项目"
                data-testid="sidebar-pinned-section"
              >
                <div className="mc-sidebar-section-head">
                  <span>置顶</span>
                  <span className="mc-sidebar-section-count">{pinnedRoots.length}</span>
                </div>
                <div className="mc-tree-list">
                  {pinnedRoots.map((root) => renderTreeNode(root, 0, 'pinned'))}
                </div>
              </section>
            )}

            {/* Main Directory Tree */}
            <section
              className="mc-sidebar-section"
              aria-label="项目目录"
              onDragOver={(e) => {
                if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                const dragged = getActiveDraggedEntry();
                if (dragged && !canDropEntryIntoFolder(dragged, '')) return;
                // Only handle background area of the section when not caught by a row
                if ((e.target as HTMLElement)?.closest?.('.mc-tree-row')) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                if (dropTargetPath !== '') setDropTargetPath('');
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                if (dropTargetPath === '') setDropTargetPath(null);
              }}
              onDrop={(e) => {
                if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                if ((e.target as HTMLElement)?.closest?.('.mc-tree-row')) return;
                e.preventDefault();
                const dragged = readDraggedEntry(e.dataTransfer);
                resetDragState();
                if (dragged && canDropEntryIntoFolder(dragged, '')) {
                  void moveEntry(dragged.path, '');
                }
              }}
            >
              <div
                className={`mc-sidebar-section-head ${
                  draggingNested && dropTargetPath === '' ? 'is-root-drop-target' : ''
                }`}
                data-testid="sidebar-root-drop-head"
              >
                <span>{query.trim() ? '匹配结果' : '项目目录'}</span>
                <span className="mc-sidebar-section-count">{filteredTree.length}</span>
              </div>

              {draggingNested && !query.trim() && (
                <div
                  className={`mc-sidebar-root-dropzone ${
                    dropTargetPath === '' ? 'is-active' : ''
                  }`}
                  data-testid="sidebar-root-dropzone"
                  onDragOver={(e) => {
                    if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                    const dragged = getActiveDraggedEntry();
                    if (dragged && !canDropEntryIntoFolder(dragged, '')) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = 'move';
                    if (dropTargetPath !== '') setDropTargetPath('');
                  }}
                  onDragLeave={(e) => {
                    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                    if (dropTargetPath === '') setDropTargetPath(null);
                  }}
                  onDrop={(e) => {
                    if (!isWorkspaceEntryDrag(e.dataTransfer)) return;
                    e.preventDefault();
                    e.stopPropagation();
                    const dragged = readDraggedEntry(e.dataTransfer);
                    resetDragState();
                    if (dragged && canDropEntryIntoFolder(dragged, '')) {
                      void moveEntry(dragged.path, '');
                    }
                  }}
                >
                  <Home size={12} />
                  <span>{dropTargetPath === '' ? '松开移至全部项目根目录' : '拖到此处移出至根目录'}</span>
                </div>
              )}

              {filteredTree.length > 0 ? (
                <div className="mc-tree-list" data-testid="sidebar-tree-list">
                  {filteredTree.map((root) => renderTreeNode(root, 0, 'main'))}
                </div>
              ) : query.trim() ? (
                <div className="mc-sidebar-empty">
                  <span>未找到包含“{query.trim()}”的目录</span>
                  <button
                    type="button"
                    className="mc-sidebar-empty-btn"
                    onClick={() => setQuery('')}
                  >
                    清空筛选
                  </button>
                </div>
              ) : (
                <div className="mc-sidebar-empty">
                  <span>暂无项目目录</span>
                  <button
                    type="button"
                    className="mc-sidebar-empty-btn"
                    onClick={() => openModal({ mode: 'create-root', kind: 'folder' })}
                  >
                    <FolderPlus size={12} /> 新建项目
                  </button>
                </div>
              )}
            </section>
          </div>

          {/* Bottom Utility Footer: Houses Settings, Theme & Fullscreen (migrated from top-right HUD) */}
          <div className="mc-sidebar-foot" data-testid="sidebar-footer">
            <button
              type="button"
              className={`mc-sidebar-settings-btn ${settingsOpen ? 'is-active' : ''}`}
              onClick={toggleSettings}
              title={
                updateState?.status === 'available' && updateState.latestVersion
                  ? `设置 · 发现新版本 v${updateState.latestVersion}`
                  : updateState?.status === 'ready-to-restart'
                    ? '设置 · 新版本已就绪，重启生效'
                    : connectedCount === 0
                      ? '设置 · 接入 CLI 与模型 (未接入)'
                      : `设置 · 模型、CLI 与版本 (${settingsShortcut})`
              }
              data-action="sidebar-open-settings"
            >
              <Settings size={14} />
              <span>设置</span>
              {hasSettingsDot && (
                <span className="mc-sidebar-settings-pill">
                  {updateState?.status === 'available' ||
                  updateState?.status === 'ready-to-restart'
                    ? '新版本'
                    : '未接入'}
                </span>
              )}
            </button>

            <div className="mc-sidebar-foot-icons">
              <button
                type="button"
                className="nc-tool-btn mc-sidebar-icon-btn"
                onClick={toggleTheme}
                title={theme === 'dark' ? '切换浅色外观' : '切换深色外观'}
                aria-label="切换主题"
                data-action="sidebar-toggle-theme"
              >
                {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              </button>
              <button
                type="button"
                className="nc-tool-btn mc-sidebar-icon-btn"
                onClick={() => void toggleFullscreen()}
                title={isFullscreen ? '退出全屏 (F11)' : '全屏 (F11)'}
                aria-label={isFullscreen ? '退出全屏' : '全屏'}
                data-action="sidebar-toggle-fullscreen"
              >
                {isFullscreen ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
              </button>
            </div>
          </div>
        </div>

        {/* SOOTY-inspired Drag Resize Handle */}
        {sidebarOpen && (
          <div
            className="mc-sidebar-resizer"
            role="separator"
            aria-orientation="vertical"
            aria-label="拖动调整侧边栏宽度"
            onMouseDown={handleResizePointerDown}
          >
            <span className="mc-sidebar-resizer-pill" aria-hidden="true" />
          </div>
        )}
      </aside>

      {/* Row Context Menu */}
      {rowMenu && (
        <div
          className="nc-context-menu nc-glass"
          style={{ left: rowMenu.x, top: rowMenu.y }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => e.preventDefault()}
        >
          {rowMenu.node.kind === 'folder' ? (
            <>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  const target = rowMenu.node;
                  setRowMenu(null);
                  openModal({
                    mode: 'create-board',
                    parentPath: target.path,
                    parentName: target.name,
                  });
                }}
              >
                <span className="nc-context-item-main">
                  <Plus size={13} /> 新建画板
                </span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  const target = rowMenu.node;
                  setRowMenu(null);
                  openModal({
                    mode: 'create-folder',
                    parentPath: target.path,
                    parentName: target.name,
                  });
                }}
              >
                <span className="nc-context-item-main">
                  <FolderPlus size={13} /> 新建子文件夹
                </span>
              </button>
              <button
                type="button"
                className="nc-context-item"
                onClick={() => {
                  const target = rowMenu.node;
                  setRowMenu(null);
                  void openFolderInHub(target.path);
                }}
              >
                <span className="nc-context-item-main">
                  <FolderOpen size={13} /> 在文件夹视图打开
                </span>
              </button>
            </>
          ) : (
            <button
              type="button"
              className="nc-context-item"
              onClick={() => {
                const target = rowMenu.node;
                setRowMenu(null);
                if (activeBoard?.path !== target.path) {
                  void openBoard(target.path);
                }
              }}
            >
              <span className="nc-context-item-main">
                <Layers size={13} /> 打开画板
              </span>
            </button>
          )}

          {rowMenu.node.isRoot && (
            <button
              type="button"
              className="nc-context-item"
              onClick={() => {
                const target = rowMenu.node;
                setRowMenu(null);
                void togglePinRoot(target.path);
              }}
            >
              <span className="nc-context-item-main">
                <Pin size={13} /> {rowMenu.node.pinned ? '取消置顶' : '置顶到最顶部'}
              </span>
            </button>
          )}

          <div className="nc-context-sep" />

          <button
            type="button"
            className="nc-context-item"
            onClick={() => {
              const target = rowMenu.node;
              setRowMenu(null);
              void openInFileManager(target.dirPath);
            }}
          >
            <span className="nc-context-item-main">
              <FolderOpen size={13} />{' '}
              {desktopClient.platform === 'darwin' ? '在访达中显示' : '打开本地目录'}
            </span>
          </button>

          <button
            type="button"
            className="nc-context-item"
            data-action="sidebar-move-entry"
            onClick={() => {
              const target = rowMenu.node;
              setRowMenu(null);
              setMoveModalSource({
                path: target.path,
                name: target.name,
                kind: target.kind,
              });
            }}
          >
            <span className="nc-context-item-main">
              <FolderInput size={13} /> 移动到…
            </span>
          </button>

          <button
            type="button"
            className="nc-context-item"
            onClick={() => {
              const target = rowMenu.node;
              setRowMenu(null);
              openModal({ mode: 'rename', node: target });
            }}
          >
            <span className="nc-context-item-main">
              <Edit3 size={13} /> 重命名
            </span>
          </button>

          <button
            type="button"
            className="nc-context-item is-danger"
            onClick={() => {
              const target = rowMenu.node;
              setRowMenu(null);
              openModal({ mode: 'delete', node: target });
            }}
          >
            <span className="nc-context-item-main">
              <Trash2 size={13} />{' '}
              {rowMenu.node.isRoot ? '移除 / 删除' : '删除'}
            </span>
          </button>
        </div>
      )}

      {/* Move Entry Picker Modal */}
      {moveModalSource && (
        <MoveEntryModal
          source={moveModalSource}
          onClose={() => setMoveModalSource(null)}
        />
      )}

      {/* Sidebar CRUD Modal */}
      {modal && (
        <div
          className="nc-lightbox-backdrop"
          onClick={() => {
            if (!submitting) setModal(null);
          }}
        >
          <form
            className="nc-lightbox-card nc-glass mc-modal-card"
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleModalSubmit(e)}
          >
            <div className="nc-row-between">
              <strong style={{ fontSize: 13.5 }}>
                {modal.mode === 'create-root' &&
                  (modal.kind === 'board' ? '新建独立画板' : '新建项目文件夹')}
                {modal.mode === 'create-folder' && `在「${modal.parentName}」下新建子文件夹`}
                {modal.mode === 'create-board' && `在「${modal.parentName}」下新建画板`}
                {modal.mode === 'import-root' && '导入已有本地文件夹'}
                {modal.mode === 'rename' && `重命名「${modal.node.name}」`}
                {modal.mode === 'delete' &&
                  (modal.node.isRoot
                    ? deleteFromDisk
                      ? '永久删除项目'
                      : '从列表移除项目'
                    : modal.node.kind === 'board'
                      ? '删除画板'
                      : '删除文件夹')}
              </strong>
              <button
                type="button"
                className="nc-tool-btn"
                disabled={submitting}
                onClick={() => setModal(null)}
                aria-label="关闭"
              >
                <X size={14} />
              </button>
            </div>

            {modal.mode === 'delete' ? (
              <>
                <div className="mc-modal-desc">
                  {modal.node.isRoot && !deleteFromDisk
                    ? `确定从 Anvel 列表移除「${modal.node.name}」吗？原本地文件夹将保留在磁盘中。`
                    : `确定永久删除「${modal.node.name}」及其本地文件夹吗？此操作无法撤销。`}
                </div>
                {modal.node.isRoot && (
                  <label className="mc-modal-checkbox">
                    <input
                      type="checkbox"
                      checked={deleteFromDisk}
                      disabled={submitting}
                      onChange={(e) => setDeleteFromDisk(e.target.checked)}
                    />
                    <span>同时永久删除磁盘上的本地文件夹（不可恢复）</span>
                  </label>
                )}
              </>
            ) : modal.mode === 'import-root' ? (
              <input
                className="nc-input"
                autoFocus
                value={importPathInput}
                disabled={submitting}
                onChange={(e) => {
                  setImportPathInput(e.target.value);
                  if (modalError) setModalError(null);
                }}
                placeholder={`${workspaceDir || '/path/to/folder'}`}
              />
            ) : (
              <input
                className="nc-input"
                autoFocus
                value={nameInput}
                disabled={submitting}
                onChange={(e) => {
                  setNameInput(e.target.value);
                  if (modalError) setModalError(null);
                }}
                placeholder="输入名称..."
              />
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
                autoFocus={modal.mode === 'delete'}
                disabled={submitting}
                onClick={() => setModal(null)}
              >
                取消
              </button>
              <button
                type="submit"
                disabled={
                  submitting ||
                  (modal.mode === 'import-root'
                    ? !importPathInput.trim()
                    : modal.mode !== 'delete' && !nameInput.trim())
                }
                className={`nc-btn ${
                  modal.mode === 'delete' && (!modal.node.isRoot || deleteFromDisk)
                    ? 'nc-btn-danger'
                    : 'nc-btn-cta'
                }`}
              >
                {submitting ? <Loader2 size={13} className="nc-spin" /> : <Check size={13} />}
                {modal.mode === 'delete'
                  ? modal.node.isRoot && !deleteFromDisk
                    ? '从列表移除'
                    : '确认删除'
                  : '确定'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
