import { useRef, type ChangeEvent, type DragEvent } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Image as ImageIcon, Upload, X } from 'lucide-react';
import type { ResolvedRefImageItem } from '../../lib/dag';
import { useCanvasStore } from '../../store/canvas-store';
import type { GenerateInputSlot } from '../../types';

interface Props {
  nodeId: string;
  slot: GenerateInputSlot;
  connectedItem: ResolvedRefImageItem | null;
  hasBelowPanel?: boolean;
}

/**
 * Joined replacement-image input slot docked seamlessly beneath GenerateNode.
 * Visually mirrors the compact collapsed row of ImageAnalysisPanel, with a left target handle
 * (`slot-in-replace`) whose visibility stays in lockstep with the main card's `+` handles.
 */
export function InputSlotPanel({ nodeId, slot, connectedItem, hasBelowPanel = false }: Props) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const removeEdges = useCanvasStore((s) => s.removeEdges);

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  const handleUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await uploadImageFile(file, {
        connectToNodeId: nodeId,
        targetHandle: slot.handleId,
      });
    }
    e.target.value = '';
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    await uploadImageFile(file, {
      connectToNodeId: nodeId,
      targetHandle: slot.handleId,
    });
  };

  const tagIndex = connectedItem?.index ?? 2;

  return (
    <div
      className={`mc-input-slot-panel ${hasBelowPanel ? 'has-below-panel' : ''}`}
      data-slot-handle={slot.handleId}
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <input
        ref={fileRef}
        data-role="slot-upload"
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={(e) => void handleUpload(e)}
      />

      <div className={`mc-input-slot-row ${connectedItem ? 'is-linked' : ''}`}>
        <Handle
          type="target"
          position={Position.Left}
          id={slot.handleId}
          className="nc-plus-handle nc-plus-handle-image mc-slot-handle"
          title={`连入「${slot.label}」作为 @图${tagIndex}`}
        />

        <span className="mc-slot-badge">@图{tagIndex}</span>
        <span className="mc-slot-label">{slot.label}</span>

        {connectedItem ? (
          <div className="mc-slot-linked">
            {connectedItem.url ? (
              <img
                src={connectedItem.url}
                alt={connectedItem.title}
                className="mc-slot-thumb"
                draggable={false}
              />
            ) : (
              <span className="mc-slot-thumb-placeholder">
                <ImageIcon size={11} />
              </span>
            )}
            <span className="mc-slot-linked-title" title={connectedItem.title}>
              {connectedItem.title}
            </span>
          </div>
        ) : (
          <span className="mc-slot-hint">{slot.hint}</span>
        )}

        <div className="mc-slot-actions nodrag">
          {connectedItem?.edgeId && (
            <button
              type="button"
              className="nc-analysis-icon-btn"
              title="断开替换图"
              aria-label="断开替换图"
              onMouseDown={stop}
              onClick={(e) => {
                stop(e);
                removeEdges([connectedItem.edgeId!]);
              }}
            >
              <X size={11} />
            </button>
          )}
          <button
            type="button"
            className="nc-analysis-icon-btn is-labeled"
            data-action="slot-upload"
            title={`上传「${slot.label}」并自动连入`}
            onMouseDown={stop}
            onClick={(e) => {
              stop(e);
              fileRef.current?.click();
            }}
          >
            <Upload size={11} /> {connectedItem ? '更换' : '上传'}
          </button>
        </div>
      </div>
    </div>
  );
}
