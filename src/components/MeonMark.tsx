import anvelEmblemUrl from '../assets/anvel-emblem.png';
import anvelIconUrl from '../assets/anvel-icon-128.png';

export interface AnvelMarkProps {
  size?: number;
  className?: string;
  /** 'badge' renders the dark squircle app icon (ideal for small headers in dark/light themes); 'emblem' renders the floating transparent iridescent mark. */
  variant?: 'badge' | 'emblem';
}

export function AnvelMark({ size = 24, className, variant = 'badge' }: AnvelMarkProps) {
  const src = variant === 'emblem' ? anvelEmblemUrl : anvelIconUrl;
  return (
    <img
      src={src}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      draggable={false}
      className={className}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        display: 'block',
        flexShrink: 0,
        userSelect: 'none',
      }}
    />
  );
}

/** Backwards-compatible alias for AnvelMark. */
export const MeonMark = AnvelMark;
