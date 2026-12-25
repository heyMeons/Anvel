import { useEffect, useRef } from 'react';
import { Check, ChevronDown } from 'lucide-react';

export interface CornerOption<T extends string> {
  value: T;
  label: string;
}

interface NodeCornerDropdownProps<T extends string> {
  value: T;
  options: Array<CornerOption<T>>;
  onChange: (val: T) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Top-left smoky Liquid Glass dropdown tag for node cards.
 */
export function NodeCornerDropdown<T extends string>({
  value,
  options,
  onChange,
  open,
  onOpenChange,
}: NodeCornerDropdownProps<T>) {
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        onOpenChange(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (
        document.querySelector(
          '.nc-settings-backdrop, .nc-lightbox-backdrop, .nc-search-backdrop, .nc-shortcuts-backdrop'
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      onOpenChange(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open, onOpenChange]);

  const activeLabel = options.find((opt) => opt.value === value)?.label || options[0]?.label || '';

  return (
    <div
      ref={wrapRef}
      className="nc-corner-dropdown nodrag"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        className={`nc-corner-pill nc-glass ${open ? 'is-open' : ''}`}
        onClick={() => onOpenChange(!open)}
      >
        <span>{activeLabel}</span>
        <ChevronDown
          size={11}
          style={{
            flexShrink: 0,
            opacity: 0.78,
            transform: open ? 'rotate(180deg)' : undefined,
            transition: 'transform 0.15s ease',
          }}
        />
      </button>

      {open && (
        <div className="nc-corner-menu nc-glass">
          {options.map((opt) => {
            const isActive = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                className={`nc-corner-menu-item ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  onOpenChange(false);
                }}
              >
                <span>{opt.label}</span>
                {isActive && <Check size={11} style={{ flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
