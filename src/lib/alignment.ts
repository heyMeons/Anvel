export interface NodeRect {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface AlignmentGap {
  start: number;
  end: number;
  value: number;
}

export interface AlignmentGuide {
  orientation: 'horizontal' | 'vertical';
  pos: number;
  start: number;
  end: number;
  kind: 'edge' | 'center';
  anchors: number[];
  gap?: AlignmentGap;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: AlignmentGuide[];
}

interface AxisCandidate {
  coord: number;
  dist: number;
  kind: 'edge' | 'center';
}

function dedupeNumbers(nums: number[], eps = 0.5): number[] {
  const sorted = [...nums].sort((a, b) => a - b);
  const out: number[] = [];
  for (const n of sorted) {
    if (out.length === 0 || Math.abs(n - out[out.length - 1]) > eps) {
      out.push(n);
    }
  }
  return out;
}

function findNearestGap(
  dragStart: number,
  dragEnd: number,
  siblings: Array<{ start: number; end: number }>
): AlignmentGap | undefined {
  let best: AlignmentGap | undefined;
  for (const sib of siblings) {
    if (sib.end <= dragStart) {
      const val = Math.round(dragStart - sib.end);
      if (val >= 16 && (!best || val < best.value)) {
        best = { start: sib.end, end: dragStart, value: val };
      }
    } else if (sib.start >= dragEnd) {
      const val = Math.round(sib.start - dragEnd);
      if (val >= 16 && (!best || val < best.value)) {
        best = { start: dragEnd, end: sib.start, value: val };
      }
    }
  }
  return best;
}

/**
 * Magnetically snap a dragged rect to sibling edge/center alignments within
 * `threshold` (falling back to `grid` spacing on free axes), and produce screen
 * guide segments + distance badges for all matched alignments.
 */
export function computeSmartSnap(
  draggingRect: NodeRect,
  siblingRects: NodeRect[],
  options: { grid?: number; threshold?: number } = {}
): SnapResult {
  const grid = options.grid ?? 20;
  const threshold = options.threshold ?? 8;

  const pickBest = (candidates: AxisCandidate[]): AxisCandidate | null => {
    let best: AxisCandidate | null = null;
    let bestScore = Infinity;
    for (const c of candidates) {
      if (c.dist > threshold) continue;
      const score = c.dist + (c.kind === 'center' ? 0.5 : 0);
      if (score < bestScore) {
        bestScore = score;
        best = c;
      }
    }
    return best;
  };

  const xCandidates: AxisCandidate[] = [];
  const yCandidates: AxisCandidate[] = [];

  for (const s of siblingRects) {
    const sLeft = s.x;
    const sRight = s.x + s.width;
    const sMidX = s.x + s.width / 2;
    const dW = draggingRect.width;

    xCandidates.push(
      { coord: sLeft, dist: Math.abs(draggingRect.x - sLeft), kind: 'edge' },
      { coord: sRight, dist: Math.abs(draggingRect.x - sRight), kind: 'edge' },
      { coord: sLeft - dW, dist: Math.abs(draggingRect.x + dW - sLeft), kind: 'edge' },
      { coord: sRight - dW, dist: Math.abs(draggingRect.x + dW - sRight), kind: 'edge' },
      { coord: sMidX - dW / 2, dist: Math.abs(draggingRect.x + dW / 2 - sMidX), kind: 'center' }
    );

    const sTop = s.y;
    const sBottom = s.y + s.height;
    const sMidY = s.y + s.height / 2;
    const dH = draggingRect.height;

    yCandidates.push(
      { coord: sTop, dist: Math.abs(draggingRect.y - sTop), kind: 'edge' },
      { coord: sBottom, dist: Math.abs(draggingRect.y - sBottom), kind: 'edge' },
      { coord: sTop - dH, dist: Math.abs(draggingRect.y + dH - sTop), kind: 'edge' },
      { coord: sBottom - dH, dist: Math.abs(draggingRect.y + dH - sBottom), kind: 'edge' },
      { coord: sMidY - dH / 2, dist: Math.abs(draggingRect.y + dH / 2 - sMidY), kind: 'center' }
    );
  }

  const bestX = pickBest(xCandidates);
  const bestY = pickBest(yCandidates);

  const snappedX = bestX ? bestX.coord : Math.round(draggingRect.x / grid) * grid;
  const snappedY = bestY ? bestY.coord : Math.round(draggingRect.y / grid) * grid;

  const finalLeft = snappedX;
  const finalRight = snappedX + draggingRect.width;
  const finalMidX = snappedX + draggingRect.width / 2;
  const finalTop = snappedY;
  const finalBottom = snappedY + draggingRect.height;
  const finalMidY = snappedY + draggingRect.height / 2;

  const guides: AlignmentGuide[] = [];
  const tol = 0.5;

  // Collect horizontal alignment lines (matching Y values)
  const yTargets: Array<{ pos: number; kind: 'edge' | 'center' }> = [
    { pos: finalTop, kind: 'edge' },
    { pos: finalBottom, kind: 'edge' },
    { pos: finalMidY, kind: 'center' },
  ];
  const seenH = new Set<number>();
  for (const yt of yTargets) {
    const key = Math.round(yt.pos * 2);
    if (seenH.has(key)) continue;

    const matchedSibs: Array<{ sib: NodeRect; kind: 'edge' | 'center' }> = [];
    for (const s of siblingRects) {
      const sTop = s.y;
      const sBottom = s.y + s.height;
      const sMidY = s.y + s.height / 2;
      if (
        Math.abs(sTop - yt.pos) <= tol ||
        Math.abs(sBottom - yt.pos) <= tol
      ) {
        matchedSibs.push({ sib: s, kind: yt.kind === 'edge' ? 'edge' : 'center' });
      } else if (Math.abs(sMidY - yt.pos) <= tol) {
        matchedSibs.push({ sib: s, kind: 'center' });
      }
    }

    if (matchedSibs.length > 0) {
      seenH.add(key);
      const kind: 'edge' | 'center' =
        yt.kind === 'edge' && matchedSibs.some((m) => m.kind === 'edge') ? 'edge' : 'center';
      const spans = [
        { start: finalLeft, end: finalRight },
        ...matchedSibs.map((m) => ({ start: m.sib.x, end: m.sib.x + m.sib.width })),
      ];
      const anchors = dedupeNumbers(
        yt.kind === 'center'
          ? [finalMidX, ...matchedSibs.map((m) => m.sib.x + m.sib.width / 2)]
          : [finalLeft, finalRight, ...matchedSibs.flatMap((m) => [m.sib.x, m.sib.x + m.sib.width])]
      );
      guides.push({
        orientation: 'horizontal',
        pos: yt.pos,
        start: Math.min(...spans.map((sp) => sp.start)),
        end: Math.max(...spans.map((sp) => sp.end)),
        kind,
        anchors,
        gap: findNearestGap(
          finalLeft,
          finalRight,
          matchedSibs.map((m) => ({ start: m.sib.x, end: m.sib.x + m.sib.width }))
        ),
      });
    }
  }

  // Collect vertical alignment lines (matching X values)
  const xTargets: Array<{ pos: number; kind: 'edge' | 'center' }> = [
    { pos: finalLeft, kind: 'edge' },
    { pos: finalRight, kind: 'edge' },
    { pos: finalMidX, kind: 'center' },
  ];
  const seenV = new Set<number>();
  for (const xt of xTargets) {
    const key = Math.round(xt.pos * 2);
    if (seenV.has(key)) continue;

    const matchedSibs: Array<{ sib: NodeRect; kind: 'edge' | 'center' }> = [];
    for (const s of siblingRects) {
      const sLeft = s.x;
      const sRight = s.x + s.width;
      const sMidX = s.x + s.width / 2;
      if (
        Math.abs(sLeft - xt.pos) <= tol ||
        Math.abs(sRight - xt.pos) <= tol
      ) {
        matchedSibs.push({ sib: s, kind: xt.kind === 'edge' ? 'edge' : 'center' });
      } else if (Math.abs(sMidX - xt.pos) <= tol) {
        matchedSibs.push({ sib: s, kind: 'center' });
      }
    }

    if (matchedSibs.length > 0) {
      seenV.add(key);
      const kind: 'edge' | 'center' =
        xt.kind === 'edge' && matchedSibs.some((m) => m.kind === 'edge') ? 'edge' : 'center';
      const spans = [
        { start: finalTop, end: finalBottom },
        ...matchedSibs.map((m) => ({ start: m.sib.y, end: m.sib.y + m.sib.height })),
      ];
      const anchors = dedupeNumbers(
        xt.kind === 'center'
          ? [finalMidY, ...matchedSibs.map((m) => m.sib.y + m.sib.height / 2)]
          : [finalTop, finalBottom, ...matchedSibs.flatMap((m) => [m.sib.y, m.sib.y + m.sib.height])]
      );
      guides.push({
        orientation: 'vertical',
        pos: xt.pos,
        start: Math.min(...spans.map((sp) => sp.start)),
        end: Math.max(...spans.map((sp) => sp.end)),
        kind,
        anchors,
        gap: findNearestGap(
          finalTop,
          finalBottom,
          matchedSibs.map((m) => ({ start: m.sib.y, end: m.sib.y + m.sib.height }))
        ),
      });
    }
  }

  return { x: snappedX, y: snappedY, guides };
}
