import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { FolderOpen, Loader2, Plus } from 'lucide-react';
import { desktopClient } from '../lib/desktop-client';
import { FOLDER_BACK_PATH, FOLDER_VIEWBOX_H, FOLDER_VIEWBOX_W } from './GlassFolderCard';
import { ImeInput, isImeEvent } from './ImeInputs';

function compactDirTail(dirPath: string): string {
  const clean = dirPath.replace(/[\\/]+$/, '');
  const parts = clean.split(/[\\/]/).filter(Boolean);
  if (parts.length === 0) return dirPath || '默认目录';
  return parts[parts.length - 1];
}

export interface FolderCreateCardProps {
  tone: 'light' | 'dark';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  existingNames: string[];
  /** Root-level custom base directory support (Electron picker). */
  allowPickBaseDir?: boolean;
  defaultBaseDir?: string;
  onSubmit: (
    name: string,
    baseDir?: string
  ) => Promise<{ ok: boolean; error?: string; createdPath?: string }>;
  onCreated?: (createdPath?: string) => void;
  label?: string;
  placeholder?: string;
}

export function FolderCreateCard({
  tone,
  open,
  onOpenChange,
  existingNames,
  allowPickBaseDir = false,
  defaultBaseDir = '',
  onSubmit,
  onCreated,
  label = '新建文件夹',
  placeholder = '输入文件夹名称',
}: FolderCreateCardProps) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const [name, setName] = useState('');
  const [baseDir, setBaseDir] = useState(defaultBaseDir);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const trimmed = name.trim();
  const isDuplicate =
    Boolean(trimmed) &&
    existingNames.some((n) => n.trim().toLowerCase() === trimmed.toLowerCase());
  const isSolid = Boolean(trimmed);

  // Sync default base dir when returning from idle
  useEffect(() => {
    if (!open) {
      setName('');
      setError(null);
      setBaseDir(defaultBaseDir);
    }
  }, [open, defaultBaseDir]);

  // Focus inline input once card expands into editing mode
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

  const handlePickDir = async () => {
    if (!desktopClient.isElectron || submitting) return;
    const picked = await desktopClient.pickDirectory({
      title: '选择文件夹保存位置',
      defaultPath: baseDir.trim() || defaultBaseDir || undefined,
    });
    if (picked) {
      setBaseDir(picked);
      if (error) setError(null);
      window.requestAnimationFrame(() => inputRef.current?.focus());
    }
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
      setError('当前位置已存在同名文件夹');
      inputRef.current?.focus();
      return;
    }
    setError(null);
    setSubmitting(true);
    const customDir =
      allowPickBaseDir && baseDir.trim() && baseDir.trim() !== defaultBaseDir.trim()
        ? baseDir.trim()
        : undefined;
    const res = await onSubmit(trimmed, customDir);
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

  const canPickDir = Boolean(allowPickBaseDir && desktopClient.isElectron);
  const usingCustomDir = Boolean(
    canPickDir && baseDir.trim() && baseDir.trim() !== defaultBaseDir.trim()
  );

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
          <svg
            className="mc-fold-back-svg mc-fold-create-svg"
            viewBox={`0 0 ${FOLDER_VIEWBOX_W} ${FOLDER_VIEWBOX_H}`}
            aria-hidden="true"
          >
            <path className="mc-fold-create-fill" d={FOLDER_BACK_PATH} />
            <path className="mc-fold-create-stroke" d={FOLDER_BACK_PATH} />
          </svg>

          {!open ? (
            <button
              ref={triggerRef}
              type="button"
              className="mc-fold-create-trigger"
              data-action="open-inline-create-folder"
              onClick={() => onOpenChange(true)}
            >
              <span className="mc-fold-create-title-row">
                <Plus size={15} strokeWidth={2} className="mc-fold-create-plus" />
                <span className="mc-fold-create-label">{label}</span>
              </span>
              <span className="mc-fold-create-hint">原地命名并创建</span>
            </button>
          ) : (
            <>
              <span className="mc-fold-create-top-hint" aria-hidden="true">
                输入名称后回车创建
              </span>
              {canPickDir && (
                <button
                  type="button"
                  className="mc-fold-create-dir-chip"
                  data-action="pick-inline-folder-dir"
                  title={baseDir.trim() || defaultBaseDir || '选择本地保存位置'}
                  onClick={() => void handlePickDir()}
                >
                  <FolderOpen size={11} strokeWidth={1.7} />
                  <span>{usingCustomDir ? compactDirTail(baseDir) : '默认目录'}</span>
                </button>
              )}

              <form
                className="mc-fold-create-front"
                onSubmit={(e) => void handleSubmit(e)}
                noValidate
              >
                <div className="mc-fold-create-field">
                  <ImeInput
                    ref={inputRef}
                    type="text"
                    className={`mc-fold-create-input ${isDuplicate || error ? 'is-invalid' : ''}`}
                    data-testid="inline-folder-name-input"
                    value={name}
                    disabled={submitting}
                    placeholder={placeholder}
                    aria-label="文件夹名称"
                    aria-invalid={Boolean(isDuplicate || error)}
                    onValueChange={(next) => {
                      setName(next);
                      if (error) setError(null);
                    }}
                    onKeyDown={handleInputKeyDown}
                  />
                  {(isDuplicate || error) && (
                    <span className="mc-fold-create-error" role="alert">
                      {error || '当前位置已存在同名文件夹'}
                    </span>
                  )}
                </div>

                <div className="mc-fold-create-btns">
                  <button
                    type="submit"
                    className={`mc-fold-create-submit ${isSolid && !isDuplicate ? 'is-ready' : ''}`}
                    data-action="confirm-inline-create-folder"
                    disabled={submitting || !trimmed || isDuplicate}
                  >
                    {submitting ? <Loader2 size={13} className="nc-spin" /> : '创建'}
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
        </div>
      </div>
    </div>
  );
}
