import { useMemo } from 'react';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import { Play, Sparkles, Wand2 } from 'lucide-react';
import { useCanvasStore } from '../../store/canvas-store';
import type { SkillNodeData, SkillParamSchema } from '../../types';

const FALLBACK_PARAM_SCHEMAS: Record<string, SkillParamSchema[]> = {
  'gpt-demaze-local': [
    { key: 'strength', label: '去噪强度', type: 'range', default: 60, min: 20, max: 100, step: 5 },
    { key: 'force', label: '强制处理', type: 'toggle', default: true },
  ],
  'material-regen-denoise': [
    {
      key: 'subjectMode',
      label: '主体策略',
      type: 'select',
      default: 'auto',
      options: [
        { value: 'auto', label: '自动' },
        { value: 'portrait', label: '人物' },
        { value: 'product', label: '产品' },
        { value: 'both', label: '人+物' },
      ],
    },
    { key: 'preferCrossModel', label: '优先跨模型', type: 'toggle', default: true },
  ],
  'hd-upscale': [
    {
      key: 'clarity',
      label: '锐化档位',
      type: 'select',
      default: 'high',
      options: [
        { value: 'natural', label: '自然' },
        { value: 'high', label: '超清' },
        { value: 'ultra', label: '极锐' },
      ],
    },
    { key: 'lockColor', label: '锁定原色', type: 'toggle', default: true },
  ],
  'character-turnaround': [
    {
      key: 'bgStyle',
      label: '设定背景',
      type: 'select',
      default: 'neutral',
      options: [
        { value: 'white', label: '纯白' },
        { value: 'neutral', label: '浅灰' },
        { value: 'dark', label: '深灰' },
      ],
    },
    {
      key: 'poseStyle',
      label: '站立姿态',
      type: 'select',
      default: 'standing',
      options: [
        { value: 'standing', label: '自然站立' },
        { value: 'a-pose', label: 'A-Pose' },
      ],
    },
  ],
  'gpt-clean-redraw': [
    {
      key: 'detailLevel',
      label: '细节保留',
      type: 'select',
      default: '2',
      options: [
        { value: '1', label: '极简' },
        { value: '2', label: '均衡' },
        { value: '3', label: '质感' },
      ],
    },
    { key: 'preferCrossModel', label: '优先跨模型', type: 'toggle', default: true },
  ],
  'banana-color-fix': [
    { key: 'colorStrength', label: '校色力度', type: 'range', default: 100, min: 30, max: 100, step: 10 },
    { key: 'forceColor', label: '强力校色', type: 'toggle', default: false },
  ],
};

export function SkillNode({ id, data, selected }: NodeProps & { data: SkillNodeData }) {
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const jobs = useCanvasStore((s) => s.jobs);
  const skillsCatalog = useCanvasStore((s) => s.skillsCatalog);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const runNodes = useCanvasStore((s) => s.runNodes);

  const catalogItem = useMemo(
    () => skillsCatalog.find((s) => s.id === data.skillId) || null,
    [skillsCatalog, data.skillId]
  );

  const paramsSchema: SkillParamSchema[] =
    catalogItem?.paramsSchema || FALLBACK_PARAM_SCHEMAS[data.skillId] || [];

  const connectedTargetIds = useMemo(() => {
    const nodeMap = new Map(nodes.map((n) => [n.id, n]));
    const ids: string[] = [];
    for (const e of edges) {
      if (e.source === id && nodeMap.get(e.target)?.type === 'generate') {
        if (!ids.includes(e.target)) ids.push(e.target);
      }
    }
    return ids;
  }, [edges, nodes, id]);

  const anyTargetBusy = useMemo(() => {
    if (connectedTargetIds.length === 0) return false;
    const set = new Set(connectedTargetIds);
    return Object.values(jobs).some(
      (j) => set.has(j.nodeId) && (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_agent')
    );
  }, [jobs, connectedTargetIds]);

  const params = data.params || {};
  const setParam = (key: string, val: string | number | boolean) => {
    updateNodeData(id, {
      params: {
        ...params,
        [key]: val,
      },
    });
  };

  const modeLabel =
    data.mode === 'local-script'
      ? '内置像素'
      : data.mode === 'analyze-then-generate'
        ? '识图重绘'
        : data.skillId === 'hd-upscale'
          ? '超清修复'
          : data.skillId === 'character-turnaround'
            ? '角色设定'
            : '指令洗图';

  return (
    <div className="nc-artboard-wrap nc-skill-wrap">
      <div className="nc-node-float-label">
        <Wand2 size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        <span className="nc-skill-float-title">{data.skillName || data.title || 'Skill'}</span>
        <span className="nc-pill nc-skill-mode-pill">{modeLabel}</span>
      </div>

      <div className={`nc-board nc-board-skill ${selected ? 'is-selected' : ''}`}>
        {/* Strictly one-way output handle ONLY: Skill nodes can ONLY connect outward to image/generate nodes */}
        <Handle
          type="source"
          position={Position.Right}
          id="skill-out"
          className="nc-plus-handle nc-plus-handle-skill"
        />

        <div className="nc-skill-card-body">
          {data.description && <p className="nc-skill-desc">{data.description}</p>}

          {paramsSchema.length > 0 && (
            <div
              className="nc-skill-params nodrag nowheel nopan nokey"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {paramsSchema.map((schema) => {
                const rawVal = params[schema.key] !== undefined ? params[schema.key] : schema.default;

                if (schema.type === 'range') {
                  const numVal = Number(rawVal ?? schema.default ?? 60);
                  return (
                    <div key={schema.key} className="nc-skill-param-row is-range">
                      <div className="nc-skill-param-head">
                        <span>{schema.label}</span>
                        <span className="nc-skill-param-val">{numVal}</span>
                      </div>
                      <input
                        type="range"
                        className="nc-skill-slider"
                        min={schema.min ?? 0}
                        max={schema.max ?? 100}
                        step={schema.step ?? 5}
                        value={numVal}
                        onChange={(e) => setParam(schema.key, Number(e.target.value))}
                      />
                    </div>
                  );
                }

                if (schema.type === 'select' && schema.options) {
                  const strVal = String(rawVal ?? schema.default ?? '');
                  return (
                    <div key={schema.key} className="nc-skill-param-row">
                      <span className="nc-skill-param-label">{schema.label}</span>
                      <div className="nc-skill-seg">
                        {schema.options.map((opt) => {
                          const active = String(opt.value) === strVal;
                          return (
                            <button
                              key={String(opt.value)}
                              type="button"
                              className={`nc-skill-seg-btn ${active ? 'is-active' : ''}`}
                              onClick={() => setParam(schema.key, String(opt.value))}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                }

                if (schema.type === 'toggle') {
                  const boolVal = Boolean(rawVal);
                  return (
                    <div key={schema.key} className="nc-skill-param-row is-inline">
                      <span className="nc-skill-param-label">{schema.label}</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={boolVal}
                        className={`nc-skill-switch ${boolVal ? 'is-on' : ''}`}
                        onClick={() => setParam(schema.key, !boolVal)}
                      >
                        <span className="nc-skill-switch-thumb" />
                      </button>
                    </div>
                  );
                }
                return null;
              })}
            </div>
          )}

          <div className="nc-skill-footer">
            {connectedTargetIds.length > 0 ? (
              <>
                <span className="nc-skill-conn-status">
                  <Sparkles size={11} /> 已连 {connectedTargetIds.length} 张图
                </span>
                <button
                  type="button"
                  className="nc-btn nc-btn-cta nc-skill-run-btn nodrag"
                  disabled={anyTargetBusy}
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void runNodes(connectedTargetIds);
                  }}
                >
                  <Play size={10} fill="currentColor" /> {anyTargetBusy ? '处理中…' : '运行'}
                </button>
              </>
            ) : (
              <span className="nc-skill-conn-hint">拖出右侧 + 连接到图片节点</span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
