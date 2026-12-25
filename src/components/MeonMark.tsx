interface MeonMarkProps {
  size?: number;
  className?: string;
}

export function MeonMark({ size = 24, className }: MeonMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 1024 1024"
      width={size}
      height={size}
      className={className}
      aria-hidden="true"
    >
      <rect x="64" y="64" width="896" height="896" rx="200" ry="200" fill="currentColor" fillOpacity="0.1" />
      <rect
        x="72"
        y="72"
        width="880"
        height="880"
        rx="192"
        ry="192"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="22"
      />
      <path
        d="M288 716 L288 316 L512 540 L736 316 L736 716"
        stroke="currentColor"
        strokeWidth="72"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="none"
      />
      <circle cx="288" cy="716" r="68" fill="currentColor" />
      <circle cx="288" cy="316" r="68" fill="currentColor" />
      <circle cx="512" cy="540" r="68" fill="currentColor" />
      <circle cx="736" cy="316" r="68" fill="currentColor" />
      <circle cx="736" cy="716" r="68" fill="currentColor" />
      <circle cx="288" cy="716" r="26" fill="var(--nc-canvas-bg)" />
      <circle cx="288" cy="316" r="26" fill="var(--nc-canvas-bg)" />
      <circle cx="512" cy="540" r="26" fill="var(--nc-canvas-bg)" />
      <circle cx="736" cy="316" r="26" fill="var(--nc-canvas-bg)" />
      <circle cx="736" cy="716" r="26" fill="var(--nc-canvas-bg)" />
    </svg>
  );
}
