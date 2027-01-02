import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { Loader2, Plus } from 'lucide-react';
import { FOLDER_BACK_PATH, FOLDER_VIEWBOX_H, FOLDER_VIEWBOX_W } from './GlassFolderCard';
import { ImeInput, isImeEvent } from './ImeInputs';

export interface FolderCreateCardProps {
  tone: 'light' | 'dark';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingNames: string[];
  onSubmit: (name: string) => Promise<{ ok: boolean; error?: string; createdPath?: string }>;
  onCreated?: (createdPath?: string) => void;
  label?: string;
  placeholder?: string;
}

export function FolderCreateCard({
  tone,
  open,
  onOpenChange,
  existingNames,
  onSubmit,
  onCreated,
  label = '新建文件夹',
  placeholder = '文件夹名称',
}: FolderCreateCardProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = name.trim();
  const isDuplicate =
    Boolean(trimmed) &&
    existingNames.some((n) => n.trim().toLowerCase() === trimmed.toLowerCase());
  const isSolid = Boolean(trimmed);
  const errorMessage = error || (isDuplicate ? '已存在同名文件夹' : null);

  useEffect(() => {
    if (!open) {
      setName('');
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  // Collapse on outside click only when empty so user never loses typed text
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (submitting) return;
      const el = wrapRef.current;
      if (!el || el.contains(e.target as Node)) return;
      if (!name.trim()) {
        onOpenChange(false);
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, submitting, name, onOpenChange]);

  const handleCancel = () => {
    if (submitting) return;
    setName('');
    setError(null);
    onOpenChange(false);
    window.requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const handleSubmit = async (e?: FormEvent) => {
    e?.preventDefault();
    if (submitting) return;
    if (!trimmed) {
      setError('请输入文件夹名称');
      inputRef.current?.focus();
      return;
    }
    if (isDuplicate) {
      setError('已存在同名文件夹');
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setSubmitting(true);
    const res = await onSubmit(trimmed);
    setSubmitting(false);
    if (res.ok) {
      setName('');
      setError(null);
      onOpenChange(false);
      onCreated?.(res.createdPath);
    } else {
      setError(res.error || '新建文件夹失败');
      inputRef.current?.focus();
    }
  };

  const handleInputKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (isImeEvent(e)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      handleCancel();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      void handleSubmit();
    }
  };

  return (
    <div
      ref={wrapRef}
      className={`mc-fold-wrap mc-fold-create-wrap ${open ? 'is-editing' : 'is-idle'} ${
        isSolid ? 'is-solid' : ''
      }`}
      data-tone={tone}
      data-testid="folder-create-card"
    >
      <div className="mc-fold-card mc-fold-create-card" data-tone={tone}>
        <div className="mc-fold-visual">
          {/* Bottom SVG: neutral matte backplate fill + subtle solid edge once named */}
          <svg
            className="mc-fold-back-svg mc-fold-create-svg"
            viewBox={`0 0 ${FOLDER_VIEWBOX_W} ${FOLDER_VIEWBOX_H}`}
            aria-hidden="true"
          >
            <path className="mc-fold-create-fill" d={FOLDER_BACK_PATH} />
            <path className="mc-fold-create-solid-stroke" d={FOLDER_BACK_PATH} />
          </svg>

          {!open ? (
            <button
              ref={triggerRef}
              type="button"
              className="mc-fold-create-trigger"
              data-action="open-inline-create-folder"
              onClick={() => onOpenChange(true)}
            >
              <Plus size={18} strokeWidth={1.9} className="mc-fold-create-plus" />
              <span className="mc-fold-create-label">{label}</span>
            </button>
          ) : (
            <>
              {errorMessage && (
                <div className="mc-fold-create-error-float" role="alert">
                  {errorMessage}
                </div>
              )}

              <form
                className="mc-fold-create-front"
                onSubmit={(e) => void handleSubmit(e)}
                noValidate
              >
                <ImeInput
                  ref={inputRef}
                  type="text"
                  className={`mc-fold-create-input ${errorMessage ? 'is-invalid' : ''}`}
                  data-testid="inline-folder-name-input"
                  value={name}
                  disabled={submitting}
                  placeholder={placeholder}
                  aria-label="文件夹名称"
                  aria-invalid={Boolean(errorMessage)}
                  onValueChange={(next) => {
                    setName(next);
                    if (error) setError(null);
                  }}
                  onKeyDown={handleInputKeyDown}
                />

                <div className="mc-fold-create-btns">
                  <button
                    type="submit"
                    className={`mc-fold-create-submit ${isSolid && !isDuplicate ? 'is-ready' : ''}`}
                    data-action="confirm-inline-create-folder"
                    disabled={submitting || !trimmed || isDuplicate}
                  >
                    {submitting ? <Loader2 size={14} className="nc-spin" /> : '创建'}
                  </button>
                  <button
                    type="button"
                    className="mc-fold-create-cancel"
                    data-action="cancel-inline-create-folder"
                    disabled={submitting}
                    onClick={handleCancel}
                  >
                    取消
                  </button>
                </div>
              </form>
            </>
          )}

          {/* Top SVG: continuous dashed silhouette around the full folder when idle or unnamed */}
          <svg
            className="mc-fold-create-outline-svg"
            viewBox={`0 0 ${FOLDER_VIEWBOX_W} ${FOLDER_VIEWBOX_H}`}
            aria-hidden="true"
          >
            <path className="mc-fold-create-stroke" d={FOLDER_BACK_PATH} />
          </svg>
        </div>
      </div>
    </div>
  );
}
