import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react';
import {
  Bookmark,
  Crosshair,
  Download,
  Grid2x2,
  Image as ImageIcon,
  ImagePlus,
  Layers,
  LayoutGrid,
  Loader2,
  Maximize2,
  Search,
  Sparkles,
  Star,
  X,
} from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import { getVersionNumber } from '../lib/versions';
import { useCanvasStore } from '../store/canvas-store';
import {
  GalleryInspector,
  type GalleryInspectorItem,
  type ImageDimension,
} from './GalleryInspector';

interface GalleryItem extends GalleryInspectorItem {
  aspectWeight: number;
  nodeOrder: number;
}

function estimateAspectWeight(aspectRatio?: string | null): number {
  switch (aspectRatio) {
    case '16:9':
      return 9 / 16;
    case '4:3':
      return 3 / 4;
    case '1:1':
      return 1;
    case '3:4':
      return 4 / 3;
    case '9:16':
      return 16 / 9;
    default:
      return 1;
  }
}

type FilterMode = 'all' | 'starred' | 'generated' | 'upload';
type LayoutMode = 'masonry' | 'grid';

function sortGalleryItems(list: GalleryItem[]): GalleryItem[] {
  return [...list].sort((a, b) => {
    if (a.isBusy !== b.isBusy) return a.isBusy ? -1 : 1;
    // Starred items float cleanly to the front; stacks containing other starred versions follow right behind
    const aRank = a.isStarred ? 0 : a.starredVersionCount > 0 ? 1 : 2;
    const bRank = b.isStarred ? 0 : b.starredVersionCount > 0 ? 1 : 2;
    if (aRank !== bRank) return aRank - bRank;
    if (a.isStarred && b.isStarred) {
      const cmpStar = String(b.starredAt || '').localeCompare(String(a.starredAt || ''));
      if (cmpStar !== 0) return cmpStar;
    }
    const cmp = String(b.createdAt || '').localeCompare(String(a.createdAt || ''));
    if (cmp !== 0) return cmp;
    return b.nodeOrder - a.nodeOrder;
  });
}

function buildDownloadName(title: string, url?: string | null): string {
  const cleaned = title.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'anvel';
  if (/\.(png|jpe?g|webp|gif)$/i.test(cleaned)) return cleaned;
  const ext = url?.match(/\.(png|jpe?g|webp|gif)(?:$|[?#])/i)?.[1]?.toLowerCase() || 'png';
  return `${cleaned}.${ext}`;
}

export function BoardGalleryView() {
  const activeBoard = useCanvasStore((s) => s.activeBoard);
  const nodes = useCanvasStore((s) => s.nodes);
  const jobs = useCanvasStore((s) => s.jobs);

  const openLightbox = useCanvasStore((s) => s.openLightbox);
  const focusCanvasNode = useCanvasStore((s) => s.focusCanvasNode);
  const setBoardCover = useCanvasStore((s) => s.setBoardCover);
  const toggleNodeStar = useCanvasStore((s) => s.toggleNodeStar);
  const uploadImageFile = useCanvasStore((s) => s.uploadImageFile);
  const setWorkspaceTab = useCanvasStore((s) => s.setWorkspaceTab);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [layoutMode, setLayoutMode] = useState<LayoutMode>('masonry');
  const [expandAllVersions, setExpandAllVersions] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [isDragOver, setIsDragOver] = useState(false);
  const [colCount, setColCount] = useState(4);
  const [dimensionsMap, setDimensionsMap] = useState<Record<string, ImageDimension>>({});

  const scrollBodyRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleRecordDimension = useCallback((url: string, width: number, height: number) => {
    if (!url || width <= 0 || height <= 0) return;
    setDimensionsMap((prev) => {
      const cur = prev[url];
      if (cur && cur.width === width && cur.height === height) return prev;
      return { ...prev, [url]: { width, height } };
    });
  }, []);

  // Reset inspector selection when switching boards
  useEffect(() => {
    setSelectedKey(null);
  }, [activeBoard?.path]);

  // Dynamically recompute masonry column count when sidebar opens/closes or window resizes
  useEffect(() => {
    const el = scrollBodyRef.current;
    if (!el) return;
    const compute = () => {
      const innerWidth = Math.max(320, el.clientWidth - 48);
      const next = Math.max(2, Math.min(6, Math.floor((innerWidth + 14) / 224)));
      setColCount((prev) => (prev === next ? prev : next));
    };
    compute();
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(compute);
      ro.observe(el);
      return () => ro.disconnect();
    }
    window.addEventListener('resize', compute);
    return () => window.removeEventListener('resize', compute);
  }, []);

  const busyNodeIds = useMemo(() => {
    const set = new Set<string>();
    for (const job of Object.values(jobs)) {
      if (job.status === 'queued' || job.status === 'running' || job.status === 'awaiting_agent') {
        set.add(job.nodeId);
      }
    }
    return set;
  }, [jobs]);

  const { allItems, allStarredItems } = useMemo<{
    allItems: GalleryItem[];
    allStarredItems: GalleryItem[];
  }>(() => {
    const coverFile = activeBoard?.coverFile || null;
    const list: GalleryItem[] = [];
    const starredList: GalleryItem[] = [];

    nodes.forEach((node, idx) => {
      if (node.type === 'generate') {
        const versions = Array.isArray(node.data.versions) ? node.data.versions : [];
        const isBusy = busyNodeIds.has(node.id);
        const starredVersionCount = versions.filter((v) => Boolean(v.starred)).length;

        if (versions.length === 0) {
          if (isBusy) {
            list.push({
              key: `${node.id}:pending`,
              nodeId: node.id,
              title: node.data.title || '正在生成',
              url: null,
              file: null,
              assetId: null,
              versionId: null,
              versions: [],
              versionCount: 0,
              isGenerated: true,
              isBusy: true,
              isCover: false,
              isStarred: false,
              starredAt: null,
              starredVersionCount: 0,
              modelLabel: node.data.model || '生成中',
              providerLabel: node.data.provider || undefined,
              resolutionSpec: node.data.resolution || null,
              aspectRatioSpec: node.data.aspectRatio || null,
              promptSnapshot: node.data.extraPrompt || '',
              aspectWeight: estimateAspectWeight(node.data.aspectRatio),
              createdAt: new Date().toISOString(),
              nodeOrder: idx,
            });
          }
          return;
        }

        // Collect every individually starred version so the "星标" category always surfaces all starred versions
        versions.forEach((ver, vIdx) => {
          if (!ver.starred) return;
          const fileRef = ver.file || ver.assetId || null;
          const isGen = ver.provider !== 'upload';
          const verNum = getVersionNumber(ver, vIdx);
          starredList.push({
            key: `${node.id}:${ver.id}`,
            nodeId: node.id,
            title: node.data.title || '图片',
            url: ver.url || null,
            file: fileRef,
            assetId: ver.assetId || null,
            versionId: ver.id,
            versions,
            versionCount: versions.length,
            versionNumber: versions.length > 1 || verNum > 1 ? verNum : undefined,
            isGenerated: isGen,
            isBusy: isBusy && vIdx === versions.length - 1,
            isCover: Boolean(coverFile && fileRef && coverFile === fileRef),
            isStarred: true,
            starredAt: ver.starredAt || null,
            starredVersionCount,
            modelLabel: ver.skillMeta?.skillName || ver.model || (isGen ? 'AI 生成' : '本地原图'),
            providerLabel: ver.provider || undefined,
            resolutionSpec: node.data.resolution || null,
            aspectRatioSpec: node.data.aspectRatio || null,
            filename: fileRef ? fileRef.split('/').pop() || fileRef : null,
            promptSnapshot: ver.promptSnapshot || '',
            summary: ver.summary || null,
            skillName: ver.skillMeta?.skillName || null,
            aspectWeight: estimateAspectWeight(node.data.aspectRatio),
            createdAt: ver.createdAt || '',
            nodeOrder: idx,
          });
        });

        if (expandAllVersions) {
          versions.forEach((ver, vIdx) => {
            const fileRef = ver.file || ver.assetId || null;
            const isGen = ver.provider !== 'upload';
            const verNum = getVersionNumber(ver, vIdx);
            list.push({
              key: `${node.id}:${ver.id}`,
              nodeId: node.id,
              title: node.data.title || '图片',
              url: ver.url || null,
              file: fileRef,
              assetId: ver.assetId || null,
              versionId: ver.id,
              versions,
              versionCount: versions.length,
              versionNumber: verNum,
              isGenerated: isGen,
              isBusy: isBusy && vIdx === versions.length - 1,
              isCover: Boolean(coverFile && fileRef && coverFile === fileRef),
              isStarred: Boolean(ver.starred),
              starredAt: ver.starredAt || null,
              starredVersionCount,
              modelLabel: ver.skillMeta?.skillName || ver.model || (isGen ? 'AI 生成' : '本地原图'),
              providerLabel: ver.provider || undefined,
              resolutionSpec: node.data.resolution || null,
              aspectRatioSpec: node.data.aspectRatio || null,
              filename: fileRef ? fileRef.split('/').pop() || fileRef : null,
              promptSnapshot: ver.promptSnapshot || '',
              summary: ver.summary || null,
              skillName: ver.skillMeta?.skillName || null,
              aspectWeight: estimateAspectWeight(node.data.aspectRatio),
              createdAt: ver.createdAt || '',
              nodeOrder: idx,
            });
          });
        } else {
          const activeVerIdx = Math.max(
            0,
            versions.findIndex((v) => v.id === node.data.activeVersionId)
          );
          const activeVer =
            versions.find((v) => v.id === node.data.activeVersionId) ||
            versions[versions.length - 1];
          const resolvedIdx = activeVer ? versions.indexOf(activeVer) : activeVerIdx;
          const fileRef = activeVer?.file || activeVer?.assetId || null;
          const isGen = activeVer ? activeVer.provider !== 'upload' : true;
          const verNum = activeVer ? getVersionNumber(activeVer, Math.max(0, resolvedIdx)) : undefined;
          list.push({
            key: `${node.id}:${activeVer?.id || 'active'}`,
            nodeId: node.id,
            title: node.data.title || '图片',
            url: activeVer?.url || null,
            file: fileRef,
            assetId: activeVer?.assetId || null,
            versionId: activeVer?.id || null,
            versions,
            versionCount: versions.length,
            versionNumber: verNum,
            isGenerated: isGen,
            isBusy,
            isCover: Boolean(coverFile && fileRef && coverFile === fileRef),
            isStarred: Boolean(activeVer?.starred),
            starredAt: activeVer?.starredAt || null,
            starredVersionCount,
            modelLabel:
              activeVer?.skillMeta?.skillName ||
              activeVer?.model ||
              (isGen ? 'AI 生成' : '本地原图'),
            providerLabel: activeVer?.provider || undefined,
            resolutionSpec: node.data.resolution || null,
            aspectRatioSpec: node.data.aspectRatio || null,
            filename: fileRef ? fileRef.split('/').pop() || fileRef : null,
            promptSnapshot: activeVer?.promptSnapshot || '',
            summary: activeVer?.summary || null,
            skillName: activeVer?.skillMeta?.skillName || null,
            aspectWeight: estimateAspectWeight(node.data.aspectRatio),
            createdAt: activeVer?.createdAt || '',
            nodeOrder: idx,
          });
        }
      } else if (node.type === 'image' && node.data.url) {
        const fileRef = node.data.assetId || null;
        const isStarred = Boolean(node.data.starred);
        const item: GalleryItem = {
          key: `${node.id}:img`,
          nodeId: node.id,
          title: node.data.title || node.data.filename || '图片',
          url: node.data.url,
          file: fileRef,
          assetId: node.data.assetId,
          versionId: null,
          versions: [],
          versionCount: 1,
          isGenerated: false,
          isBusy: false,
          isCover: Boolean(coverFile && fileRef && coverFile === fileRef),
          isStarred,
          starredAt: node.data.starredAt || null,
          starredVersionCount: isStarred ? 1 : 0,
          modelLabel: '本地原图',
          providerLabel: 'upload',
          filename: node.data.filename || (fileRef ? fileRef.split('/').pop() || fileRef : null),
          promptSnapshot: '',
          aspectWeight: 1,
          createdAt: '',
          nodeOrder: idx,
        };
        list.push(item);
        if (isStarred) starredList.push(item);
      }
    });

    return {
      allItems: sortGalleryItems(list),
      allStarredItems: sortGalleryItems(starredList),
    };
  }, [nodes, busyNodeIds, activeBoard?.coverFile, expandAllVersions]);

  const counts = useMemo(() => {
    let generated = 0;
    let upload = 0;
    for (const item of allItems) {
      if (item.isGenerated) generated += 1;
      else upload += 1;
    }
    return {
      all: allItems.length,
      starred: allStarredItems.length,
      generated,
      upload,
    };
  }, [allItems, allStarredItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const base = filterMode === 'starred' ? allStarredItems : allItems;
    return base.filter((item) => {
      if (filterMode === 'generated' && !item.isGenerated) return false;
      if (filterMode === 'upload' && item.isGenerated) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.modelLabel.toLowerCase().includes(q) ||
        item.promptSnapshot.toLowerCase().includes(q)
      );
    });
  }, [allItems, allStarredItems, filterMode, searchQuery]);

  const selectedItem = useMemo<GalleryItem | null>(() => {
    if (!selectedKey) return null;
    const exact = filteredItems.find((it) => it.key === selectedKey);
    if (exact) return exact;
    // If a version key changed after deleting a version inside a node, keep inspecting the same node
    const nodePrefix = selectedKey.split(':')[0];
    if (nodePrefix) {
      return filteredItems.find((it) => it.nodeId === nodePrefix) || null;
    }
    return null;
  }, [filteredItems, selectedKey]);

  // Keyboard navigation inside Gallery when right inspector is open (Esc closes, ←/→ steps items)
  useEffect(() => {
    if (!selectedItem) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const store = useCanvasStore.getState();
      if (store.lightbox || store.settingsOpen) return;
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setSelectedKey(null);
      } else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        if (filteredItems.length <= 1) return;
        const idx = filteredItems.findIndex((it) => it.key === selectedItem.key);
        if (idx < 0) return;
        e.preventDefault();
        const nextIdx =
          e.key === 'ArrowRight'
            ? (idx + 1) % filteredItems.length
            : (idx - 1 + filteredItems.length) % filteredItems.length;
        setSelectedKey(filteredItems[nextIdx].key);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedItem, filteredItems]);

  // Shortest-column greedy distribution keeps all masonry columns visually balanced
  const masonryColumns = useMemo(() => {
    const cols: GalleryItem[][] = Array.from({ length: colCount }, () => []);
    const heights = Array.from({ length: colCount }, () => 0);
    for (const item of filteredItems) {
      let shortestIdx = 0;
      for (let i = 1; i < colCount; i += 1) {
        if (heights[i] < heights[shortestIdx]) shortestIdx = i;
      }
      cols[shortestIdx].push(item);
      const dims = item.url ? dimensionsMap[item.url] : undefined;
      const ratio = dims ? dims.height / dims.width : item.aspectWeight || 1;
      heights[shortestIdx] += Math.max(0.45, Math.min(2.2, ratio)) + 0.08;
    }
    return cols;
  }, [filteredItems, colCount, dimensionsMap]);

  const handleOpenPreview = (
    item: GalleryInspectorItem,
    overrideVersionId?: string | null
  ) => {
    const targetVerId = overrideVersionId !== undefined ? overrideVersionId : item.versionId;
    const matchedVer = targetVerId
      ? item.versions.find((v) => v.id === targetVerId)
      : null;
    const previewUrl = matchedVer?.url || item.url;
    if (!previewUrl) return;
    openLightbox({
      nodeId: item.nodeId,
      title: item.title,
      versions: item.versions,
      activeVersionId: targetVerId,
      singleUrl: previewUrl,
    });
  };

  const handleDownload = async (
    item: GalleryInspectorItem,
    overrideUrl?: string | null
  ) => {
    const targetUrl = overrideUrl || item.url;
    if (!targetUrl) return;
    const filename = buildDownloadName(item.title, targetUrl);
    const res = await desktopClient.saveImage(targetUrl, filename);
    if (res.canceled) return;
    if (res.saved) {
      pushToast('success', res.filePath ? '已保存图片到本地' : '已开始下载图片');
    } else {
      pushToast('error', res.error || '下载失败');
    }
  };

  const handleFilesUpload = async (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith('image/'));
    for (let i = 0; i < images.length; i += 1) {
      await uploadImageFile(images[i], { select: i === images.length - 1 });
    }
  };

  const handleInputUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) await handleFilesUpload(files);
    e.target.value = '';
  };

  const handleDrop = async (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = Array.from(e.dataTransfer?.files || []);
    if (files.length > 0) await handleFilesUpload(files);
  };

  const renderCard = (item: GalleryItem) => {
    const isSelected = selectedItem?.key === item.key;
    return (
      <article
        key={item.key}
        className={`mc-gallery-card ${layoutMode === 'grid' ? 'is-grid' : 'is-masonry'} ${
          isSelected ? 'is-selected' : ''
        } ${item.isBusy ? 'is-busy' : ''} ${item.isStarred ? 'is-starred' : ''}`}
        data-gallery-node={item.nodeId}
        data-gallery-version={item.versionId || undefined}
        data-starred={item.isStarred ? 'true' : 'false'}
        onClick={(e) => {
          e.stopPropagation();
          setSelectedKey(item.key);
        }}
        onDoubleClick={() => handleOpenPreview(item)}
      >
        <div className="mc-gallery-media">
          {item.url ? (
            <img
              src={item.url}
              alt={item.title}
              className="mc-gallery-img"
              loading="lazy"
              draggable={false}
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth > 0 && img.naturalHeight > 0 && item.url) {
                  handleRecordDimension(item.url, img.naturalWidth, img.naturalHeight);
                }
              }}
            />
          ) : (
            <div className="mc-gallery-pending-stage">
              <Loader2 size={20} className="nc-spin" />
              <span>生成中…</span>
            </div>
          )}

          {/* Top-left subtle badge: Star, Cover or Version # when expanded / in starred filter */}
          <div className="mc-gallery-badges-left">
            {item.isStarred && (
              <span className="mc-gallery-pill is-star" data-starred-badge="true" title="已星标">
                <Star size={10} fill="currentColor" />
              </span>
            )}
            {item.isCover && <span className="mc-gallery-pill">封面</span>}
            {(expandAllVersions || filterMode === 'starred') && item.versionNumber && (
              <span className="mc-gallery-pill is-mono">v{item.versionNumber}</span>
            )}
            {item.isBusy && item.url && (
              <span className="mc-gallery-pill is-busy">
                <Loader2 size={10} className="nc-spin" /> 生成中
              </span>
            )}
          </div>

          {/* SOOTY-inspired top-right multi-version stack badge */}
          {!expandAllVersions && filterMode !== 'starred' && item.versionCount > 1 && (
            <span
              className="mc-gallery-stack-badge"
              title={
                item.starredVersionCount > 0
                  ? `该节点共有 ${item.versionCount} 个版本（其中 ${item.starredVersionCount} 个已星标），双击全屏预览切换`
                  : `该节点共有 ${item.versionCount} 个版本，双击全屏预览切换`
              }
            >
              <Layers size={10.5} />
              <span>{item.versionCount}</span>
              {item.starredVersionCount > 0 && !item.isStarred && (
                <Star size={9.5} fill="currentColor" className="mc-gallery-stack-star" />
              )}
            </span>
          )}

          {/* Hover quick action bar (top-right, replaces stack badge cleanly on hover) */}
          {item.url && (
            <div className="mc-gallery-hover-actions" onClick={(e) => e.stopPropagation()}>
              <button
                type="button"
                className={`mc-gallery-act-btn ${item.isStarred ? 'is-starred' : ''}`}
                data-action="gallery-toggle-star"
                data-starred={item.isStarred ? 'true' : 'false'}
                aria-pressed={item.isStarred}
                title={item.isStarred ? '取消星标' : '星标收藏'}
                aria-label={item.isStarred ? '取消星标' : '星标收藏'}
                onClick={() => toggleNodeStar(item.nodeId, item.versionId)}
              >
                <Star size={12.5} fill={item.isStarred ? 'currentColor' : 'none'} />
              </button>
              <button
                type="button"
                className="mc-gallery-act-btn"
                title="全屏预览与标注编辑 (双击)"
                aria-label="全屏预览与标注编辑"
                onClick={() => handleOpenPreview(item)}
              >
                <Maximize2 size={12.5} />
              </button>
              <button
                type="button"
                className="mc-gallery-act-btn"
                title="在画布中定位该节点"
                aria-label="在画布中定位该节点"
                onClick={() => focusCanvasNode(item.nodeId)}
              >
                <Crosshair size={12.5} />
              </button>
              {item.file && (
                <button
                  type="button"
                  className={`mc-gallery-act-btn ${item.isCover ? 'is-active' : ''}`}
                  title={item.isCover ? '已是画板封面' : '设为画板封面'}
                  aria-label="设为画板封面"
                  onClick={() => void setBoardCover(item.file!)}
                >
                  <Bookmark size={12.5} />
                </button>
              )}
              <button
                type="button"
                className="mc-gallery-act-btn"
                title="保存图片到本地"
                aria-label="保存图片到本地"
                onClick={() => void handleDownload(item)}
              >
                <Download size={12.5} />
              </button>
            </div>
          )}

          {/* Hover bottom title/model caption */}
          <div className="mc-gallery-hover-caption">
            <span className="mc-gallery-card-title" title={item.title}>
              {item.title}
            </span>
            <span className="mc-gallery-card-meta">{item.modelLabel}</span>
          </div>
        </div>
      </article>
    );
  };

  return (
    <div
      className={`mc-gallery-view ${isDragOver ? 'is-drag-over' : ''} ${
        selectedItem ? 'has-inspector' : ''
      }`}
      data-testid="board-gallery-view"
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault();
          if (!isDragOver) setIsDragOver(true);
        }
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDragOver(false);
      }}
      onDrop={(e) => void handleDrop(e)}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif"
        style={{ display: 'none' }}
        onChange={(e) => void handleInputUpload(e)}
      />

      <div className="mc-gallery-main">
        {/* Two-row clean Gallery Header:
            Row 1: Standalone Board Title
            Row 2: Left filters (全部/星标/生成图/原图 + 全部版本) aligned with Right controls (搜索 + 布局 + 上传) */}
        <div className="mc-gallery-header">
        <div className="mc-gallery-title-row">
          <h1 className="mc-gallery-heading" title={activeBoard?.name || '图库'}>
            {activeBoard?.name || '画板图库'}
          </h1>
          <span className="mc-gallery-total">{filteredItems.length}</span>
        </div>

        <div className="mc-gallery-controls-row">
          <div className="mc-gallery-controls-left">
            <div className="mc-gallery-filter-seg" role="tablist" aria-label="图片来源筛选">
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'all'}
                className={`mc-gallery-filter-btn ${filterMode === 'all' ? 'is-active' : ''}`}
                data-gallery-filter="all"
                onClick={() => setFilterMode('all')}
              >
                全部 <span>{counts.all}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'starred'}
                className={`mc-gallery-filter-btn ${filterMode === 'starred' ? 'is-active' : ''}`}
                data-gallery-filter="starred"
                onClick={() => setFilterMode('starred')}
              >
                <Star
                  size={11}
                  fill={counts.starred > 0 ? 'currentColor' : 'none'}
                  className={counts.starred > 0 ? 'mc-gallery-filter-star' : undefined}
                />
                星标 <span>{counts.starred}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'generated'}
                className={`mc-gallery-filter-btn ${filterMode === 'generated' ? 'is-active' : ''}`}
                data-gallery-filter="generated"
                onClick={() => setFilterMode('generated')}
              >
                生成图 <span>{counts.generated}</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={filterMode === 'upload'}
                className={`mc-gallery-filter-btn ${filterMode === 'upload' ? 'is-active' : ''}`}
                data-gallery-filter="upload"
                onClick={() => setFilterMode('upload')}
              >
                原图 <span>{counts.upload}</span>
              </button>
            </div>

            <button
              type="button"
              className={`mc-gallery-toggle-chip ${expandAllVersions ? 'is-active' : ''}`}
              onClick={() => setExpandAllVersions((v) => !v)}
              title="开启后将每个生图节点的全部历史版本展开展示"
            >
              <Layers size={12} />
              <span>全部版本</span>
            </button>
          </div>

          <div className="mc-gallery-controls-right">
            <div className="mc-gallery-search">
              <Search size={13} className="mc-gallery-search-icon" aria-hidden="true" />
              <input
                type="text"
                className="mc-gallery-search-input"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="搜索图片或提示词"
                aria-label="搜索图库内容"
              />
              {searchQuery && (
                <button
                  type="button"
                  className="mc-gallery-search-clear"
                  onClick={() => setSearchQuery('')}
                  aria-label="清空搜索"
                >
                  <X size={12} />
                </button>
              )}
            </div>

            <div className="mc-gallery-layout-seg" aria-label="排版方式">
              <button
                type="button"
                className={`mc-gallery-layout-btn ${layoutMode === 'masonry' ? 'is-active' : ''}`}
                onClick={() => setLayoutMode('masonry')}
                title="瀑布流（保持原始比例）"
                aria-label="瀑布流视图"
              >
                <LayoutGrid size={13.5} />
              </button>
              <button
                type="button"
                className={`mc-gallery-layout-btn ${layoutMode === 'grid' ? 'is-active' : ''}`}
                onClick={() => setLayoutMode('grid')}
                title="规整网格"
                aria-label="网格视图"
              >
                <Grid2x2 size={13.5} />
              </button>
            </div>

            <button
              type="button"
              className="nc-btn nc-btn-cta mc-gallery-action-btn"
              onClick={() => fileInputRef.current?.click()}
            >
              <ImagePlus size={13} />
              <span>上传</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Gallery Scroll Surface */}
      <div
        className="mc-gallery-body"
        ref={scrollBodyRef}
        onClick={(e) => {
          if (selectedKey && !(e.target as HTMLElement).closest('.mc-gallery-card')) {
            setSelectedKey(null);
          }
        }}
      >
        {filteredItems.length === 0 ? (
          <div className="mc-gallery-empty">
            {allItems.length === 0 ? (
              <>
                <div className="mc-gallery-empty-icon">
                  <ImageIcon size={24} strokeWidth={1.5} />
                </div>
                <p className="mc-gallery-empty-title">当前画板还没有图片内容</p>
                <p className="mc-gallery-empty-desc">
                  在画布中生成图片或直接拖入本地图片后，会自动整理到这里；双击任意图片即可全屏预览与标注精修。
                </p>
                <div className="mc-gallery-empty-actions">
                  <button
                    type="button"
                    className="mc-primary-btn mc-hub-create-btn"
                    onClick={() => setWorkspaceTab('canvas')}
                  >
                    <Sparkles size={14} /> 返回画布创作
                  </button>
                  <button
                    type="button"
                    className="mc-secondary-btn mc-hub-create-btn"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <ImagePlus size={14} /> 上传图片
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="mc-gallery-empty-title">
                  {searchQuery.trim()
                    ? `未找到包含“${searchQuery.trim()}”的图片`
                    : filterMode === 'starred'
                      ? '还没有星标收藏的图片'
                      : '当前筛选条件下暂无图片'}
                </p>
                {filterMode === 'starred' && !searchQuery.trim() && (
                  <p className="mc-gallery-empty-desc">
                    在画布悬停图片左上角、图库卡片或双击全屏预览顶部点击星标，即可按版本独立收藏并置顶展示。
                  </p>
                )}
                <button
                  type="button"
                  className="mc-secondary-btn mc-hub-create-btn"
                  onClick={() => {
                    setSearchQuery('');
                    setFilterMode('all');
                  }}
                >
                  {filterMode === 'starred' && !searchQuery.trim() ? '查看全部图片' : '清空筛选'}
                </button>
              </>
            )}
          </div>
        ) : layoutMode === 'masonry' ? (
          <div
            className="mc-gallery-masonry"
            style={{ '--mc-gallery-cols': colCount } as React.CSSProperties}
          >
            {masonryColumns.map((col, idx) => (
              <div key={`col-${idx}`} className="mc-gallery-masonry-col">
                {col.map(renderCard)}
              </div>
            ))}
          </div>
        ) : (
          <div className="mc-gallery-grid">{filteredItems.map(renderCard)}</div>
        )}
      </div>
      </div>

      {/* Right Image Details Inspector Sidebar (appears on selecting any gallery image) */}
      {selectedItem && (
        <GalleryInspector
          item={selectedItem}
          dimensionsMap={dimensionsMap}
          onRecordDimension={handleRecordDimension}
          onOpenPreview={handleOpenPreview}
          onDownload={(target, overrideUrl) => void handleDownload(target, overrideUrl)}
          onClose={() => setSelectedKey(null)}
        />
      )}
    </div>
  );
}
