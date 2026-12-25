import type { CSSProperties } from 'react';
import type { ProviderId } from '../types';

export type ModelBrand = 'gemini' | 'claude' | 'openai' | 'antigravity' | 'generic';

export function resolveModelBrand(options: {
  model?: string | null;
  provider?: ProviderId | string | null;
  preferProvider?: boolean;
}): ModelBrand {
  const model = String(options.model || '').trim().toLowerCase();
  const provider = String(options.provider || '').trim().toLowerCase();

  if (!options.preferProvider && model) {
    if (/claude|opus|sonnet|haiku/.test(model)) return 'claude';
    if (/gpt|codex|^o[134](?:[-.\s]|$)/.test(model)) return 'openai';
    if (/gemini|orchestrator|nano.?banana|neon|carbon|hydrogen|helium/.test(model)) {
      return 'gemini';
    }
  }

  if (provider === 'antigravity-cli' || provider === 'agy') return 'antigravity';
  if (provider === 'codex-cli' || provider === 'codex' || provider === 'openai') return 'openai';
  if (provider === 'claude-cli' || provider === 'claude') return 'claude';
  if (provider === 'gemini-cli' || provider === 'gemini') return 'gemini';

  if (model) {
    if (/claude|opus|sonnet|haiku/.test(model)) return 'claude';
    if (/gpt|codex|^o[134](?:[-.\s]|$)/.test(model)) return 'openai';
    if (/gemini|orchestrator|nano.?banana|neon|carbon|hydrogen|helium/.test(model)) {
      return 'gemini';
    }
  }
  return 'generic';
}

interface ModelBrandIconProps {
  model?: string | null;
  provider?: ProviderId | string | null;
  preferProvider?: boolean;
  size?: number;
  className?: string;
  style?: CSSProperties;
}

export function ModelBrandIcon({
  model,
  provider,
  preferProvider = false,
  size = 14,
  className,
  style,
}: ModelBrandIconProps) {
  const brand = resolveModelBrand({ model, provider, preferProvider });
  const shared = {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    'aria-hidden': true as const,
    className,
    style: { flexShrink: 0, display: 'block', ...style },
  };

  if (brand === 'gemini') {
    // Classic Gemini concave 4-point star silhouette
    return (
      <svg {...shared}>
        <path
          d="M12 2C12.75 7.55 16.45 11.25 22 12C16.45 12.75 12.75 16.45 12 22C11.25 16.45 7.55 12.75 2 12C7.55 11.25 11.25 7.55 12 2Z"
          fill="currentColor"
        />
      </svg>
    );
  }

  if (brand === 'antigravity') {
    // Antigravity rising A-apex silhouette above a floating gravity arc
    return (
      <svg {...shared}>
        <path
          d="M12 2.8L4.5 18.6H8.1L12 10.1L15.9 18.6H19.5L12 2.8Z"
          fill="currentColor"
        />
        <path
          d="M7.6 18.9C9.1 17.3 10.6 16.5 12 16.5C13.4 16.5 14.9 17.3 16.4 18.9"
          stroke="currentColor"
          strokeWidth="2.1"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (brand === 'claude') {
    // Claude / Anthropic geometric 8-ray sunburst silhouette
    return (
      <svg {...shared}>
        <g stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
          <line x1="12" y1="2.8" x2="12" y2="21.2" />
          <line x1="2.8" y1="12" x2="21.2" y2="12" />
          <line x1="5.5" y1="5.5" x2="18.5" y2="18.5" />
          <line x1="18.5" y1="5.5" x2="5.5" y2="18.5" />
        </g>
        <circle cx="12" cy="12" r="2.6" fill="currentColor" />
      </svg>
    );
  }

  if (brand === 'openai') {
    // OpenAI / Codex hexagonal orbital knot silhouette
    return (
      <svg {...shared}>
        <path
          d="M12 3.2L18.9 7.2V15.2L12 19.2L5.1 15.2V7.2L12 3.2Z"
          stroke="currentColor"
          strokeWidth="1.9"
          strokeLinejoin="round"
        />
        <path
          d="M12 3.2V12M18.9 7.2L12 12M18.9 15.2L12 12M12 19.2V12M5.1 15.2L12 12M5.1 7.2L12 12"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.72"
        />
        <circle cx="12" cy="12" r="2.3" fill="currentColor" />
      </svg>
    );
  }

  // Fallback minimal 4-dot grid icon
  return (
    <svg {...shared}>
      <circle cx="8" cy="8" r="2.2" fill="currentColor" />
      <circle cx="16" cy="8" r="2.2" fill="currentColor" />
      <circle cx="8" cy="16" r="2.2" fill="currentColor" />
      <circle cx="16" cy="16" r="2.2" fill="currentColor" />
    </svg>
  );
}
