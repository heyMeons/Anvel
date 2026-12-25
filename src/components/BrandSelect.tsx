import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { ProviderId } from '../types';
import { ModelBrandIcon } from './ModelBrandIcon';

export interface BrandSelectOption {
  value: string;
  label: string;
  model?: string | null;
  provider?: ProviderId | string | null;
  preferProvider?: boolean;
}

interface BrandSelectProps {
  value: string;
  options: BrandSelectOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  compact?: boolean;
  triggerModel?: string | null;
  triggerProvider?: ProviderId | string | null;
  triggerPreferProvider?: boolean;
}

export function BrandSelect({
  value,
  options,
  onChange,
  ariaLabel,
  compact = false,
  triggerModel,
  triggerProvider,
  triggerPreferProvider = false,
}: BrandSelectProps) {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const selected = options.find((o) => o.value === value) || options[0] || null;

  useLayoutEffect(() => {
    if (!open || !wrapRef.current) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const spaceBelow = window.innerHeight - rect.bottom;
    setOpenUpward(spaceBelow < 220 && rect.top > spaceBelow);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [open]);

  const iconSize = compact ? 12 : 13;

  return (
    <div ref={wrapRef} className={`mc-brand-select ${compact ? 'is-compact' : ''}`}>
      <button
        type="button"
        role="combobox"
        aria-label={ariaLabel}
        aria-expanded={open}
        aria-haspopup="listbox"
        className={`mc-brand-select-trigger ${open ? 'is-open' : ''}`}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="mc-brand-select-left">
          <ModelBrandIcon
            model={triggerModel !== undefined ? triggerModel : selected?.model}
            provider={triggerProvider !== undefined ? triggerProvider : selected?.provider}
            preferProvider={triggerPreferProvider || Boolean(selected?.preferProvider)}
            size={iconSize}
          />
          <span className="mc-brand-select-label">{selected?.label || ''}</span>
        </span>
        <ChevronDown
          size={iconSize}
          className={`mc-brand-select-arrow ${open ? 'is-open' : ''}`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label={ariaLabel}
          className={`mc-brand-select-menu nc-glass ${openUpward ? 'is-upward' : ''}`}
        >
          {options.map((opt) => {
            const isActive = opt.value === value;
            return (
              <button
                key={opt.value}
                type="button"
                role="option"
                aria-selected={isActive}
                className={`mc-brand-select-opt ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
              >
                <span className="mc-brand-select-opt-left">
                  <ModelBrandIcon
                    model={opt.model}
                    provider={opt.provider}
                    preferProvider={Boolean(opt.preferProvider)}
                    size={iconSize}
                  />
                  <span className="mc-brand-select-label">{opt.label}</span>
                </span>
                {isActive && <Check size={12} style={{ flexShrink: 0 }} />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
