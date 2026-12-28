import { useRef, useState, type ChangeEvent, type DragEvent } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Image as ImageIcon, MessageSquare, Star, Upload } from 'lucide-react';
import { useClickVsDrag } from '../../lib/pointer-click';
import { useCanvasStore } from '../../store/canvas-store';
import type { ImageNodeData, ImageRole } from '../../types';
import { ImeInput } from '../ImeInputs';
import { ImageActionToolbar } from './ImageActionToolbar';
import { NodeCornerDropdown } from './NodeCornerDropdown';

const ROLE_OPTIONS: Array<{ value: ImageRole; label: string }> = [
  { value: 'reference', label: '参考图' },
  { value: 'subject', label: '主体图' },
  { value: 'style', label: '风格图' },
  { value: 'composition', label: '构图图' },
  { value: 'base', label: '底图' },
];

export function ImageNode({ id, data, selected }: NodeProps & { data: ImageNodeData }) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const { onPointerDown, isPureClick } = useClickVsDrag();
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);

  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const toggleNodeStar = useCanvasStore((s) => s.toggleNodeStar);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const openLightbox = useCanvasStore((s) => s.openLightbox);
  const openChatWithNode = useCanvasStore((s) => s.openChatWithNode);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    await uploadImageFile(file, { nodeId: id });
  };

  const handleInputChange = async (e: ChangeEvent<HTMLInputElement>) => {
    await handleFile(e.target.files?.[0]);
    e.target.value = '';
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const file = Array.from(e.dataTransfer.files || []).find((f) => f.type.startsWith('image/'));
    await handleFile(file);
  };

  const openOriginalLightbox = () => {
    if (!data.url) return;
    openLightbox({
      nodeId: id,
      title: data.title || '参考图',
      versions: [],
      activeVersionId: null,
      singleUrl: data.url,
    });
  };

  const hasImage = Boolean(data.url);
  const isStarred = Boolean(data.starred);

  return (
    <div className="nc-artboard-wrap" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
      {selected && hasImage && <ImageActionToolbar nodeId={id} />}

      {/* Minimal floating label above card */}
      <div className="nc-node-float-label">
        <ImageIcon size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        <ImeInput
          className="nc-float-title-input nodrag nopan nokey"
          value={data.title || ''}
          placeholder="参考图"
          onMouseDown={(e) => e.stopPropagation()}
          onValueChange={(title) => updateNodeData(id, { title })}
        />
      </div>

      {/* Unified Artboard Card with Corner Liquid Glass Controls (no bottom dock needed) */}
      <div
        className={`nc-board nc-board-ref ${hasImage ? 'has-image' : ''} ${selected ? 'is-selected' : ''}`}
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          style={{ display: 'none' }}
          onChange={(e) => void handleInputChange(e)}
        />

        {hasImage && data.url ? (
          <div className="nc-media-stage has-image">
            <img
              src={data.url}
              alt={data.title || '参考图'}
              draggable={false}
              decoding="async"
              onPointerDown={onPointerDown}
              onDoubleClick={openOriginalLightbox}
            />
          </div>
        ) : (
          <div
            className="nc-media-dropzone"
            onPointerDown={onPointerDown}
            onClick={(e) => {
              if (isPureClick(e)) {
                fileRef.current?.click();
              }
            }}
          >
            <Upload size={19} strokeWidth={1.6} />
            <div style={{ fontSize: 12 }}>点击或拖入参考图</div>
          </div>
        )}

        {/* Top-Left Star Button: pinned visible when starred, revealed on hover when unstarred */}
        {hasImage && (
          <div className={`nc-corner-slot nc-corner-tl ${isStarred ? 'is-pinned' : 'nc-corner-hover-only'}`}>
            <button
              type="button"
              className={`nc-star-corner-btn nc-glass nodrag ${isStarred ? 'is-starred' : ''}`}
              data-action="toggle-node-star"
              data-starred={isStarred ? 'true' : 'false'}
              aria-pressed={isStarred}
              aria-label={isStarred ? '取消星标' : '星标收藏'}
              title={isStarred ? '取消星标' : '星标收藏'}
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                toggleNodeStar(id);
              }}
            >
              <Star size={13} fill={isStarred ? 'currentColor' : 'none'} />
            </button>
          </div>
        )}

        {/* Bottom-Left Role Dropdown Tag (unified with PromptNode bottom-left layout) */}
        <div className={`nc-corner-slot nc-corner-bl ${roleMenuOpen ? 'is-pinned' : ''}`}>
          <NodeCornerDropdown
            value={data.role || 'reference'}
            options={ROLE_OPTIONS}
            onChange={(role) => updateNodeData(id, { role })}
            open={roleMenuOpen}
            onOpenChange={setRoleMenuOpen}
          />
        </div>

        {/* Bottom-Right Agent Chat Pill (matching corner pill style) */}
        <div className="nc-corner-slot nc-corner-br">
          <button
            type="button"
            className="nc-corner-pill nc-glass nodrag"
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              openChatWithNode(id);
            }}
          >
            <MessageSquare size={11} /> Agent
          </button>
        </div>

        <Handle
          type="source"
          position={Position.Right}
          id="image-out"
          className="nc-plus-handle nc-plus-handle-image"
        />
      </div>
    </div>
  );
}
