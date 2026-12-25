import { X } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';

interface ShortcutItem {
  label: string;
  keys: string[];
}

const SHORTCUT_COLUMNS: Array<{ title: string; items: ShortcutItem[] }> = [
  {
    title: '创作',
    items: [
      { label: '添加图片', keys: ['Tab'] },
      { label: '多图聚合连线', keys: ['⌘', 'L'] },
      { label: '复制节点和连线', keys: ['⌘', 'D'] },
      { label: '节点拖动复制', keys: ['Option', '拖动'] },
      { label: '触发生成', keys: ['⌘', 'Enter'] },
    ],
  },
  {
    title: '缩放',
    items: [
      { label: '放大', keys: ['⌘', '+'] },
      { label: '缩小', keys: ['⌘', '-'] },
      { label: '适应画布', keys: ['⌘', '0'] },
      { label: '触控板', keys: ['双指捏合'] },
      { label: '鼠标', keys: ['⌘', '滚轮'] },
    ],
  },
  {
    title: '移动画布',
    items: [
      { label: '临时抓手', keys: ['Space', '拖动'] },
      { label: '触控板', keys: ['双指滑动'] },
      { label: '鼠标', keys: ['中键拖动'] },
      { label: '选择指针', keys: ['V'] },
      { label: '抓手工具', keys: ['H'] },
      { label: '整理画布', keys: ['⌥', '⇧', 'F'] },
    ],
  },
  {
    title: '其他',
    items: [
      { label: '撤销', keys: ['⌘', 'Z'] },
      { label: '重做', keys: ['⌘', '⇧', 'Z'] },
      { label: '画布节点搜索', keys: ['⌘', 'F'] },
      { label: '切换全屏', keys: ['F11'] },
      { label: '删除选中', keys: ['⌫'] },
    ],
  },
];

export function ShortcutsModal() {
  const shortcutsOpen = useCanvasStore((s) => s.shortcutsOpen);
  const setShortcutsOpen = useCanvasStore((s) => s.setShortcutsOpen);

  if (!shortcutsOpen) return null;

  return (
    <div className="nc-shortcuts-backdrop" onClick={() => setShortcutsOpen(false)}>
      <div
        className="nc-shortcuts-modal nc-glass"
        role="dialog"
        aria-label="快捷键指南"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nc-shortcuts-head">
          <span className="nc-shortcuts-title">画布快捷键（Win 下 ⌘ 请用 Ctrl，⌥ 请用 Alt）</span>
          <button
            type="button"
            className="nc-btn nc-btn-ghost nc-btn-icon"
            title="关闭 (Esc)"
            onClick={() => setShortcutsOpen(false)}
          >
            <X size={14} />
          </button>
        </div>

        <div className="nc-shortcuts-grid">
          {SHORTCUT_COLUMNS.map((col) => (
            <div key={col.title} className="nc-shortcuts-col">
              <div className="nc-shortcuts-col-title">{col.title}</div>
              {col.items.map((item) => (
                <div key={item.label} className="nc-shortcuts-row">
                  <span>{item.label}</span>
                  <span className="nc-kbd-group">
                    {item.keys.map((k, idx) => (
                      <kbd key={`${item.label}-${idx}`} className="nc-kbd">
                        {k}
                      </kbd>
                    ))}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
