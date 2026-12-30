import { useEffect, useRef, useState } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Check, Copy, Loader2, MessageSquare, Type } from 'lucide-react';
import { useGridSnappedHeight } from '../../lib/grid';
import { useCanvasStore } from '../../store/canvas-store';
import type { PromptNodeData, PromptRole } from '../../types';
import { ImeInput, ImeTextarea } from '../ImeInputs';
import { NodeCornerDropdown } from './NodeCornerDropdown';

const ROLE_OPTIONS: Array<{ value: PromptRole; label: string }> = [
  { value: 'main', label: '主提示词' },
  { value: 'style', label: '风格' },
  { value: 'composition', label: '构图' },
  { value: 'detail', label: '细节' },
  { value: 'negative', label: '负面约束' },
];

export function PromptNode({ id, data, selected }: NodeProps & { data: PromptNodeData }) {
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const openChatWithNode = useCanvasStore((s) => s.openChatWithNode);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const snappedHeight = useGridSnappedHeight(contentRef, 80);
  const [copied, setCopied] = useState(false);
  const [roleMenuOpen, setRoleMenuOpen] = useState(false);

  const activeRole = data.role || 'main';
  const isGenerating = Boolean(data.generating);
  const isLongText = (data.text || '').length > 260;

  // Auto-grow textarea for long reverse-engineered prompts (capped at 440px with scroll)
  useEffect(() => {
    const el = bodyTextareaRef.current;
    if (!selected || !el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(440, Math.max(48, el.scrollHeight))}px`;
  }, [selected, data.text]);

  // Focus textarea cleanly after ReactFlow measures dimensions (visibility: hidden -> visible)
  useEffect(() => {
    if (!selected) return;
    let raf2 = 0;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        const active = document.activeElement;
        if (active === titleInputRef.current || active === bodyTextareaRef.current) return;
        const el = bodyTextareaRef.current;
        if (el) {
          el.focus({ preventScroll: true });
          const end = el.value.length;
          try {
            el.setSelectionRange(end, end);
          } catch {
            // ignore
          }
        }
      });
    });
    return () => {
      cancelAnimationFrame(raf1);
      cancelAnimationFrame(raf2);
    };
  }, [selected]);

  const handleCopy = async () => {
    if (!data.text) return;
    try {
      await navigator.clipboard.writeText(data.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1400);
    } catch {
      // ignore clipboard errors inside restricted iframes
    }
  };

  return (
    <div className="nc-artboard-wrap">
      <div className="nc-node-float-label">
        <Type size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        <ImeInput
          ref={titleInputRef}
          className="nc-float-title-input nodrag nopan nokey"
          value={data.title || ''}
          placeholder="提示词"
          onMouseDown={(e) => e.stopPropagation()}
          onValueChange={(title) => updateNodeData(id, { title })}
        />
      </div>

      {/* Compact Text Artboard with Hover-Only Bottom Control Shelf */}
      <div
        className={`nc-board nc-board-text ${selected ? 'is-selected' : ''} ${
          roleMenuOpen ? 'has-open-menu' : ''
        }`}
        style={{ height: snappedHeight }}
      >
        <Handle
          type="target"
          position={Position.Left}
          id="prompt-in"
          className="nc-plus-handle nc-plus-handle-prompt"
        />

        <div ref={contentRef} className="nc-grid-content">
          <div className="nc-text-artboard">
            {isGenerating ? (
              <div className="nc-prompt-loading">
                <div className="nc-prompt-loading-head">
                  <Loader2 size={12} className="nc-spin" /> 正在反推图片提示词…
                </div>
                <span className="nc-prompt-skeleton-bar" style={{ width: '92%' }} />
                <span className="nc-prompt-skeleton-bar" style={{ width: '100%' }} />
                <span className="nc-prompt-skeleton-bar" style={{ width: '74%' }} />
              </div>
            ) : selected ? (
              <ImeTextarea
                ref={bodyTextareaRef}
                className="nc-text-artboard-input nodrag nowheel nopan nokey"
                value={data.text || ''}
                placeholder="输入画面主体、风格或镜头描述..."
                onMouseDown={(e) => e.stopPropagation()}
                onValueChange={(text) => updateNodeData(id, { text })}
              />
            ) : (
              <div
                className={`nc-text-artboard-preview ${data.text ? '' : 'is-placeholder'} ${
                  isLongText ? 'is-long nowheel' : ''
                }`}
              >
                {data.text || '点击输入提示词...'}
              </div>
            )}
          </div>

          {/* Hover-only expandable bottom bar: left role dropdown, right Copy & Agent */}
          <div className="nc-prompt-footer-wrap">
            <div className="nc-prompt-footer-inner">
              <div className="nc-prompt-footer-bar">
                <NodeCornerDropdown
                  value={activeRole}
                  options={ROLE_OPTIONS}
                  onChange={(role) => updateNodeData(id, { role })}
                  open={roleMenuOpen}
                  onOpenChange={setRoleMenuOpen}
                />

                <div className="nc-corner-group nc-glass nodrag">
                  <button
                    type="button"
                    className="nc-hover-action-pill"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleCopy();
                    }}
                  >
                    {copied ? <Check size={11} /> : <Copy size={11} />}
                    {copied ? '已复制' : '复制'}
                  </button>
                  <button
                    type="button"
                    className="nc-hover-action-pill"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      openChatWithNode(id);
                    }}
                  >
                    <MessageSquare size={11} /> Agent
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <Handle
          type="source"
          position={Position.Right}
          id="prompt-out"
          className="nc-plus-handle nc-plus-handle-prompt"
        />
      </div>
    </div>
  );
}
