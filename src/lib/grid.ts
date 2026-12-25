import { useEffect, useState, type RefObject } from 'react';

export const GRID_SIZE = 20;
export const GRID_MAJOR_SIZE = 100;
export const NODE_WIDTH = 360;
export const EMPTY_MEDIA_HEIGHT = 240;

export function snapCoord(value: number, grid = GRID_SIZE): number {
  return Math.round(value / grid) * grid;
}

export function snapPosition(pos: { x: number; y: number }, grid = GRID_SIZE): { x: number; y: number } {
  return {
    x: snapCoord(pos.x, grid),
    y: snapCoord(pos.y, grid),
  };
}

/**
 * Snap inner content height (plus 2px board top/bottom borders) up to the next
 * multiple of GRID_SIZE (with -0.5px tolerance so exact multiples never overshoot).
 */
export function snapHeightToGrid(contentHeight: number, minHeight = 80, grid = GRID_SIZE): number {
  return Math.max(minHeight, Math.ceil((contentHeight + 2 - 0.5) / grid) * grid);
}

/**
 * Observe an untransformed inner wrapper element via offsetHeight and return
 * an outer card height locked to exact GRID_SIZE multiples regardless of zoom.
 */
export function useGridSnappedHeight(
  contentRef: RefObject<HTMLElement | null>,
  minHeight = 80,
  enabled = true
): number {
  const [snappedHeight, setSnappedHeight] = useState<number>(minHeight);

  useEffect(() => {
    const el = contentRef.current;
    if (!enabled || !el) {
      setSnappedHeight(minHeight);
      return;
    }

    const update = () => {
      const h = el.offsetHeight;
      if (h <= 0) return;
      const next = snapHeightToGrid(h, minHeight, GRID_SIZE);
      setSnappedHeight((prev) => (prev === next ? prev : next));
    };

    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [contentRef, minHeight, enabled]);

  return snappedHeight;
}
