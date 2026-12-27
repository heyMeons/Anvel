import { useRef, type ChangeEvent, type DragEvent } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Image as ImageIcon, Smile, Upload, Wand2, X } from 'lucide-react';
import type { ResolvedRefImageItem } from '../../lib/dag';
import { useCanvasStore } from '../../store/canvas-store';
import type { GenerateInputSlot } from '../../types';

export interface ConnectedSlotSkillItem {
  edgeId: string;
  nodeId: string;
  skillId: string;
  skillName: string;
  badgeText: string;
}

interface Props {
  nodeId: string;
  slots: GenerateInputSlot[];
  connectedByHandle: Map<string, ResolvedRefImageItem>;
  connectedSkillByHandle?: Map<string, ConnectedSlotSkillItem>;
  hasBelowPanel?: boolean;
  hoveredSlotHandle?: string | null;
  onHoverSlot?: (handleId: string | null) => void;
}

/**
 * Joined replacement-image input slot(s) docked seamlessly beneath GenerateNode.
 * Supports both single replacement slot (outfit / hair / pose / filter) and
 * multi-person per-subject replacement slots (accepting replacement images or person-slot Skills).
 */
export function InputSlotPanel({
  nodeId,
  slots,
  connectedByHandle,
  connectedSkillByHandle,
  hasBelowPanel = false,
  hoveredSlotHandle = null,
  onHoverSlot,
}: Props) {
  const fileRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const removeEdges = useCanvasStore((s) => s.removeEdges);

  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  const handleUpload = async (handleId: string, e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      await uploadImageFile(file, {
        connectToNodeId: nodeId,
        targetHandle: handleId,
      });
    }
    e.target.value = '';
  };

  const handleDrop = async (handleId: string, e: DragEvent<HTMLDivElement>) => {
    const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith('image/'));
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    await uploadImageFile(file, {
      connectToNodeId: nodeId,
      targetHandle: handleId,
    });
  };

  if (slots.length === 0) return null;

  return (
    <div
      className={`mc-input-slot-panel ${hasBelowPanel ? 'has-below-panel' : ''} ${
        slots.length > 1 ? 'is-multi-slot' : ''
      }`}
    >
      {slots.map((slot, idx) => {
        const connectedItem = connectedByHandle.get(slot.handleId) || null;
        const connectedSkill = connectedSkillByHandle?.get(slot.handleId) || null;
        const isLinked = Boolean(connectedItem || connectedSkill);
        const isPersonSlot = typeof slot.subjectIndex === 'number';
        const isHovered = hoveredSlotHandle === slot.handleId;
        const tagIndex = connectedItem?.index ?? idx + 2;
        const disconnectEdgeId = connectedItem?.edgeId || connectedSkill?.edgeId || null;

        return (
          <div
            key={slot.handleId}
            className={`mc-input-slot-row ${isLinked ? 'is-linked' : ''} ${
              isHovered ? 'is-hovered' : ''
            }`}
            data-slot-handle={slot.handleId}
            data-slot-linked={isLinked ? 'true' : 'false'}
            onMouseEnter={() => onHoverSlot?.(slot.handleId)}
            onMouseLeave={() => onHoverSlot?.(null)}
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDrop={(e) => void handleDrop(slot.handleId, e)}
          >
            <input
              ref={(el) => {
                fileRefs.current[slot.handleId] = el;
              }}
              data-role={`slot-upload-${slot.handleId}`}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              style={{ display: 'none' }}
              onChange={(e) => void handleUpload(slot.handleId, e)}
            />

            <Handle
              type="target"
              position={Position.Left}
              id={slot.handleId}
              className="nc-plus-handle nc-plus-handle-image mc-slot-handle"
              title={
                isPersonSlot
                  ? `连入替换图或表情 Skill 作用到「人物 ${slot.subjectIndex} · ${slot.label}」`
                  : `连入「${slot.label}」作为 @图${tagIndex}`
              }
            />

            {isPersonSlot ? (
              <span
                className={`mc-slot-badge mc-slot-person-badge ${isLinked ? 'is-linked' : ''}`}
              >
                {connectedItem
                  ? `${slot.subjectIndex} → @图${connectedItem.index}`
                  : connectedSkill
                    ? `${slot.subjectIndex} · ${connectedSkill.skillName}`
                    : `人物 ${slot.subjectIndex}`}
              </span>
            ) : (
              <span className="mc-slot-badge">@图{tagIndex}</span>
            )}

            <span className="mc-slot-label" title={slot.region ? `${slot.label}（${slot.region}）` : slot.label}>
              {slot.label}
            </span>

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
            ) : connectedSkill ? (
              <div className="mc-slot-linked">
                <span className="mc-slot-thumb-placeholder">
                  {connectedSkill.skillId === 'expression-adjust' ? (
                    <Smile size={11} />
                  ) : (
                    <Wand2 size={11} />
                  )}
                </span>
                <span className="mc-slot-linked-title" title={connectedSkill.badgeText}>
                  {connectedSkill.badgeText}
                </span>
              </div>
            ) : (
              <span className="mc-slot-hint">{slot.hint}</span>
            )}

            <div className="mc-slot-actions nodrag">
              {disconnectEdgeId && (
                <button
                  type="button"
                  className="nc-analysis-icon-btn"
                  title={connectedSkill ? '断开 Skill' : '断开替换图'}
                  aria-label={connectedSkill ? '断开 Skill' : '断开替换图'}
                  onMouseDown={stop}
                  onClick={(e) => {
                    stop(e);
                    removeEdges([disconnectEdgeId]);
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
                  fileRefs.current[slot.handleId]?.click();
                }}
              >
                <Upload size={11} /> {connectedItem ? '更换' : '上传'}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
