import type { WorkspaceTreeNode } from '../types';

export const ANVEL_ENTRY_DND_MIME = 'application/x-anvel-entry';

export interface DraggedWorkspaceEntry {
  path: string;
  kind: 'folder' | 'board';
  name: string;
}

export interface MoveFolderTargetOption {
  path: string;
  name: string;
  depth: number;
  disabled: boolean;
  reason?: string;
}

let activeDraggedEntry: DraggedWorkspaceEntry | null = null;
const listeners = new Set<(entry: DraggedWorkspaceEntry | null) => void>();

export function getActiveDraggedEntry(): DraggedWorkspaceEntry | null {
  return activeDraggedEntry;
}

export function setActiveDraggedEntry(entry: DraggedWorkspaceEntry | null): void {
  activeDraggedEntry = entry;
  for (const cb of listeners) {
    try {
      cb(entry);
    } catch {
      // ignore listener errors
    }
  }
}

export function subscribeDraggedEntry(
  cb: (entry: DraggedWorkspaceEntry | null) => void
): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function getParentEntryPath(entryPath: string): string {
  const clean = String(entryPath || '').replace(/\/+$/, '');
  const idx = clean.lastIndexOf('/');
  return idx >= 0 ? clean.slice(0, idx) : '';
}

export function isWorkspaceEntryDrag(dt: DataTransfer | null | undefined): boolean {
  if (activeDraggedEntry) return true;
  if (!dt?.types) return false;
  return Array.from(dt.types).includes(ANVEL_ENTRY_DND_MIME);
}

export function writeDraggedEntry(dt: DataTransfer, entry: DraggedWorkspaceEntry): void {
  setActiveDraggedEntry(entry);
  try {
    dt.effectAllowed = 'move';
    dt.setData(ANVEL_ENTRY_DND_MIME, JSON.stringify(entry));
    // Fallback text/plain for browsers requiring a standard MIME type to initiate drag
    dt.setData('text/plain', entry.name);
  } catch {
    // ignore browser restrictions
  }
}

export function readDraggedEntry(dt: DataTransfer | null | undefined): DraggedWorkspaceEntry | null {
  if (dt) {
    try {
      const raw = dt.getData(ANVEL_ENTRY_DND_MIME);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<DraggedWorkspaceEntry>;
        if (
          parsed &&
          typeof parsed.path === 'string' &&
          parsed.path.trim() &&
          (parsed.kind === 'folder' || parsed.kind === 'board')
        ) {
          return {
            path: parsed.path.trim(),
            kind: parsed.kind,
            name: typeof parsed.name === 'string' ? parsed.name : parsed.path.trim(),
          };
        }
      }
    } catch {
      // fall back to active in-memory drag state
    }
  }
  return activeDraggedEntry;
}

/**
 * Validate whether `source` can be moved directly into `targetFolderPath` ('' = workspace root).
 */
export function canDropEntryIntoFolder(
  source: DraggedWorkspaceEntry | null | undefined,
  targetFolderPath: string
): boolean {
  if (!source || !source.path) return false;
  const cleanSource = source.path.replace(/\/+$/, '');
  const cleanTarget = String(targetFolderPath || '').replace(/\/+$/, '');
  if (!cleanSource) return false;
  // Already directly inside the target folder (no-op)
  if (getParentEntryPath(cleanSource) === cleanTarget) return false;
  // Cannot move a folder into itself or any of its own descendants
  if (
    cleanTarget &&
    (cleanTarget === cleanSource || cleanTarget.startsWith(`${cleanSource}/`))
  ) {
    return false;
  }
  return true;
}

/**
 * Flatten the workspace tree into selectable folder destinations for a "Move to..." picker modal.
 */
export function buildMoveTargetOptions(
  tree: WorkspaceTreeNode[],
  source: { path: string; kind: 'folder' | 'board' }
): MoveFolderTargetOption[] {
  const sourceParent = getParentEntryPath(source.path);
  const options: MoveFolderTargetOption[] = [
    {
      path: '',
      name: '全部项目（根目录）',
      depth: 0,
      disabled: sourceParent === '',
      reason: sourceParent === '' ? '当前位置' : undefined,
    },
  ];

  const walk = (nodes: WorkspaceTreeNode[], depth: number) => {
    for (const node of nodes) {
      if (node.kind !== 'folder') continue;
      const isSelfOrChild =
        node.path === source.path || node.path.startsWith(`${source.path}/`);
      const isCurrentParent = node.path === sourceParent;
      options.push({
        path: node.path,
        name: node.name,
        depth,
        disabled: isSelfOrChild || isCurrentParent,
        reason: isCurrentParent ? '当前位置' : isSelfOrChild ? '不可移入自身' : undefined,
      });
      if (node.children && node.children.length > 0) {
        walk(node.children, depth + 1);
      }
    }
  };

  walk(tree, 1);
  return options;
}
