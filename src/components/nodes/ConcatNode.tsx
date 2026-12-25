import { useMemo, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { GripVertical, Merge } from 'lucide-react';
import { resolveConcatSlots, resolvePromptPreview } from '../../lib/dag';
import { useGridSnappedHeight } from '../../lib/grid';
import { useCanvasStore } from '../../store/canvas-store';
import type { ConcatNodeData } from '../../types';
import { ImeInput } from '../ImeInputs';

const ROLE_BADGE_MAP: Record<string, string> = {
  style: '风格',
  composition: '构图',
  detail: '细节',
  negative: '负向',
  concat: '合并',
};

export function ConcatNode({ id, data, selected }: NodeProps & { data: ConcatNodeData }) {
  const listRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const snappedHeight = useGridSnappedHeight(contentRef, 60);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [draftOrder, setDraftOrder] = useState<string[] | null>(null);

  const nodes = useCanvasStore((s) => s.nodes);
  const edges = useCanvasStore((s) => s.edges);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const pushHistory = useCanvasStore((s) => s.pushHistory);

  const slots = useMemo(() => resolveConcatSlots(nodes, edges, id), [nodes, edges, id]);
  const preview = useMemo(() => resolvePromptPreview(nodes, edges, id), [nodes, edges, id]);
  const activeSep = data.separator || ', ';

  const displaySlots = useMemo(() => {
    if (!draftOrder) return slots;
    const slotMap = new Map(slots.map((s) => [s.nodeId, s]));
    const ordered = draftOrder
      .map((slotId) => slotMap.get(slotId))
      .filter((s): s is NonNullable<typeof s> => Boolean(s));
    for (const s of slots) {
      if (!draftOrder.includes(s.nodeId)) ordered.push(s);
    }
    return ordered;
  }, [slots, draftOrder]);

  const handleSlotPointerDown = (slotId: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || slots.length < 2) return;
    e.stopPropagation();
    e.preventDefault();

    const initialOrder = slots.map((s) => s.nodeId);
    let currentOrder = [...initialOrder];
    setDraggingId(slotId);
    setDraftOrder(currentOrder);

    const onMove = (moveEv: PointerEvent) => {
      const container = listRef.current;
      if (!container) return;
      const otherEls = Array.from(container.querySelectorAll<HTMLElement>('[data-slot-id]')).filter(
        (el) => el.getAttribute('data-slot-id') !== slotId
      );
      let insertIndex = 0;
      for (const el of otherEls) {
        const rect = el.getBoundingClientRect();
        if (moveEv.clientY > rect.top + rect.height / 2) {
          insertIndex += 1;
        }
      }
      const nextOrder = currentOrder.filter((item) => item !== slotId);
      nextOrder.splice(insertIndex, 0, slotId);
      if (nextOrder.join(',') !== currentOrder.join(',')) {
        currentOrder = nextOrder;
        setDraftOrder(nextOrder);
      }
    };

    const finishDrag = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      setDraggingId(null);
      setDraftOrder(null);
      if (currentOrder.join(',') !== initialOrder.join(',')) {
        pushHistory();
        updateNodeData(id, { slotOrder: currentOrder });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
  };

  return (
    <div className="nc-artboard-wrap">
      <div className="nc-node-float-label">
        <Merge size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        <ImeInput
          className="nc-float-title-input nodrag nopan nokey"
          value={data.title || ''}
          placeholder="提示词合并"
          onMouseDown={(e) => e.stopPropagation()}
          onValueChange={(title) => updateNodeData(id, { title })}
        />
        {slots.length > 0 && (
          <span
            className="nc-pill"
            style={{ height: 19, padding: '0 6px', fontSize: 11, fontVariantNumeric: 'tabular-nums' }}
          >
            {slots.length} 插槽
          </span>
        )}
      </div>

      {/* Slot-Based Drag-to-Reorder Prompt Merger Card */}
      <div
        className={`nc-board nc-board-concat ${selected ? 'is-selected' : ''}`}
        style={{ height: snappedHeight }}
      >
        <Handle
          type="target"
          position={Position.Left}
          id="prompt-in"
          className="nc-plus-handle nc-plus-handle-prompt"
        />
        <Handle
          type="source"
          position={Position.Right}
          id="prompt-out"
          className="nc-plus-handle nc-plus-handle-prompt"
        />

        <div ref={contentRef} className="nc-grid-content">
          {displaySlots.length === 0 ? (
            <div className="nc-concat-empty">
              从左侧接入多条提示词，拖拽插槽顺序调整权重
            </div>
          ) : (
            <div className="nc-concat-body">
              <div ref={listRef} className="nc-concat-slots">
                {displaySlots.map((slot, idx) => {
                  const roleLabel = ROLE_BADGE_MAP[slot.role];
                  return (
                    <div
                      key={slot.nodeId}
                      data-slot-id={slot.nodeId}
                      onPointerDown={(e) => handleSlotPointerDown(slot.nodeId, e)}
                      className={`nc-concat-slot nodrag ${draggingId === slot.nodeId ? 'is-dragging' : ''} ${
                        idx === 0 ? 'is-primary' : ''
                      }`}
                    >
                      <GripVertical size={12} className="nc-concat-grip" />
                      <span className="nc-concat-rank" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        #{idx + 1}
                      </span>
                      {roleLabel && <span className="nc-concat-role">{roleLabel}</span>}
                      <span className="nc-concat-slot-text">
                        {slot.text || slot.title || '空提示词'}
                      </span>
                    </div>
                  );
                })}
              </div>

              {preview.mergedPrompt && (
                <div className="nc-concat-preview">{preview.mergedPrompt}</div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Contextual Liquid Glass Parameter Dock underneath when selected */}
      {selected && (
        <div
          className="nc-node-dock-wrap is-compact nodrag nowheel"
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="nc-prompt-dock nc-glass">
            <div className="nc-dock-pills">
              <button
                type="button"
                className={`nc-dock-pill ${activeSep === ', ' ? 'active' : ''}`}
                onClick={() => updateNodeData(id, { separator: ', ' })}
              >
                逗号 (, )
              </button>
              <button
                type="button"
                className={`nc-dock-pill ${activeSep === 'newline' ? 'active' : ''}`}
                onClick={() => updateNodeData(id, { separator: 'newline' })}
              >
                换行拼接
              </button>
            </div>

            <ImeInput
              className="nc-input nodrag nopan nokey"
              value={data.extraText || ''}
              placeholder="可选追加衔接词..."
              onMouseDown={(e) => e.stopPropagation()}
              onValueChange={(extraText) => updateNodeData(id, { extraText })}
            />
          </div>
        </div>
      )}
    </div>
  );
}
