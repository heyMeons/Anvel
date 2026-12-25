import { useEffect, useRef, useState } from 'react';
import { BaseEdge, EdgeLabelRenderer, Position, getBezierPath, type EdgeProps } from '@xyflow/react';
import { Scissors } from 'lucide-react';
import { useCanvasStore } from '../store/canvas-store';

function hashEdgeId(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) {
    h = (h * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(h);
}

export function TypedEdge({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  sourceHandleId,
  targetHandleId,
  target,
  selected,
}: EdgeProps) {
  const jobs = useCanvasStore((s) => s.jobs);
  const removeEdges = useCanvasStore((s) => s.removeEdges);
  const [hovered, setHovered] = useState(false);
  const leaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Small grace period so the pointer can travel from the wire onto the scissors button
  const enter = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    setHovered(true);
  };
  const leave = () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
    leaveTimer.current = setTimeout(() => setHovered(false), 160);
  };
  useEffect(() => () => {
    if (leaveTimer.current) clearTimeout(leaveTimer.current);
  }, []);

  // Pull endpoints inward by 12px (half of 24px border-straddling handle) so edges
  // attach flush to the card border when `+` is hidden and meet `+` cleanly when visible.
  const sx =
    sourcePosition === Position.Right
      ? sourceX - 12
      : sourcePosition === Position.Left
        ? sourceX + 12
        : sourceX;
  const tx =
    targetPosition === Position.Left
      ? targetX + 12
      : targetPosition === Position.Right
        ? targetX - 12
        : targetX;

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX: sx,
    sourceY,
    sourcePosition,
    targetX: tx,
    targetY,
    targetPosition,
  });

  const isPrompt =
    String(sourceHandleId || '').startsWith('prompt') ||
    String(targetHandleId || '').startsWith('prompt');

  const isTargetRunning = Object.values(jobs).some(
    (j) =>
      j.nodeId === target &&
      (j.status === 'running' || j.status === 'queued' || j.status === 'awaiting_agent')
  );

  const strokeColor = isPrompt ? 'var(--nc-prompt-tint)' : 'var(--nc-image-tint)';
  const safeId = id.replace(/[^a-zA-Z0-9_-]/g, '_');
  const gradId = `nc-edge-grad-${safeId}`;
  const wireMaskId = `nc-edge-wire-mask-${safeId}`;
  const haloMaskId = `nc-edge-halo-mask-${safeId}`;

  const minX = Math.min(sx, tx) - 90;
  const minY = Math.min(sourceY, targetY) - 90;
  const maskW = Math.abs(tx - sx) + 180;
  const maskH = Math.abs(targetY - sourceY) + 180;

  const dur = isTargetRunning ? '1.4s' : '3.6s';
  const begin = `-${((hashEdgeId(id) % 36) * 0.1).toFixed(2)}s`;

  return (
    <g onMouseEnter={enter} onMouseLeave={leave}>
      <defs>
        <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopOpacity="0" style={{ stopColor: 'var(--nc-edge-glow)' }} />
          <stop offset="42%" stopOpacity="0.14" style={{ stopColor: 'var(--nc-edge-glow)' }} />
          <stop offset="74%" stopOpacity="0.56" style={{ stopColor: 'var(--nc-edge-glow)' }} />
          <stop offset="90%" stopOpacity="0.24" style={{ stopColor: 'var(--nc-edge-glow)' }} />
          <stop offset="100%" stopOpacity="0" style={{ stopColor: 'var(--nc-edge-glow)' }} />
        </linearGradient>

        <mask
          id={wireMaskId}
          maskUnits="userSpaceOnUse"
          x={minX}
          y={minY}
          width={maskW}
          height={maskH}
        >
          <path
            d={edgePath}
            fill="none"
            stroke="#ffffff"
            strokeWidth={selected ? 2.3 : 1.7}
            strokeLinecap="round"
          />
        </mask>

        <mask
          id={haloMaskId}
          maskUnits="userSpaceOnUse"
          x={minX}
          y={minY}
          width={maskW}
          height={maskH}
        >
          <path
            d={edgePath}
            fill="none"
            stroke="#ffffff"
            strokeWidth={selected ? 7 : 5.5}
            strokeLinecap="round"
          />
        </mask>
      </defs>

      <BaseEdge
        id={id}
        path={edgePath}
        interactionWidth={22}
        style={{
          stroke: strokeColor,
          strokeWidth: selected || hovered ? 2 : 1.35,
          opacity: selected || hovered ? 0.88 : 0.44,
        }}
      />

      {(hovered || selected) && (
        <EdgeLabelRenderer>
          <div
            className="nc-edge-cut nodrag nopan"
            style={{ transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)` }}
            onMouseEnter={enter}
            onMouseLeave={leave}
          >
            <button
              type="button"
              className="nc-edge-cut-btn"
              aria-label="剪断这条连线"
              title="剪断连线（移除这项入参）"
              data-action="cut-edge"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                removeEdges([id]);
              }}
            >
              <Scissors size={12} />
            </button>
          </div>
        </EdgeLabelRenderer>
      )}

      {/* Soft atmospheric bloom strictly masked along the Bezier curve */}
      <g
        mask={`url(#${haloMaskId})`}
        className="nc-edge-bloom"
        style={{ opacity: isTargetRunning ? 0.34 : selected ? 0.28 : 0.18 }}
      >
        <rect x="-64" y="-12" width="76" height="24" fill={`url(#${gradId})`}>
          <animateMotion
            path={edgePath}
            rotate="auto"
            calcMode="spline"
            keyTimes="0;1"
            keySplines="0.35 0 0.65 1"
            dur={dur}
            begin={begin}
            repeatCount="indefinite"
          />
          <animate
            attributeName="opacity"
            values="0;1;1;0"
            keyTimes="0;0.16;0.82;1"
            dur={dur}
            begin={begin}
            repeatCount="indefinite"
          />
        </rect>
      </g>

      {/* Silky feathered core shimmer strictly following source -> target */}
      <g
        mask={`url(#${wireMaskId})`}
        className="nc-edge-shimmer"
        style={{ opacity: isTargetRunning ? 0.92 : selected ? 0.85 : 0.64 }}
      >
        <rect x="-58" y="-10" width="70" height="20" fill={`url(#${gradId})`}>
          <animateMotion
            path={edgePath}
            rotate="auto"
            calcMode="spline"
            keyTimes="0;1"
            keySplines="0.35 0 0.65 1"
            dur={dur}
            begin={begin}
            repeatCount="indefinite"
          />
          <animate
            attributeName="opacity"
            values="0;1;1;0"
            keyTimes="0;0.16;0.82;1"
            dur={dur}
            begin={begin}
            repeatCount="indefinite"
          />
        </rect>
      </g>
    </g>
  );
}
