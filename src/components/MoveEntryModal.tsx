import { useEffect, useMemo, useState } from 'react';
import { Check, Folder, FolderInput, Home, Loader2, X } from 'lucide-react';
import { buildMoveTargetOptions } from '../lib/entry-dnd';
import { useCanvasStore } from '../store/canvas-store';

export interface MoveEntryModalProps {
  source: {
    path: string;
    name: string;
    kind: 'folder' | 'board';
  };
  onClose: () => void;
}

export function MoveEntryModal({ source, onClose }: MoveEntryModalProps) {
  const workspaceTree = useCanvasStore((s) => s.workspaceTree);
  const fetchWorkspaceTree = useCanvasStore((s) => s.fetchWorkspaceTree);
  const moveEntry = useCanvasStore((s) => s.moveEntry);

  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    void fetchWorkspaceTree();
  }, [fetchWorkspaceTree]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose, submitting]);

  const options = useMemo(
    () => buildMoveTargetOptions(workspaceTree, source),
    [workspaceTree, source]
  );

  const handleConfirm = async () => {
    if (selectedPath === null || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      const res = await moveEntry(source.path, selectedPath);
      if (res.ok) {
        onClose();
      } else {
        setError(res.error || '移动失败');
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="nc-lightbox-backdrop"
      onClick={() => {
        if (!submitting) onClose();
      }}
    >
      <div
        className="nc-lightbox-card nc-glass mc-modal-card mc-move-modal"
        role="dialog"
        aria-label={`移动${source.kind === 'board' ? '画板' : '文件夹'}`}
        data-testid="move-entry-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="nc-row-between">
          <strong className="mc-move-modal-title">
            <FolderInput size={14} />
            <span>
              移动{source.kind === 'board' ? '画板' : '文件夹'}「{source.name}」
            </span>
          </strong>
          <button
            type="button"
            className="nc-tool-btn"
            disabled={submitting}
            onClick={onClose}
            aria-label="关闭"
          >
            <X size={14} />
          </button>
        </div>

        <div className="mc-move-target-list" role="listbox" aria-label="选择目标文件夹">
          {options.map((opt) => {
            const isSelected = selectedPath === opt.path;
            return (
              <button
                key={opt.path || '__root__'}
                type="button"
                role="option"
                aria-selected={isSelected}
                disabled={opt.disabled || submitting}
                className={`mc-move-target-row ${isSelected ? 'is-selected' : ''} ${
                  opt.disabled ? 'is-disabled' : ''
                }`}
                style={{ paddingLeft: 10 + opt.depth * 16 }}
                data-move-target={opt.path || '__root__'}
                onClick={() => {
                  setSelectedPath(opt.path);
                  if (error) setError(null);
                }}
                onDoubleClick={() => {
                  if (!opt.disabled && !submitting) {
                    setSelectedPath(opt.path);
                    setError(null);
                    setSubmitting(true);
                    void moveEntry(source.path, opt.path).then((res) => {
                      setSubmitting(false);
                      if (res.ok) onClose();
                      else setError(res.error || '移动失败');
                    });
                  }
                }}
              >
                <span className="mc-move-target-icon" aria-hidden="true">
                  {opt.path === '' ? <Home size={13.5} /> : <Folder size={13.5} />}
                </span>
                <span className="mc-move-target-name">{opt.name}</span>
                {opt.reason ? (
                  <span className="mc-move-target-reason">{opt.reason}</span>
                ) : isSelected ? (
                  <Check size={13} className="mc-move-target-check" />
                ) : null}
              </button>
            );
          })}
        </div>

        {error && (
          <div className="mc-modal-error" role="alert">
            {error}
          </div>
        )}

        <div className="nc-row-between" style={{ justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="nc-btn" disabled={submitting} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="nc-btn nc-btn-cta"
            disabled={selectedPath === null || submitting}
            onClick={() => void handleConfirm()}
          >
            {submitting ? <Loader2 size={13} className="nc-spin" /> : <Check size={13} />}
            移入此处
          </button>
        </div>
      </div>
    </div>
  );
}
