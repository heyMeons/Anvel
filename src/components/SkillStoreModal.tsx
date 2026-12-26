import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  FileCode2,
  Loader2,
  Palette,
  Plus,
  RefreshCw,
  Search,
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
  { id: 'enhance', label: '质感洗图' },
  { id: 'local', label: '本地已装' },
];

function renderSkillIcon(skill: SkillCatalogItem) {
  if (skill.id === 'gpt-demaze-local') return <Wand2 size={16} />;
  if (skill.id === 'banana-color-fix') return <Palette size={16} />;
  if (skill.id === 'gpt-clean-redraw') return <Sparkles size={16} />;
  return <FileCode2 size={16} />;
}

export function SkillStoreModal() {
  const open = useCanvasStore((s) => s.skillStoreOpen);
  const closeSkillStore = useCanvasStore((s) => s.closeSkillStore);
  const skillsCatalog = useCanvasStore((s) => s.skillsCatalog);
  const skillsLoading = useCanvasStore((s) => s.skillsLoading);
  const fetchSkillsCatalog = useCanvasStore((s) => s.fetchSkillsCatalog);
  const addSkillNodeFromCatalog = useCanvasStore((s) => s.addSkillNodeFromCatalog);
  const pushToast = useCanvasStore((s) => s.pushToast);

  const [tab, setTab] = useState<StoreTab>('all');
  const [query, setQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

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

  const handleCopyInstall = async (skill: SkillCatalogItem) => {
    if (!skill.installHint) return;
    try {
      await navigator.clipboard.writeText(skill.installHint);
      setCopiedId(skill.id);
      pushToast('success', `已复制安装命令：${skill.installHint}`);
      setTimeout(() => setCopiedId((cur) => (cur === skill.id ? null : cur)), 1800);
    } catch {
      pushToast('error', '复制失败');
    }
  };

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
              className="nc-tool-btn"
              title="重新扫描本地 Skills"
              aria-label="刷新技能列表"
              disabled={skillsLoading}
              onClick={() => void fetchSkillsCatalog()}
            >
              <RefreshCw size={13} className={skillsLoading ? 'nc-spin' : ''} />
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
              placeholder="搜索去噪、偏粉校色、洗图或本地 Skill…"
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
              <span>正在扫描内置与本机 Skills…</span>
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
                  : skill.source === 'local'
                    ? '本地 SKILL.md'
                    : '指令洗图';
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
                      </div>
                      <span
                        className={`mc-skill-ready-label ${skill.installed ? 'is-ready' : 'is-missing'}`}
                      >
                        {skill.installed
                          ? skill.mode === 'local-script'
                            ? '开箱即用 · 零依赖'
                            : '已就绪'
                          : '未安装'}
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
                    {!skill.installed && skill.installHint && (
                      <button
                        type="button"
                        className="nc-btn mc-skill-action-btn"
                        title={`复制：${skill.installHint}`}
                        onClick={() => void handleCopyInstall(skill)}
                      >
                        {copiedId === skill.id ? <Check size={11} /> : <Copy size={11} />}
                        {copiedId === skill.id ? '已复制' : '复制安装命令'}
                      </button>
                    )}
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
          <span>添加到画布后，从 Skill 节点右侧 + 连线至目标图片节点，运行即可在原图生成并支持双击中轴线对比。</span>
        </div>
      </div>
    </div>
  );
}
