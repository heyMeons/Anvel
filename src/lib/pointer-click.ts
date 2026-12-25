import { useRef, type MouseEvent, type PointerEvent } from 'react';

/**
 * Distinguishes an intentional click from the release of a canvas node drag,
 * allowing elements without `nodrag` to remain both draggable and clickable.
 */
export function useClickVsDrag(thresholdPx = 5) {
  const downPos = useRef<{ x: number; y: number } | null>(null);

  const onPointerDown = (e: PointerEvent<HTMLElement>) => {
    downPos.current = { x: e.clientX, y: e.clientY };
  };

  const isPureClick = (e: MouseEvent<HTMLElement>): boolean => {
    const start = downPos.current;
    downPos.current = null;
    if (!start) return true;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    return dx * dx + dy * dy <= thresholdPx * thresholdPx;
  };

  return { onPointerDown, isPureClick };
}
