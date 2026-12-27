import { useEffect, useMemo, useState } from 'react';
import {
  Cloud,
  Columns3,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  ScanSearch,
  Scissors,
  Search,
  Smile,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';
import type { SkillCatalogItem, SkillCategory } from '../types';

type StoreTab = 'all' | SkillCategory;

const STORE_TABS: Array<{ id: StoreTab; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'repair', label: '图像修复' },
  { id: 'enhance', label: '增强与衍生' },
];

function renderSkillIcon(skill: SkillCatalogItem) {
  if (skill.id === 'gpt-demaze-local') return <Wand2 size={16} />;
  if (skill.id === 'material-regen-denoise') return <ScanSearch size={16} />;
  if (skill.id === 'expression-adjust') return <Smile size={16} />;
  if (skill.id === 'hd-upscale') return <Sparkles size={16} />;
  if (skill.id === 'character-turnaround') return <Columns3 size={16} />;
  if (skill.id === 'remove-background') return <Scissors size={16} />;
  if (skill.id === 'banana-color-fix') return <Palette size={16} />;
  return <Sparkles size={16} />;
}

export function SkillStoreModal() {
  const open = useCanvasStore((s) => s.skillStoreOpen);
  const closeSkillStore = useCanvasStore((s) => s.closeSkillStore);
  const skillsCatalog = useCanvasStore((s) => s.skillsCatalog);
  const skillsLoading = useCanvasStore((s) => s.skillsLoading);
  const skillsRegistryMeta = useCanvasStore((s) => s.skillsRegistryMeta);
  const fetchSkillsCatalog = useCanvasStore((s) => s.fetchSkillsCatalog);
  const addSkillNodeFromCatalog = useCanvasStore((s) => s.addSkillNodeFromCatalog);

  const [tab, setTab] = useState<StoreTab>('all');
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (!open) return;
    setQuery('');
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeSkillStore();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, closeSkillStore]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return skillsCatalog.filter((item) => {
      if (tab !== 'all' && item.category !== tab) return false;
      if (!q) return true;
      const haystack = `${item.name} ${item.description} ${item.tags.join(' ')} ${item.id}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [skillsCatalog, tab, query]);

  if (!open) return null;

  const syncLabel =
    skillsRegistryMeta?.source === 'remote'
      ? `云端最新 · ${skillsRegistryMeta.registryVersion || '已同步'}`
      : skillsRegistryMeta?.source === 'cache'
        ? `云端缓存 · ${skillsRegistryMeta.registryVersion || '已同步'}`
        : '官方内置基线 · 点右上角可在线同步最新 Skill';

  return (
    <div
      className="nc-lightbox-backdrop mc-skill-store-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Skill 商店"
      onClick={closeSkillStore}
    >
      <div
        className="mc-skill-store-modal nc-glass"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mc-skill-store-head">
          <div className="mc-skill-store-title-wrap">
            <Wand2 size={16} />
            <span className="mc-skill-store-title">Skill 商店</span>
            <span className="mc-cap-tag" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {skillsCatalog.length}
            </span>
          </div>
          <div className="nc-row" style={{ gap: 6 }}>
            <button
              type="button"
              className="nc-btn nc-btn-ghost"
              style={{ height: 28, padding: '0 10px', fontSize: 12, gap: 5 }}
              title="从云端拉取最新 Skill 定义，无需更新客户端"
              aria-label="在线刷新技能列表"
              data-action="refresh-skills-online"
              disabled={skillsLoading}
              onClick={() => void fetchSkillsCatalog(true)}
            >
              <RefreshCw size={12} className={skillsLoading ? 'nc-spin' : ''} />
              <span>{skillsLoading ? '同步中…' : '在线刷新'}</span>
            </button>
            <button
              type="button"
              className="nc-tool-btn"
              aria-label="关闭 Skill 商店"
              onClick={closeSkillStore}
            >
              <X size={14} />
            </button>
          </div>
        </div>

        <div className="mc-skill-store-controls">
          <div className="mc-skill-search-wrap">
            <Search size={13} className="mc-skill-search-icon" />
            <input
              type="text"
              className="nc-input mc-skill-search-input"
              placeholder="搜索去噪、表情调节、高清修复、三视图、偏粉校色…"
              value={query}
              autoFocus
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>

          <div className="mc-skill-store-tabs" role="tablist" aria-label="Skill 分类">
            {STORE_TABS.map((t) => {
              const count =
                t.id === 'all'
                  ? skillsCatalog.length
                  : skillsCatalog.filter((s) => s.category === t.id).length;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.id}
                  className={`mc-skill-tab-pill ${tab === t.id ? 'is-active' : ''}`}
                  onClick={() => setTab(t.id)}
                >
                  <span>{t.label}</span>
                  <span className="mc-skill-tab-count">{count}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mc-skill-store-grid">
          {skillsLoading && skillsCatalog.length === 0 ? (
            <div className="mc-skill-store-empty">
              <Loader2 size={18} className="nc-spin" />
              <span>正在加载 Skills…</span>
            </div>
          ) : filtered.length === 0 ? (
            <div className="mc-skill-store-empty">
              <span>没有匹配的 Skill</span>
            </div>
          ) : (
            filtered.map((skill) => {
              const modeBadge =
                skill.mode === 'local-script'
                  ? '内置像素引擎'
                  : skill.mode === 'analyze-then-generate'
                    ? '识图+重绘'
                    : skill.id === 'expression-adjust'
                      ? '四轴表情'
                      : skill.id === 'character-turnaround'
                        ? '角色衍生'
                        : skill.id === 'hd-upscale'
                          ? '超清修复'
                          : skill.source === 'remote'
                            ? '云端扩展'
                            : '指令洗图';
              const readyText =
                skill.source === 'remote'
                  ? '云端热更新 · 无需升级客户端'
                  : skill.id === 'expression-adjust'
                    ? '支持单图或连入指定人物插槽'
                    : skill.mode === 'local-script'
                      ? '官方校验 · 离线可用'
                      : skill.mode === 'analyze-then-generate'
                        ? '官方校验 · 支持在线热更新'
                        : '官方校验 · 支持在线热更新';
              return (
                <article
                  key={skill.id}
                  className="mc-skill-store-card"
                  data-skill-id={skill.id}
                >
                  <div className="mc-skill-card-top">
                    <div className="mc-skill-card-icon">{renderSkillIcon(skill)}</div>
                    <div className="mc-skill-card-meta">
                      <div className="mc-skill-card-name-row">
                        <span className="mc-skill-card-name">{skill.name}</span>
                        <span className="mc-cap-tag">{modeBadge}</span>
                        {skill.version && (
                          <span
                            className="mc-cap-tag"
                            style={{ fontVariantNumeric: 'tabular-nums', opacity: 0.72 }}
                          >
                            v{skill.version}
                          </span>
                        )}
                      </div>
                      <span className="mc-skill-ready-label is-ready">
                        {readyText}
                      </span>
                    </div>
                  </div>

                  <p className="mc-skill-card-desc">{skill.description}</p>

                  <div className="mc-skill-card-tags">
                    {skill.tags.slice(0, 3).map((tag) => (
                      <span key={tag} className="mc-skill-tag">
                        {tag}
                      </span>
                    ))}
                  </div>

                  <div className="mc-skill-card-actions">
                    <button
                      type="button"
                      className="nc-btn nc-btn-cta mc-skill-action-btn"
                      data-action="add-skill-node"
                      onClick={() => addSkillNodeFromCatalog(skill)}
                    >
                      <Plus size={12} /> 添加到画布
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>

        <div className="mc-skill-store-foot">
          <span className="nc-row" style={{ gap: 6 }}>
            <Cloud size={12} style={{ opacity: 0.7, flexShrink: 0 }} />
            <span data-testid="skills-sync-status">{syncLabel}</span>
          </span>
        </div>
      </div>
    </div>
  );
}
