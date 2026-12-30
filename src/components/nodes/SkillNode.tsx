import { useMemo } from 'react';
import { Handle, Position, useReactFlow, type NodeProps } from '@xyflow/react';
import {
  AlertCircle,
  Check,
  Download,
  Image as ImageIcon,
  Loader2,
  LocateFixed,
  Play,
  RefreshCw,
  RotateCcw,
  ScanText,
  Scissors,
  Smile,
  Sparkles,
  Square,
  Wand2,
} from 'lucide-react';
import { formatExpressionParamsSummary } from '../../lib/image-presets';
import { describeJobError } from '../../lib/job-error';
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
  'expression-adjust': [
    { key: 'joy', label: '喜 · 欢喜', type: 'range', default: 40, min: 0, max: 100, step: 5 },
    { key: 'anger', label: '怒 · 愤怒', type: 'range', default: 0, min: 0, max: 100, step: 5 },
    { key: 'sorrow', label: '哀 · 哀伤', type: 'range', default: 0, min: 0, max: 100, step: 5 },
    { key: 'delight', label: '乐 · 开怀', type: 'range', default: 0, min: 0, max: 100, step: 5 },
  ],
  'hd-upscale': [
    {
      key: 'targetRes',
      label: '目标分辨率',
      type: 'select',
      default: '2K',
      options: [
        { value: '2K', label: '2K (2048px)' },
        { value: '4K', label: '4K (4096px)' },
      ],
    },
    {
      key: 'model',
      label: '超分模型',
      type: 'select',
      default: 'realesrgan-x4plus',
      options: [
        { value: 'realesrgan-x4plus', label: '通用写实' },
        { value: 'realesrgan-x4plus-anime', label: '插画动漫' },
        { value: 'realesr-animevideov3', label: '极速轻量' },
      ],
    },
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
  'remove-background': [
    {
      key: 'bgStyle',
      label: '目标底色',
      type: 'select',
      default: 'white',
      options: [
        { value: 'white', label: '纯白' },
        { value: 'light-gray', label: '浅灰' },
        { value: 'dark', label: '深灰' },
      ],
    },
    {
      key: 'keepShadow',
      label: '阴影处理',
      type: 'select',
      default: 'none',
      options: [
        { value: 'none', label: '完全去背' },
        { value: 'soft', label: '柔和接地影' },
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
  'reverse-prompt': [
    {
      key: 'language',
      label: '输出语言',
      type: 'select',
      default: 'zh',
      options: [
        { value: 'zh', label: '中文' },
        { value: 'en', label: 'English' },
      ],
    },
    {
      key: 'detailDepth',
      label: '详细程度',
      type: 'select',
      default: 'exhaustive',
      options: [
        { value: 'exhaustive', label: '穷尽全细节' },
        { value: 'structured', label: '分段精炼' },
      ],
    },
  ],
};

export function SkillNode({ id, data, selected }: NodeProps & { data: SkillNodeData }) {
  const { fitView } = useReactFlow();
  const edges = useCanvasStore((s) => s.edges);
  const nodes = useCanvasStore((s) => s.nodes);
  const jobs = useCanvasStore((s) => s.jobs);
  const skillsCatalog = useCanvasStore((s) => s.skillsCatalog);
  const localRuntimes = useCanvasStore((s) => s.localRuntimes);
  const prepareLocalRuntime = useCanvasStore((s) => s.prepareLocalRuntime);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const onNodesChange = useCanvasStore((s) => s.onNodesChange);
  const runNodes = useCanvasStore((s) => s.runNodes);
  const runReversePromptSkill = useCanvasStore((s) => s.runReversePromptSkill);
  const cancelReversePromptSkill = useCanvasStore((s) => s.cancelReversePromptSkill);

  const hdRuntime = useMemo(
    () =>
      data.skillId === 'hd-upscale'
        ? localRuntimes.find((r) => r.id === 'realesrgan') || null
        : null,
    [data.skillId, localRuntimes]
  );
  const isHdDownloading =
    hdRuntime?.status === 'downloading' ||
    hdRuntime?.status === 'verifying' ||
    hdRuntime?.status === 'extracting';
  const isHdError = hdRuntime?.status === 'error';
  const isHdNotReady = Boolean(data.skillId === 'hd-upscale' && hdRuntime && hdRuntime.status !== 'ready');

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
      (j) =>
        set.has(j.nodeId) &&
        (j.status === 'queued' || j.status === 'running' || j.status === 'awaiting_agent')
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

  const isExpressionSkill = data.skillId === 'expression-adjust';
  const supportsPersonSlot = Boolean(
    data.supportsPersonSlot || catalogItem?.supportsPersonSlot || isExpressionSkill
  );
  const exprSummary = useMemo(
    () => (isExpressionSkill ? formatExpressionParamsSummary(params) : null),
    [isExpressionSkill, params]
  );
  const hasAnyExprWeight =
    isExpressionSkill &&
    (['joy', 'anger', 'sorrow', 'delight'] as const).some((k) => Number(params[k] || 0) > 0);

  const effectiveMode = catalogItem?.mode || data.mode;
  const isImageToPrompt =
    effectiveMode === 'image-to-prompt' || data.skillId === 'reverse-prompt';
  const rpState = data.reversePrompt || null;
  const rpStatus = rpState?.status || 'idle';
  const rpFailure = rpStatus === 'error' ? describeJobError(rpState?.error) : null;

  const reverseSourceInfo = useMemo(() => {
    if (!isImageToPrompt) return null;
    const incoming = edges.filter((e) => {
      if (e.target !== id) return false;
      const src = nodes.find((n) => n.id === e.source);
      return (
        src &&
        (src.type === 'generate' || src.type === 'image') &&
        !String(e.sourceHandle || '').startsWith('prompt')
      );
    });
    const lastEdge = incoming[incoming.length - 1];
    const sourceNode =
      (lastEdge ? nodes.find((n) => n.id === lastEdge.source) : undefined) ||
      (rpState?.sourceNodeId ? nodes.find((n) => n.id === rpState.sourceNodeId) : undefined);
    if (!sourceNode || (sourceNode.type !== 'generate' && sourceNode.type !== 'image')) {
      return null;
    }
    let url: string | null = null;
    let hasImage = false;
    if (sourceNode.type === 'image') {
      url = sourceNode.data.url || null;
      hasImage = Boolean(sourceNode.data.assetId);
    } else {
      const versions = sourceNode.data.versions || [];
      const active =
        versions.find((v) => v.id === sourceNode.data.activeVersionId) ||
        versions[versions.length - 1];
      url = active?.url || null;
      hasImage = Boolean(active?.file || active?.assetId);
    }
    return {
      nodeId: sourceNode.id,
      title: sourceNode.data.title || '图片',
      url,
      hasImage,
      connected: Boolean(lastEdge && lastEdge.source === sourceNode.id),
    };
  }, [isImageToPrompt, edges, nodes, id, rpState?.sourceNodeId]);

  const outputPromptExists = useMemo(
    () =>
      Boolean(
        isImageToPrompt &&
          rpState?.outputNodeId &&
          nodes.some((n) => n.id === rpState.outputNodeId && n.type === 'prompt')
      ),
    [isImageToPrompt, rpState?.outputNodeId, nodes]
  );

  const focusOutputPrompt = () => {
    const outId = rpState?.outputNodeId;
    if (!outId) return;
    onNodesChange(
      nodes.map((n) => ({
        id: n.id,
        type: 'select' as const,
        selected: n.id === outId,
      }))
    );
    setTimeout(() => {
      void fitView({
        nodes: [{ id: outId }],
        padding: 0.4,
        duration: 240,
        maxZoom: 1.1,
      });
    }, 20);
  };

  const modeLabel =
    isImageToPrompt
      ? '识图反推'
      : data.skillId === 'hd-upscale'
        ? '本地超分'
        : effectiveMode === 'local-script'
          ? '内置像素'
          : effectiveMode === 'analyze-then-generate'
            ? '识图重绘'
            : isExpressionSkill
              ? '四轴表情'
              : data.skillId === 'character-turnaround'
                ? '角色设定'
                : data.skillId === 'remove-background'
                  ? '抠图去背'
                  : '指令洗图';

  return (
    <div className="nc-artboard-wrap nc-skill-wrap">
      <div className="nc-node-float-label">
        {isImageToPrompt ? (
          <ScanText size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        ) : isExpressionSkill ? (
          <Smile size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        ) : data.skillId === 'remove-background' ? (
          <Scissors size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        ) : (
          <Wand2 size={12} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
        )}
        <span className="nc-skill-float-title">{data.skillName || data.title || 'Skill'}</span>
        <span className="nc-pill nc-skill-mode-pill">{modeLabel}</span>
      </div>

      <div className={`nc-board nc-board-skill ${selected ? 'is-selected' : ''}`}>
        {/* `image-to-prompt` skills accept an image wired into the left `image-in` port */}
        {isImageToPrompt && (
          <Handle
            type="target"
            position={Position.Left}
            id="image-in"
            className="nc-plus-handle nc-plus-handle-image"
            title="连入图片自动反推提示词"
          />
        )}

        {/* Output handle: connects outward to image nodes (or to a prompt node for `image-to-prompt`) */}
        <Handle
          type="source"
          position={Position.Right}
          id="skill-out"
          className={`nc-plus-handle ${isImageToPrompt ? 'nc-plus-handle-prompt' : 'nc-plus-handle-skill'}`}
        />

        <div className="nc-skill-card-body">
          {(catalogItem?.description || data.description) && (
            <p className="nc-skill-desc">{catalogItem?.description || data.description}</p>
          )}

          {isImageToPrompt && reverseSourceInfo && (
            <div className="nc-skill-source-row">
              <div className="nc-skill-source-thumb">
                {reverseSourceInfo.url ? (
                  <img src={reverseSourceInfo.url} alt={reverseSourceInfo.title} draggable={false} />
                ) : (
                  <ImageIcon size={13} />
                )}
              </div>
              <div className="nc-skill-source-meta">
                <span className="nc-skill-source-title">{reverseSourceInfo.title}</span>
                <span className="nc-skill-source-sub">
                  {reverseSourceInfo.connected ? '已连入源图' : '连线已断开，可重连'}
                </span>
              </div>
            </div>
          )}

          {isExpressionSkill && exprSummary && (
            <div
              className="nc-row nodrag"
              style={{
                justifyContent: 'space-between',
                gap: 6,
                padding: '4px 8px',
                borderRadius: 7,
                border: '1px solid var(--nc-pill-border)',
                background: 'var(--nc-pill-bg)',
                fontSize: 11,
                fontVariantNumeric: 'tabular-nums',
              }}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <span style={{ color: 'var(--nc-text)', fontWeight: 500 }}>
                {exprSummary.shortBadge}
              </span>
              {hasAnyExprWeight && (
                <button
                  type="button"
                  className="nc-analysis-icon-btn is-labeled"
                  title="四轴权重全部归零"
                  onClick={() =>
                    updateNodeData(id, {
                      params: { ...params, joy: 0, anger: 0, sorrow: 0, delight: 0 },
                    })
                  }
                >
                  <RotateCcw size={10} /> 归零
                </button>
              )}
            </div>
          )}

          {paramsSchema.length > 0 && (
            <div
              className="nc-skill-params nodrag nowheel nopan nokey"
              onMouseDown={(e) => e.stopPropagation()}
            >
              {paramsSchema.map((schema) => {
                const rawVal = params[schema.key] !== undefined ? params[schema.key] : schema.default;

                if (schema.type === 'range') {
                  const numVal = Number(rawVal ?? schema.default ?? 0);
                  return (
                    <div key={schema.key} className="nc-skill-param-row is-range">
                      <div className="nc-skill-param-head">
                        <span>{schema.label}</span>
                        <span
                          className="nc-skill-param-val"
                          style={{ fontVariantNumeric: 'tabular-nums' }}
                        >
                          {numVal}
                        </span>
                      </div>
                      <input
                        type="range"
                        className="nc-skill-slider"
                        aria-label={schema.label}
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
                  const candidateVal = String(rawVal ?? schema.default ?? '');
                  const strVal = schema.options.some((opt) => String(opt.value) === candidateVal)
                    ? candidateVal
                    : String(schema.default ?? schema.options[0]?.value ?? '');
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

          {isHdNotReady && hdRuntime && (
            <div
              className={`nc-skill-runtime-notice nodrag ${isHdError ? 'is-error' : ''}`}
              data-testid="skill-runtime-guard"
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="nc-skill-runtime-head">
                <span>
                  {isHdDownloading
                    ? hdRuntime.status === 'verifying'
                      ? '正在校验模型…'
                      : hdRuntime.status === 'extracting'
                        ? '正在解压引擎…'
                        : '超分引擎下载中，完成后可用'
                    : isHdError
                      ? '本地超分引擎下载失败'
                      : `首次使用需下载本地引擎（约 ${hdRuntime.sizeMB || 45} MB）`}
                </span>
                {isHdDownloading && <span>{Math.round(hdRuntime.progress || 0)}%</span>}
              </div>
              {isHdDownloading && (
                <div className="nc-runtime-bar-track" aria-hidden="true">
                  <div
                    className="nc-runtime-bar-fill"
                    style={{ width: `${Math.max(4, Math.round(hdRuntime.progress || 0))}%` }}
                  />
                </div>
              )}
            </div>
          )}

          {isImageToPrompt && rpStatus === 'error' && rpFailure && (
            <div
              className="nc-skill-error-box nodrag"
              title={rpFailure.raw}
              onMouseDown={(e) => e.stopPropagation()}
            >
              <div className="nc-skill-error-head">
                <AlertCircle size={12} />
                <span>{rpFailure.title}</span>
              </div>
              <p className="nc-skill-error-hint">{rpFailure.hint}</p>
            </div>
          )}

          <div className="nc-skill-footer">
            {isImageToPrompt ? (
              rpStatus === 'running' ? (
                <>
                  <span className="nc-skill-conn-status">
                    <Loader2 size={11} className="nc-spin" /> 正在反推…
                  </span>
                  <button
                    type="button"
                    className="nc-btn nc-btn-ghost nc-skill-run-btn nodrag"
                    data-action="cancel-reverse-prompt"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void cancelReversePromptSkill(id);
                    }}
                  >
                    <Square size={10} /> 取消
                  </button>
                </>
              ) : rpStatus === 'error' ? (
                <>
                  <span className="nc-skill-conn-hint">反推失败</span>
                  <button
                    type="button"
                    className="nc-btn nc-btn-cta nc-skill-run-btn nodrag"
                    data-action="retry-reverse-prompt"
                    disabled={!reverseSourceInfo?.hasImage}
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void runReversePromptSkill(id, {
                        sourceNodeId: reverseSourceInfo?.nodeId,
                        createNewOutput: !outputPromptExists,
                      });
                    }}
                  >
                    <RefreshCw size={10} /> 重试
                  </button>
                </>
              ) : rpStatus === 'done' ? (
                <>
                  <span className="nc-skill-conn-status">
                    <Check size={11} /> 已输出文本
                  </span>
                  <div className="nc-skill-footer-actions nodrag">
                    {outputPromptExists && (
                      <button
                        type="button"
                        className="nc-btn nc-btn-ghost nc-skill-run-btn"
                        data-action="focus-reverse-prompt"
                        onMouseDown={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          focusOutputPrompt();
                        }}
                      >
                        <LocateFixed size={10} /> 定位
                      </button>
                    )}
                    <button
                      type="button"
                      className="nc-btn nc-btn-cta nc-skill-run-btn"
                      data-action="rerun-reverse-prompt"
                      disabled={!reverseSourceInfo?.hasImage}
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void runReversePromptSkill(id, {
                          sourceNodeId: reverseSourceInfo?.nodeId,
                          createNewOutput: !outputPromptExists,
                        });
                      }}
                    >
                      <RefreshCw size={10} /> 重推
                    </button>
                  </div>
                </>
              ) : reverseSourceInfo ? (
                reverseSourceInfo.hasImage ? (
                  <>
                    <span className="nc-skill-conn-status">源图已连入</span>
                    <button
                      type="button"
                      className="nc-btn nc-btn-cta nc-skill-run-btn nodrag"
                      data-action="run-reverse-prompt"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        void runReversePromptSkill(id, {
                          sourceNodeId: reverseSourceInfo.nodeId,
                          createNewOutput: true,
                        });
                      }}
                    >
                      <Play size={10} fill="currentColor" /> 反推
                    </button>
                  </>
                ) : (
                  <span className="nc-skill-conn-hint">源节点暂无图片</span>
                )
              ) : (
                <span className="nc-skill-conn-hint">将图片连入左侧 +，自动新建文本节点</span>
              )
            ) : connectedTargetIds.length > 0 ? (
              <>
                <span className="nc-skill-conn-status">
                  <Sparkles size={11} /> 已连 {connectedTargetIds.length} 个目标
                </span>
                {isHdDownloading && hdRuntime ? (
                  <button
                    type="button"
                    className="nc-btn nc-btn-ghost nc-skill-run-btn nodrag"
                    disabled
                    data-action="skill-run-blocked"
                    title="请等待右上角本地超分引擎下载完成后再运行"
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <Loader2 size={10} className="nc-spin" /> 下载中 {Math.round(hdRuntime.progress || 0)}%
                  </button>
                ) : isHdError ? (
                  <button
                    type="button"
                    className="nc-btn nc-btn-cta nc-skill-run-btn nodrag"
                    data-action="skill-retry-runtime"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void prepareLocalRuntime('realesrgan');
                    }}
                  >
                    <RefreshCw size={10} /> 重试下载
                  </button>
                ) : isHdNotReady ? (
                  <button
                    type="button"
                    className="nc-btn nc-btn-cta nc-skill-run-btn nodrag"
                    data-action="skill-prepare-runtime"
                    onMouseDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation();
                      void prepareLocalRuntime('realesrgan');
                    }}
                  >
                    <Download size={10} /> 下载引擎
                  </button>
                ) : (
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
                )}
              </>
            ) : isHdError ? (
              <>
                <span className="nc-skill-conn-hint">下载中断，请重试</span>
                <button
                  type="button"
                  className="nc-btn nc-btn-cta nc-skill-run-btn nodrag"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation();
                    void prepareLocalRuntime('realesrgan');
                  }}
                >
                  <RefreshCw size={10} /> 重试
                </button>
              </>
            ) : (
              <span className="nc-skill-conn-hint">
                {supportsPersonSlot
                  ? '拖出右侧 + 连至图片节点或人物插槽'
                  : '拖出右侧 + 连接到图片节点'}
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
