import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  Copy,
  Crosshair,
  Download,
  Edit3,
  Layers,
  Loader2,
  Maximize2,
  Sparkles,
  Star,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { getVersionNumber } from '../lib/versions';
import { useCanvasStore } from '../store/canvas-store';
import type { GeneratedVersion } from '../types';

export interface GalleryInspectorItem {
  key: string;
  nodeId: string;
  title: string;
  url: string | null;
  file: string | null;
  assetId: string | null;
  versionId: string | null;
  versions: GeneratedVersion[];
  versionCount: number;
  versionNumber?: number;
  isGenerated: boolean;
  isBusy: boolean;
  isCover: boolean;
  isStarred: boolean;
  starredAt: string | null;
  starredVersionCount: number;
  modelLabel: string;
  providerLabel?: string;
  resolutionSpec?: string | null;
  aspectRatioSpec?: string | null;
  roleLabel?: string | null;
  filename?: string | null;
  promptSnapshot: string;
  summary?: string | null;
  skillName?: string | null;
  createdAt: string;
}

export interface ImageDimension {
  width: number;
  height: number;
}

interface AssetHeadMeta {
  sizeBytes: number | null;
  format: string | null;
}

const ROLE_LABELS: Record<string, string> = {
  reference: '参考图',
  subject: '主体图',
  style: '风格图',
  composition: '构图图',
  base: '底图',
};

const PROVIDER_LABELS: Record<string, string> = {
  'doubao-cli': '豆包 CLI',
  'antigravity-cli': 'Antigravity',
  'codex-cli': 'Codex',
  'claude-cli': 'Claude Code',
  'gemini-cli': 'Gemini CLI',
  upload: '本地上传',
  'local-script': '本地像素引擎',
  'local-upscaler': '本地 GPU 超分',
};

const assetMetaCache = new Map<string, AssetHeadMeta>();

function formatFileSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes >= 100 * 1024 ? 0 : 1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatMimeLabel(contentType: string | null | undefined, fileOrUrl?: string | null): string {
  const mime = String(contentType || '').toLowerCase();
  if (mime.includes('png')) return 'PNG';
  if (mime.includes('jpeg') || mime.includes('jpg')) return 'JPEG';
  if (mime.includes('webp')) return 'WEBP';
  if (mime.includes('gif')) return 'GIF';
  const ext = String(fileOrUrl || '').match(/\.(png|jpe?g|webp|gif)(?:$|[?#])/i)?.[1]?.toUpperCase();
  if (ext === 'JPG') return 'JPEG';
  return ext || '图片';
}

function formatAspectRatio(w: number, h: number): string {
  if (!w || !h) return '';
  const ratio = w / h;
  const presets: Array<[string, number]> = [
    ['1:1', 1],
    ['16:9', 16 / 9],
    ['9:16', 9 / 16],
    ['4:3', 4 / 3],
    ['3:4', 3 / 4],
    ['3:2', 3 / 2],
    ['2:3', 2 / 3],
    ['21:9', 21 / 9],
  ];
  for (const [label, target] of presets) {
    if (Math.abs(ratio - target) / target < 0.03) return label;
  }
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const g = gcd(Math.round(w), Math.round(h));
  const rw = Math.round(w / g);
  const rh = Math.round(h / g);
  if (rw <= 24 && rh <= 24) return `${rw}:${rh}`;
  return `${ratio.toFixed(2)}:1`;
}

function inferResolutionTier(w?: number, h?: number, spec?: string | null): string {
  const cleanSpec = spec && spec !== 'auto' ? spec : null;
  if (!w || !h) return cleanSpec || '—';
  const longEdge = Math.max(w, h);
  let tier = '';
  if (longEdge >= 3600) tier = '4K';
  else if (longEdge >= 1900) tier = '2K';
  else if (longEdge >= 900) tier = '1K';
  else tier = `${longEdge}px`;
  return cleanSpec && cleanSpec !== tier ? `${tier}（设定 ${cleanSpec}）` : tier;
}

function formatCreatedAt(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export interface GalleryInspectorProps {
  item: GalleryInspectorItem;
  dimensionsMap: Record<string, ImageDimension>;
  onRecordDimension: (url: string, width: number, height: number) => void;
  onOpenPreview: (item: GalleryInspectorItem, overrideVersionId?: string | null) => void;
  onDownload: (item: GalleryInspectorItem, overrideUrl?: string | null) => void;
  onClose: () => void;
}

export function GalleryInspector({
  item,
  dimensionsMap,
  onRecordDimension,
  onOpenPreview,
  onDownload,
  onClose,
}: GalleryInspectorProps) {
  const nodes = useCanvasStore((s) => s.nodes);
  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const updateNodeData = useCanvasStore((s) => s.updateNodeData);
  const toggleNodeStar = useCanvasStore((s) => s.toggleNodeStar);
  const deleteNodeVersion = useCanvasStore((s) => s.deleteNodeVersion);
  const focusCanvasNode = useCanvasStore((s) => s.focusCanvasNode);
  const setBoardCover = useCanvasStore((s) => s.setBoardCover);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const liveNode = useMemo(
    () => nodes.find((n) => n.id === item.nodeId) || null,
    [nodes, item.nodeId]
  );

  // Allow inspecting individual versions right inside the sidebar without leaving Gallery
  const [inspectedVerId, setInspectedVerId] = useState<string | null>(item.versionId);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState(item.title);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [headMeta, setHeadMeta] = useState<AssetHeadMeta | null>(null);

  const titleInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setInspectedVerId(item.versionId);
    setEditingTitle(false);
    setTitleDraft(item.title);
    setCopiedPrompt(false);
  }, [item.key, item.versionId, item.title]);

  const versions = useMemo<GeneratedVersion[]>(() => {
    if (liveNode?.type === 'generate' && Array.isArray(liveNode.data.versions)) {
      return liveNode.data.versions;
    }
    return item.versions || [];
  }, [liveNode, item.versions]);

  const activeVersionIndex = useMemo(() => {
    if (versions.length === 0) return -1;
    const targetId =
      inspectedVerId ||
      (liveNode?.type === 'generate' ? liveNode.data.activeVersionId : null) ||
      item.versionId;
    const idx = versions.findIndex((v) => v.id === targetId);
    return idx >= 0 ? idx : versions.length - 1;
  }, [versions, inspectedVerId, liveNode, item.versionId]);

  const activeVersion = activeVersionIndex >= 0 ? versions[activeVersionIndex] : null;
  const activeVersionNumber = activeVersion
    ? getVersionNumber(activeVersion, activeVersionIndex)
    : null;
  const canDeleteActiveVersion = Boolean(
    liveNode?.type === 'generate' && activeVersion && versions.length > 1
  );
  const isCanvasActiveVersion = Boolean(
    liveNode?.type === 'generate' &&
      activeVersion &&
      (liveNode.data.activeVersionId || versions[versions.length - 1]?.id) === activeVersion.id
  );

  const displayUrl =
    activeVersion?.url ||
    (liveNode?.type === 'image' ? liveNode.data.url : null) ||
    item.url;
  const displayFile =
    activeVersion?.file ||
    activeVersion?.assetId ||
    (liveNode?.type === 'image' ? liveNode.data.assetId : null) ||
    item.file;
  const displayStarred = Boolean(
    activeVersion
      ? activeVersion.starred
      : liveNode?.type === 'image'
        ? liveNode.data.starred
        : item.isStarred
  );
  const displayCover = Boolean(
    activeBoard?.coverFile && displayFile && activeBoard.coverFile === displayFile
  );
  const displayPrompt =
    (activeVersion?.promptSnapshot || '').trim() ||
    (liveNode?.type === 'generate' ? (liveNode.data.extraPrompt || '').trim() : '') ||
    item.promptSnapshot.trim();
  const displaySummary = (activeVersion?.summary || item.summary || '').trim();
  const displaySkillName = activeVersion?.skillMeta?.skillName || item.skillName || null;
  const displayCreatedAt = activeVersion?.createdAt || item.createdAt || '';
  const displayProvider = activeVersion?.provider
    ? PROVIDER_LABELS[activeVersion.provider] || activeVersion.provider
    : item.providerLabel || (item.isGenerated ? 'AI 引擎' : '本地上传');
  const displayModel =
    displaySkillName ||
    activeVersion?.model ||
    item.modelLabel ||
    (item.isGenerated ? 'AI 生成' : '本地原图');
  const displayNodeRole =
    liveNode?.type === 'image'
      ? ROLE_LABELS[liveNode.data.role || 'reference'] || '参考图'
      : liveNode?.type === 'generate' && liveNode.data.role
        ? ROLE_LABELS[liveNode.data.role] || null
        : item.roleLabel || null;
  const displayFilename =
    (liveNode?.type === 'image' ? liveNode.data.filename : null) ||
    (displayFile ? displayFile.split('/').pop() || displayFile : null) ||
    item.filename ||
    null;

  // Fetch exact byte size & MIME via zero-body HEAD request (cached per URL)
  useEffect(() => {
    if (!displayUrl) {
      setHeadMeta(null);
      return;
    }
    const cached = assetMetaCache.get(displayUrl);
    if (cached) {
      setHeadMeta(cached);
      return;
    }
    let cancelled = false;
    setHeadMeta(null);
    fetch(displayUrl, { method: 'HEAD' })
      .then((res) => {
        if (cancelled || !res.ok) return;
        const rawLen = res.headers.get('x-asset-size') || res.headers.get('content-length');
        const parsedLen = rawLen ? Number(rawLen) : NaN;
        const meta: AssetHeadMeta = {
          sizeBytes: Number.isFinite(parsedLen) && parsedLen > 0 ? parsedLen : null,
          format: formatMimeLabel(res.headers.get('content-type'), displayFile || displayUrl),
        };
        assetMetaCache.set(displayUrl, meta);
        setHeadMeta(meta);
      })
      .catch(() => {
        if (!cancelled) {
          setHeadMeta({
            sizeBytes: null,
            format: formatMimeLabel(null, displayFile || displayUrl),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [displayUrl, displayFile]);

  const dims = displayUrl ? dimensionsMap[displayUrl] : undefined;
  const pixelDimsText = dims ? `${dims.width} × ${dims.height} px` : '读取中…';
  const ratioText = dims
    ? formatAspectRatio(dims.width, dims.height)
    : item.aspectRatioSpec && item.aspectRatioSpec !== 'auto'
      ? item.aspectRatioSpec
      : '—';
  const resolutionTierText = inferResolutionTier(
    dims?.width,
    dims?.height,
    liveNode?.type === 'generate' ? liveNode.data.resolution : item.resolutionSpec
  );
  const formatText = headMeta?.format || formatMimeLabel(null, displayFile || displayUrl);
  const fileSizeText = formatFileSize(headMeta?.sizeBytes);

  const beginRename = () => {
    setTitleDraft(item.title);
    setEditingTitle(true);
    window.requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  };

  const commitRename = () => {
    const clean = titleDraft.trim();
    setEditingTitle(false);
    if (!clean || clean === item.title) {
      setTitleDraft(item.title);
      return;
    }
    updateNodeData(item.nodeId, { title: clean });
    pushToast('success', `已重命名为「${clean}」`);
  };

  const handleCopyPrompt = async () => {
    if (!displayPrompt) return;
    try {
      await navigator.clipboard.writeText(displayPrompt);
      setCopiedPrompt(true);
      window.setTimeout(() => setCopiedPrompt(false), 1600);
    } catch {
      pushToast('error', '复制提示词失败');
    }
  };

  const inspectedItemForActions: GalleryInspectorItem = {
    ...item,
    url: displayUrl,
    file: displayFile,
    versionId: activeVersion?.id || null,
    isStarred: displayStarred,
    isCover: displayCover,
    promptSnapshot: displayPrompt,
  };

  return (
    <aside
      className="mc-gallery-inspector"
      aria-label="图片详情侧边栏"
      data-testid="gallery-inspector"
      onClick={(e) => e.stopPropagation()}
    >
      {/* Top Inspector Header */}
      <div className="mc-inspector-head">
        <div className="mc-inspector-head-left">
          <span className="mc-inspector-head-title">图片详情</span>
          {versions.length > 1 && activeVersionNumber !== null && (
            <span className="mc-inspector-ver-counter">
              v{activeVersionNumber} · 共 {versions.length} 版
            </span>
          )}
        </div>
        <button
          type="button"
          className="nc-tool-btn mc-inspector-close-btn"
          data-action="close-gallery-inspector"
          onClick={onClose}
          title="关闭详情 (Esc)"
          aria-label="关闭详情侧边栏"
        >
          <X size={14} />
        </button>
      </div>

      {/* Scrollable Inspector Content */}
      <div className="mc-inspector-scroll">
        {/* 1. Preview Stage */}
        <div
          className="mc-inspector-preview"
          role="button"
          tabIndex={0}
          title="双击或点击放大图标全屏预览与标注"
          onDoubleClick={() => onOpenPreview(inspectedItemForActions, activeVersion?.id || null)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenPreview(inspectedItemForActions, activeVersion?.id || null);
            }
          }}
        >
          {displayUrl ? (
            <img
              src={displayUrl}
              alt={item.title}
              className="mc-inspector-preview-img"
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                  onRecordDimension(displayUrl, img.naturalWidth, img.naturalHeight);
                }
              }}
            />
          ) : (
            <div className="mc-inspector-preview-empty">
              <Loader2 size={18} className="nc-spin" />
              <span>生成中…</span>
            </div>
          )}

          {displayStarred && (
            <span className="mc-inspector-preview-star" title="已星标">
              <Star size={11} fill="currentColor" />
            </span>
          )}

          {displayUrl && (
            <button
              type="button"
              className="mc-inspector-preview-zoom"
              title="全屏预览与画圈标注"
              aria-label="全屏预览"
              onClick={(e) => {
                e.stopPropagation();
                onOpenPreview(inspectedItemForActions, activeVersion?.id || null);
              }}
            >
              <Maximize2 size={12.5} />
            </button>
          )}
        </div>

        {/* Multi-version quick strip inside Inspector */}
        {versions.length > 1 && (
          <div className="mc-inspector-versions" role="tablist" aria-label="切换预览版本">
            <div className="mc-inspector-versions-list">
              {versions.map((v, idx) => {
                const isSelected = activeVersion?.id === v.id;
                const verNum = getVersionNumber(v, idx);
                return (
                  <button
                    key={v.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    className={`mc-inspector-ver-chip ${isSelected ? 'is-active' : ''}`}
                    data-inspector-version={v.id}
                    data-inspector-version-num={verNum}
                    onClick={() => setInspectedVerId(v.id)}
                  >
                    <span>v{verNum}</span>
                    {v.starred && (
                      <Star size={9.5} fill="currentColor" className="mc-inspector-ver-star" />
                    )}
                  </button>
                );
              })}
            </div>
            {liveNode?.type === 'generate' && activeVersion && !isCanvasActiveVersion && (
              <button
                type="button"
                className="mc-inspector-apply-ver-btn"
                onClick={() => {
                  updateNodeData(item.nodeId, { activeVersionId: activeVersion.id });
                  pushToast('info', `画布节点已切换为 v${activeVersionNumber}`);
                }}
              >
                设为画布当前版
              </button>
            )}
          </div>
        )}

        {/* 2. Title + Inline Rename + Quick Actions */}
        <section className="mc-inspector-section" aria-label="名称与快捷操作">
          <div className="mc-inspector-name-row">
            {editingTitle ? (
              <input
                ref={titleInputRef}
                type="text"
                className="nc-input mc-inspector-rename-input"
                data-testid="inspector-rename-input"
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value)}
                onBlur={commitRename}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitRename();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setTitleDraft(item.title);
                    setEditingTitle(false);
                  }
                }}
                placeholder="输入图片名称..."
              />
            ) : (
              <>
                <h2
                  className="mc-inspector-title"
                  title={`${item.title}（点击重命名）`}
                  onClick={beginRename}
                >
                  {item.title}
                </h2>
                <button
                  type="button"
                  className="nc-tool-btn mc-inspector-rename-btn"
                  data-action="inspector-rename"
                  onClick={beginRename}
                  title="重命名图片节点"
                  aria-label="重命名图片节点"
                >
                  <Edit3 size={13} />
                </button>
              </>
            )}
          </div>

          <div className="mc-inspector-actions">
            <button
              type="button"
              className={`mc-inspector-act-btn ${displayStarred ? 'is-starred' : ''}`}
              data-action="inspector-toggle-star"
              data-starred={displayStarred ? 'true' : 'false'}
              aria-pressed={displayStarred}
              disabled={!displayUrl}
              onClick={() => toggleNodeStar(item.nodeId, activeVersion?.id || null)}
              title={displayStarred ? '取消星标' : '星标收藏'}
            >
              <Star size={13} fill={displayStarred ? 'currentColor' : 'none'} />
              <span>{displayStarred ? '已星标' : '星标'}</span>
            </button>

            <button
              type="button"
              className="mc-inspector-act-btn"
              data-action="inspector-open-lightbox"
              disabled={!displayUrl}
              onClick={() => onOpenPreview(inspectedItemForActions, activeVersion?.id || null)}
              title="全屏预览与标注编辑"
            >
              <Maximize2 size={13} />
              <span>预览</span>
            </button>

            <button
              type="button"
              className="mc-inspector-act-btn"
              data-action="inspector-focus-canvas"
              onClick={() => focusCanvasNode(item.nodeId)}
              title="切换回画布并居中选中该节点"
            >
              <Crosshair size={13} />
              <span>定位画布</span>
            </button>

            {displayFile && (
              <button
                type="button"
                className={`mc-inspector-act-btn ${displayCover ? 'is-active' : ''}`}
                data-action="inspector-set-cover"
                onClick={() => void setBoardCover(displayFile)}
                title={displayCover ? '当前已是画板封面' : '设为画板封面'}
              >
                <Bookmark size={13} fill={displayCover ? 'currentColor' : 'none'} />
                <span>{displayCover ? '已设封面' : '设封面'}</span>
              </button>
            )}

            <button
              type="button"
              className="mc-inspector-act-btn"
              data-action="inspector-download"
              disabled={!displayUrl}
              onClick={() => onDownload(inspectedItemForActions, displayUrl)}
              title="保存原图到本地"
            >
              <Download size={13} />
              <span>下载</span>
            </button>

            {canDeleteActiveVersion && activeVersion && (
              <button
                type="button"
                className="mc-inspector-act-btn is-danger"
                data-action="inspector-delete-version"
                onClick={() => {
                  const res = deleteNodeVersion(item.nodeId, activeVersion.id);
                  if (res.deleted) {
                    setInspectedVerId(res.nextVersionId);
                  }
                }}
                title={`删除当前版本 v${activeVersionNumber}（其余版本序号保持不变）`}
              >
                <Trash2 size={13} />
                <span>删 v{activeVersionNumber}</span>
              </button>
            )}
          </div>
        </section>

        {/* 3. Image Technical Parameters */}
        <section className="mc-inspector-section" aria-label="图片参数">
          <div className="mc-inspector-section-head">
            <span>图片参数</span>
          </div>
          <div className="mc-inspector-spec-grid" data-testid="inspector-params-grid">
            <div className="mc-inspector-spec-cell">
              <span className="mc-inspector-spec-label">尺寸</span>
              <span className="mc-inspector-spec-val is-mono" data-testid="inspector-dimensions">
                {pixelDimsText}
              </span>
            </div>
            <div className="mc-inspector-spec-cell">
              <span className="mc-inspector-spec-label">图片大小</span>
              <span className="mc-inspector-spec-val is-mono" data-testid="inspector-file-size">
                {fileSizeText}
              </span>
            </div>
            <div className="mc-inspector-spec-cell">
              <span className="mc-inspector-spec-label">分辨率档位</span>
              <span className="mc-inspector-spec-val is-mono">{resolutionTierText}</span>
            </div>
            <div className="mc-inspector-spec-cell">
              <span className="mc-inspector-spec-label">宽高比 / 格式</span>
              <span className="mc-inspector-spec-val is-mono">
                {ratioText} · {formatText}
              </span>
            </div>
          </div>
        </section>

        {/* 4. Basic Info & Prompt */}
        <section className="mc-inspector-section" aria-label="基本信息">
          <div className="mc-inspector-section-head">
            <span>基本信息</span>
          </div>
          <div className="mc-inspector-meta-list">
            <div className="mc-inspector-meta-row">
              <span className="mc-inspector-meta-k">类型</span>
              <span className="mc-inspector-meta-v">
                {item.isGenerated ? (
                  <>
                    <Sparkles size={11} /> 生成图
                  </>
                ) : (
                  <>
                    <Layers size={11} /> 本地原图{displayNodeRole ? ` · ${displayNodeRole}` : ''}
                  </>
                )}
              </span>
            </div>
            <div className="mc-inspector-meta-row">
              <span className="mc-inspector-meta-k">来源 / 模型</span>
              <span className="mc-inspector-meta-v" title={`${displayProvider} · ${displayModel}`}>
                {displaySkillName ? (
                  <>
                    <Wand2 size={11} /> {displaySkillName}
                  </>
                ) : (
                  `${displayProvider} · ${displayModel}`
                )}
              </span>
            </div>
            {displayCreatedAt && (
              <div className="mc-inspector-meta-row">
                <span className="mc-inspector-meta-k">生成时间</span>
                <span className="mc-inspector-meta-v is-mono">
                  {formatCreatedAt(displayCreatedAt)}
                </span>
              </div>
            )}
            {displayFilename && (
              <div className="mc-inspector-meta-row">
                <span className="mc-inspector-meta-k">文件名</span>
                <span className="mc-inspector-meta-v is-mono is-ellipsis" title={displayFilename}>
                  {displayFilename}
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="mc-inspector-section" aria-label="提示词信息">
          <div className="mc-inspector-section-head">
            <span>提示词</span>
            {displayPrompt && (
              <button
                type="button"
                className="mc-inspector-copy-btn"
                data-action="inspector-copy-prompt"
                onClick={() => void handleCopyPrompt()}
              >
                {copiedPrompt ? <Check size={11} /> : <Copy size={11} />}
                <span>{copiedPrompt ? '已复制' : '复制'}</span>
              </button>
            )}
          </div>
          {displayPrompt ? (
            <div className="mc-inspector-prompt-box" data-testid="inspector-prompt-text">
              {displayPrompt}
            </div>
          ) : (
            <div className="mc-inspector-prompt-empty">
              {item.isGenerated ? '该版本未记录生图提示词' : '本地原图无生图提示词'}
            </div>
          )}
          {displaySummary && (
            <p className="mc-inspector-summary">{displaySummary}</p>
          )}
        </section>
      </div>
    </aside>
  );
}
