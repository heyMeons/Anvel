import {
  useEffect,
  useState,
  type DragEvent as ReactDragEvent,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { Layers, MoreHorizontal, Pin } from 'lucide-react';
import type { FolderPreviewItem } from '../types';

/**
 * Shared Foldap-inspired folder silhouette (300 x 222, rounded top-left tab with smooth S-slope).
 * Always rendered inside an aspect-ratio: 300 / 222 container so corners stay strictly circular.
 */
export const FOLDER_VIEWBOX_W = 300;
export const FOLDER_VIEWBOX_H = 222;
export const FOLDER_BACK_PATH =
  'M 22 0 L 96 0 C 110 0 116 4 123 12 C 130 20 136 24 150 24 L 278 24 A 22 22 0 0 1 300 46 L 300 200 A 22 22 0 0 1 278 222 L 22 222 A 22 22 0 0 1 0 200 L 0 22 A 22 22 0 0 1 22 0 Z';

export interface GlassFolderCardProps {
  folderPath: string;
  label: string;
  meta: string;
  submeta?: string;
  submetaTitle?: string;
  tone?: 'light' | 'dark';
  previews?: FolderPreviewItem[];
  pinned?: boolean;
  onTogglePin?: () => void;
  workingCount?: number;
  justCreated?: boolean;
  menuOpen?: boolean;
  draggable?: boolean;
  isDragging?: boolean;
  isDropTarget?: boolean;
  onDragStart?: (e: ReactDragEvent<HTMLDivElement>) => void;
  onDragEnd?: (e: ReactDragEvent<HTMLDivElement>) => void;
  onDragOver?: (e: ReactDragEvent<HTMLDivElement>) => void;
  onDragLeave?: (e: ReactDragEvent<HTMLDivElement>) => void;
  onDrop?: (e: ReactDragEvent<HTMLDivElement>) => void;
  onOpen: () => void;
  onOpenMenu: (anchor: { screenX: number; screenY: number }) => void;
  onContextMenu?: (e: ReactMouseEvent<HTMLDivElement>) => void;
}

function PreviewThumb({ item }: { item: FolderPreviewItem }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [item.coverUrl]);

  if (!item.coverUrl || failed) {
    return (
      <div className="mc-fold-sheet-empty">
        <Layers size={14} strokeWidth={1.6} aria-hidden="true" />
        <span className="mc-fold-sheet-empty-name">{item.name}</span>
      </div>
    );
  }

  return (
    <img
      className="mc-fold-sheet-img"
      src={item.coverUrl}
      alt=""
      loading="lazy"
      decoding="async"
      draggable={false}
      onError={() => setFailed(true)}
    />
  );
}

export function GlassFolderCard({
  folderPath,
  label,
  meta,
  submeta,
  submetaTitle,
  tone = 'dark',
  previews = [],
  pinned = false,
  onTogglePin,
  workingCount = 0,
  justCreated = false,
  menuOpen = false,
  draggable = false,
  isDragging = false,
  isDropTarget = false,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  onOpen,
  onOpenMenu,
  onContextMenu,
}: GlassFolderCardProps) {
  const visible = previews.slice(0, 3);
  const count = visible.length;

  return (
    <div
      className={`mc-fold-wrap ${justCreated ? 'is-just-created' : ''} ${
        isDragging ? 'is-dragging' : ''
      } ${isDropTarget ? 'is-drop-target' : ''}`}
      data-folder-path={folderPath}
      data-drop-target={isDropTarget ? 'true' : undefined}
      data-tone={tone}
      draggable={draggable}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
      onContextMenu={onContextMenu}
    >
      <div
        className={`mc-fold-card ${count === 0 ? 'is-empty' : ''} ${
          menuOpen ? 'is-menu-open' : ''
        } ${isDropTarget ? 'is-drop-target' : ''}`}
        data-tone={tone}
      >
        <div className="mc-fold-visual">
          {/* Neutral matte folder backplate with raised top-left tab */}
          <svg
            className="mc-fold-back-svg"
            viewBox={`0 0 ${FOLDER_VIEWBOX_W} ${FOLDER_VIEWBOX_H}`}
            aria-hidden="true"
          >
            <path className="mc-fold-back-fill" d={FOLDER_BACK_PATH} />
            <path className="mc-fold-back-stroke" d={FOLDER_BACK_PATH} />
          </svg>

          {/* Up to 3 tucked board preview cards fanned behind the frosted glass front pocket */}
          {count > 0 && (
            <div className={`mc-fold-stack is-count-${count}`} aria-hidden="true">
              {visible.map((item, idx) => (
                <div
                  key={`${item.kind}:${item.path}:${idx}`}
                  className={`mc-fold-sheet is-slot-${idx}`}
                  data-pinned-cover={item.isPinnedCover ? 'true' : undefined}
                >
                  <PreviewThumb item={item} />
                </div>
              ))}
            </div>
          )}

          {/* Frosted glass front pocket */}
          <div className="mc-fold-front">
            <button
              type="button"
              className="mc-fold-hit"
              aria-label={`打开文件夹 ${label}，${meta}`}
              onClick={onOpen}
            />

            {workingCount > 0 && !isDropTarget && (
              <div className="mc-fold-working-pill" aria-label={`正在执行 ${workingCount} 个任务`}>
                <span className="mc-fold-working-dot" />
                <span>工作中 · {workingCount}</span>
              </div>
            )}

            {isDropTarget && (
              <div className="mc-fold-drop-pill" aria-hidden="true">
                松开移入
              </div>
            )}

            <div className="mc-fold-info">
              <span className="mc-fold-title" title={label}>
                {label}
              </span>
              <span className="mc-fold-meta">{meta}</span>
            </div>

            <div className="mc-fold-actions" onClick={(e) => e.stopPropagation()}>
              {onTogglePin && (
                <button
                  type="button"
                  className={`mc-fold-action-btn ${pinned ? 'is-pinned' : ''}`}
                  data-action="folder-toggle-pin"
                  aria-label={pinned ? `取消置顶 ${label}` : `置顶 ${label}`}
                  aria-pressed={pinned}
                  title={pinned ? '取消置顶' : '置顶到最顶部'}
                  onClick={onTogglePin}
                >
                  <Pin size={13} fill={pinned ? 'currentColor' : 'none'} />
                </button>
              )}
              <button
                type="button"
                className="mc-fold-action-btn"
                data-action="folder-more-menu"
                aria-label={`${label} 更多操作`}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                title="更多操作"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  onOpenMenu({ screenX: rect.right, screenY: rect.bottom + 6 });
                }}
              >
                <MoreHorizontal size={15} />
              </button>
            </div>
          </div>
        </div>
      </div>

      {submeta && (
        <div className="mc-fold-submeta" title={submetaTitle || submeta}>
          {submeta}
        </div>
      )}
    </div>
  );
}
