import { useState } from 'react';
import { Handle, Position } from '@xyflow/react';
import { Check, CircleAlert, Copy, Link2, Loader2, RotateCw } from 'lucide-react';
import { useCanvasStore } from '../../store/canvas-store';
import type { ImageAnalysis } from '../../types';
import { ImeTextarea } from '../ImeInputs';

/** Placeholder rows while analyzing (keys mirror server/analysis.mjs ANALYSIS_DIMENSIONS). */
const SKELETON_LABELS = ['人物动作', '画面风格', '线条笔触', '构图布局', '光影效果', '色彩基调'];

interface Props {
  nodeId: string;
  analysis: ImageAnalysis;
  selected: boolean;
  /** Source handle ids of this node that currently have outgoing edges. */
  linkedHandles: Set<string>;
}

/** Whether the panel renders anything (expanded, or collapsed but holding linked rows). */
export function isAnalysisPanelVisible(analysis: ImageAnalysis | undefined, linkedHandles: Set<string>): boolean {
  if (!analysis || analysis.status === 'idle') return false;
  if (analysis.expanded) return true;
  return Array.from(linkedHandles).some((h) => h.startsWith('prompt-out-'));
}

/**
 * Reference attributes joined under the image card. Expanded: every dimension; collapsed: only
 * dimensions that are wired (so their edges keep an anchor). Each row owns a `prompt-out-<key>`
 * source handle; clicking a row reveals its full prompt.
 */
export function ImageAnalysisPanel({ nodeId, analysis, selected, linkedHandles }: Props) {
  const updateAnalysisDimension = useCanvasStore((s) => s.updateAnalysisDimension);
  const referenceAnalysisDimension = useCanvasStore((s) => s.referenceAnalysisDimension);
  const analyzeImageNode = useCanvasStore((s) => s.analyzeImageNode);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  if (!isAnalysisPanelVisible(analysis, linkedHandles)) return null;

  const dims = analysis.dimensions || [];
  const expanded = Boolean(analysis.expanded);
  const isAnalyzing = analysis.status === 'analyzing';
  const rows = expanded ? dims : dims.filter((d) => linkedHandles.has(`prompt-out-${d.key}`));
  const showAllRow = dims.length > 0 && (expanded || linkedHandles.has('prompt-out-all'));
  const stop = (e: { stopPropagation: () => void }) => e.stopPropagation();

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1400);
    } catch {
      // clipboard may be blocked inside sandboxed iframes
    }
  };

  return (
    <div className={`nc-analysis-panel ${expanded ? 'is-expanded' : 'is-collapsed'}`}>
      {expanded && (
        <div className="nc-analysis-bar">
          <span className="nc-analysis-status">
            {isAnalyzing ? (
              <>
                <Loader2 size={11} className="nc-spin" /> 正在提取画面参考…
              </>
            ) : analysis.status === 'error' ? (
              <>
                <CircleAlert size={11} style={{ color: 'var(--nc-danger)' }} /> 分析失败
              </>
            ) : (
              `${dims.length} 项 · 拖出右侧 + 单独引用`
            )}
          </span>
          {!isAnalyzing && (
            <button
              type="button"
              className="nc-analysis-icon-btn nodrag"
              title="重新分析"
              onMouseDown={stop}
              onClick={(e) => {
                stop(e);
                void analyzeImageNode(nodeId);
              }}
            >
              <RotateCw size={11} />
            </button>
          )}
        </div>
      )}

      {expanded && analysis.legacy && !isAnalyzing && (
        <div className="nc-analysis-note">旧版分析结果可能夹带原图主体，建议点右上角 ↻ 重新分析</div>
      )}
      {expanded && analysis.status === 'error' && analysis.error && (
        <div className="nc-analysis-error">{analysis.error}</div>
      )}

      {expanded && isAnalyzing && dims.length === 0
        ? SKELETON_LABELS.map((label) => (
            <div key={label} className="nc-analysis-row is-skeleton">
              <span className="nc-analysis-label">{label}</span>
              <span className="nc-analysis-skeleton-bar" />
            </div>
          ))
        : rows.map((d) => {
            const handleId = `prompt-out-${d.key}`;
            const isOpen = openKey === d.key;
            return (
              <div
                key={d.key}
                className={`nc-analysis-row ${isOpen ? 'is-open' : ''} ${linkedHandles.has(handleId) ? 'is-linked' : ''} ${
                  isAnalyzing ? 'is-stale' : ''
                }`}
              >
                <div
                  className="nc-analysis-row-line nodrag"
                  role="button"
                  tabIndex={0}
                  onMouseDown={stop}
                  onClick={(e) => {
                    stop(e);
                    setOpenKey(isOpen ? null : d.key);
                  }}
                >
                  <span className="nc-analysis-label">{d.label}</span>
                  {!isOpen && <span className="nc-analysis-preview">{d.prompt}</span>}
                  {isOpen && (
                    <span className="nc-analysis-row-actions">
                      <button
                        type="button"
                        className="nc-analysis-icon-btn"
                        title="复制"
                        onMouseDown={stop}
                        onClick={(e) => {
                          stop(e);
                          void copyText(d.key, d.prompt);
                        }}
                      >
                        {copiedKey === d.key ? <Check size={11} /> : <Copy size={11} />}
                      </button>
                      <button
                        type="button"
                        className="nc-analysis-icon-btn is-labeled"
                        title="新建一个只引用这一项的生成节点"
                        onMouseDown={stop}
                        onClick={(e) => {
                          stop(e);
                          referenceAnalysisDimension(nodeId, d.key);
                        }}
                      >
                        <Link2 size={11} /> 引用
                      </button>
                    </span>
                  )}
                </div>
                {isOpen &&
                  (selected ? (
                    <ImeTextarea
                      className="nc-analysis-input nodrag nowheel nopan nokey"
                      value={d.prompt}
                      rows={3}
                      onMouseDown={stop}
                      onValueChange={(prompt) => updateAnalysisDimension(nodeId, d.key, prompt)}
                    />
                  ) : (
                    <div className="nc-analysis-text">{d.prompt}</div>
                  ))}
                <Handle
                  type="source"
                  position={Position.Right}
                  id={handleId}
                  className="nc-plus-handle nc-plus-handle-prompt nc-analysis-handle"
                  title={`拖出连线：只引用「${d.label}」`}
                />
              </div>
            );
          })}

      {showAllRow && (
        <div className={`nc-analysis-row is-all ${linkedHandles.has('prompt-out-all') ? 'is-linked' : ''}`}>
          <div className="nc-analysis-row-line">
            <span className="nc-analysis-label is-muted">全部参考</span>
            <span className="nc-analysis-preview">一次连出以上全部维度</span>
          </div>
          <Handle
            type="source"
            position={Position.Right}
            id="prompt-out-all"
            className="nc-plus-handle nc-plus-handle-prompt nc-analysis-handle"
            title="拖出连线：引用全部维度"
          />
        </div>
      )}
    </div>
  );
}
