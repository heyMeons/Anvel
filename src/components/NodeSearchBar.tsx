import { useEffect, useMemo, useState, type KeyboardEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import { Image as ImageIcon, Merge, Search, Sparkles, Type, X } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';
import type { CanvasNode } from '../types';

function nodeTypeLabel(type: CanvasNode['type']) {
  if (type === 'generate') return '图片节点';
  if (type === 'image') return '参考图';
  if (type === 'prompt') return '提示词';
  return '合并';
}

function nodeSearchText(n: CanvasNode): string {
  const title = n.data?.title || '';
  if (n.type === 'prompt') return `${title} ${n.data.text || ''}`;
  if (n.type === 'concat') return `${title} ${n.data.extraText || ''}`;
  if (n.type === 'image') return `${title} ${n.data.filename || ''}`;
  return `${title} ${n.data.extraPrompt || ''} ${n.data.model || ''}`;
}

export function NodeSearchBar() {
  const { fitView } = useReactFlow();
  const searchOpen = useCanvasStore((s) => s.searchOpen);
  const setSearchOpen = useCanvasStore((s) => s.setSearchOpen);
  const nodes = useCanvasStore((s) => s.nodes);
  const onNodesChange = useCanvasStore((s) => s.onNodesChange);

  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (searchOpen) {
      setQuery('');
      setActiveIdx(0);
    }
  }, [searchOpen]);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return nodes;
    return nodes.filter((n) => nodeSearchText(n).toLowerCase().includes(q));
  }, [nodes, query]);

  if (!searchOpen) return null;

  const jumpToNode = (node: CanvasNode) => {
    onNodesChange(
      nodes.map((n) => ({
        id: n.id,
        type: 'select' as const,
        selected: n.id === node.id,
      }))
    );
    setSearchOpen(false);
    setTimeout(() => {
      void fitView({
        nodes: [{ id: node.id }],
        padding: 0.45,
        duration: 240,
        maxZoom: 1.15,
      });
    }, 20);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setSearchOpen(false);
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(Math.max(0, matches.length - 1), i + 1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(0, i - 1));
      return;
    }
    if (e.key === 'Enter' && matches[activeIdx]) {
      e.preventDefault();
      jumpToNode(matches[activeIdx]);
    }
  };

  return (
    <div className="nc-search-backdrop" onClick={() => setSearchOpen(false)}>
      <div className="nc-search-bar nc-glass" onClick={(e) => e.stopPropagation()}>
        <div className="nc-search-input-wrap">
          <Search size={14} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
          <input
            className="nc-search-input"
            autoFocus
            value={query}
            placeholder="搜索画布节点标题、提示词或模型名称..."
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={handleKeyDown}
          />
          <button
            type="button"
            className="nc-btn nc-btn-ghost nc-btn-icon"
            style={{ width: 24, height: 24 }}
            onClick={() => setSearchOpen(false)}
            aria-label="关闭搜索"
          >
            <X size={13} />
          </button>
        </div>

        <div className="nc-search-list">
          {matches.length === 0 ? (
            <div className="nc-muted" style={{ padding: '14px 10px', textAlign: 'center' }}>
              没有找到匹配的画布节点
            </div>
          ) : (
            matches.map((n, idx) => (
              <button
                key={n.id}
                type="button"
                className={`nc-search-item ${idx === activeIdx ? 'active' : ''}`}
                onClick={() => jumpToNode(n)}
              >
                <span className="nc-row" style={{ gap: 7, minWidth: 0 }}>
                  {n.type === 'generate' && (
                    <Sparkles size={13} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
                  )}
                  {n.type === 'image' && (
                    <ImageIcon size={13} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
                  )}
                  {n.type === 'prompt' && (
                    <Type size={13} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
                  )}
                  {n.type === 'concat' && (
                    <Merge size={13} style={{ color: 'var(--nc-text-muted)', flexShrink: 0 }} />
                  )}
                  <span
                    style={{
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontWeight: 500,
                    }}
                  >
                    {n.data?.title || n.id}
                  </span>
                </span>
                <span className="nc-pill" style={{ height: 20, fontSize: 11 }}>
                  {nodeTypeLabel(n.type)}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
