import { useStore } from '@xyflow/react';
import type { AlignmentGuide } from '../lib/alignment';

interface AlignmentGuidesProps {
  guides: AlignmentGuide[];
}

export function AlignmentGuides({ guides }: AlignmentGuidesProps) {
  const [tx, ty, zoom] = useStore((s) => s.transform);

  if (guides.length === 0) return null;

  return (
    <svg className="nc-alignment-guides" aria-hidden="true">
      {guides.map((g, idx) => {
        if (g.orientation === 'horizontal') {
          const sy = g.pos * zoom + ty;
          const sx1 = g.start * zoom + tx - 12;
          const sx2 = g.end * zoom + tx + 12;
          const badgeText = g.gap ? String(g.gap.value) : null;
          const badgeW = badgeText ? badgeText.length * 6.5 + 10 : 0;
          const badgeX = g.gap ? ((g.gap.start + g.gap.end) / 2) * zoom + tx : 0;

          return (
            <g key={`h-${g.pos}-${idx}`}>
              <line
                x1={sx1}
                y1={sy}
                x2={sx2}
                y2={sy}
                className={`nc-alignment-guide-line ${g.kind === 'center' ? 'is-center' : ''}`}
              />
              {g.anchors.map((ax, aIdx) => (
                <circle
                  key={`ha-${aIdx}`}
                  cx={ax * zoom + tx}
                  cy={sy}
                  r={2.2}
                  className="nc-alignment-anchor"
                />
              ))}
              {badgeText && (
                <g transform={`translate(${badgeX}, ${sy - 14})`}>
                  <rect
                    x={-badgeW / 2}
                    y={-8}
                    width={badgeW}
                    height={16}
                    rx={4}
                    className="nc-alignment-badge-bg"
                  />
                  <text y={3.5} textAnchor="middle" className="nc-alignment-badge-text">
                    {badgeText}
                  </text>
                </g>
              )}
            </g>
          );
        }

        const sx = g.pos * zoom + tx;
        const sy1 = g.start * zoom + ty - 12;
        const sy2 = g.end * zoom + ty + 12;
        const badgeText = g.gap ? String(g.gap.value) : null;
        const badgeW = badgeText ? badgeText.length * 6.5 + 10 : 0;
        const badgeY = g.gap ? ((g.gap.start + g.gap.end) / 2) * zoom + ty : 0;

        return (
          <g key={`v-${g.pos}-${idx}`}>
            <line
              x1={sx}
              y1={sy1}
              x2={sx}
              y2={sy2}
              className={`nc-alignment-guide-line ${g.kind === 'center' ? 'is-center' : ''}`}
            />
            {g.anchors.map((ay, aIdx) => (
              <circle
                key={`va-${aIdx}`}
                cx={sx}
                cy={ay * zoom + ty}
                r={2.2}
                className="nc-alignment-anchor"
              />
            ))}
            {badgeText && (
              <g transform={`translate(${sx + badgeW / 2 + 8}, ${badgeY})`}>
                <rect
                  x={-badgeW / 2}
                  y={-8}
                  width={badgeW}
                  height={16}
                  rx={4}
                  className="nc-alignment-badge-bg"
                />
                <text y={3.5} textAnchor="middle" className="nc-alignment-badge-text">
                  {badgeText}
                </text>
              </g>
            )}
          </g>
        );
      })}
    </svg>
  );
}
