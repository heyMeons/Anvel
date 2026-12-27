export type AnnotationStrokeMode = 'annotate' | 'erase';

export type AnnotationBrushSizeKey = 'sm' | 'md' | 'lg';

export interface AnnotationStroke {
  id: string;
  mode: AnnotationStrokeMode;
  /** Stroke width normalized to min(imageWidth, imageHeight) so visuals stay identical at any zoom/DPI */
  widthNorm: number;
  /** Normalized [x, y] pairs in [0..1] relative to the raw image frame */
  points: Array<[number, number]>;
}

export interface AnnotationRegion {
  x: number;
  y: number;
  w: number;
  h: number;
  mode: AnnotationStrokeMode;
}

export const ANNOTATION_BRUSH_PRESETS: Record<
  AnnotationBrushSizeKey,
  { label: string; annotateNorm: number; eraseNorm: number; dotPx: number }
> = {
  sm: { label: '细', annotateNorm: 0.0075, eraseNorm: 0.022, dotPx: 5 },
  md: { label: '中', annotateNorm: 0.013, eraseNorm: 0.042, dotPx: 8 },
  lg: { label: '粗', annotateNorm: 0.022, eraseNorm: 0.072, dotPx: 11 },
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function isClosedLoop(points: Array<[number, number]>): boolean {
  if (points.length < 8) return false;
  const first = points[0];
  const last = points[points.length - 1];
  let minX = 1;
  let maxX = 0;
  let minY = 1;
  let maxY = 0;
  for (const [x, y] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  const span = Math.hypot(maxX - minX, maxY - minY);
  if (span < 0.04) return false;
  const gap = Math.hypot(last[0] - first[0], last[1] - first[1]);
  return gap <= Math.max(0.06, span * 0.34);
}

function traceSmoothPath(
  ctx: CanvasRenderingContext2D,
  points: Array<[number, number]>,
  width: number,
  height: number
) {
  if (points.length === 0) return;
  ctx.beginPath();
  const x0 = points[0][0] * width;
  const y0 = points[0][1] * height;
  if (points.length === 1) {
    ctx.moveTo(x0, y0);
    ctx.lineTo(x0 + 0.01, y0 + 0.01);
    return;
  }
  ctx.moveTo(x0, y0);
  for (let i = 1; i < points.length - 1; i += 1) {
    const cx = points[i][0] * width;
    const cy = points[i][1] * height;
    const nx = (cx + points[i + 1][0] * width) * 0.5;
    const ny = (cy + points[i + 1][1] * height) * 0.5;
    ctx.quadraticCurveTo(cx, cy, nx, ny);
  }
  const last = points[points.length - 1];
  ctx.lineTo(last[0] * width, last[1] * height);
}

/**
 * Draw all normalized strokes onto a 2D canvas context.
 * Uses high-contrast signal coral-red (#FF3B30) with subtle dark halo so marks stay
 * unmistakable on both dark shadows and pure white backgrounds — for both humans and AI vision models.
 */
export function renderAnnotationStrokesToCtx(
  ctx: CanvasRenderingContext2D,
  strokes: AnnotationStroke[],
  width: number,
  height: number,
  { forAiExport = false }: { forAiExport?: boolean } = {}
) {
  if (width <= 0 || height <= 0 || strokes.length === 0) return;
  const minDim = Math.min(width, height);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    const baseLineWidth = Math.max(forAiExport ? 4 : 2.5, stroke.widthNorm * minDim);

    if (stroke.mode === 'erase') {
      // Translucent coral-red brush band clearly highlighting pixels to erase
      traceSmoothPath(ctx, stroke.points, width, height);
      ctx.strokeStyle = forAiExport ? 'rgba(255, 45, 36, 0.58)' : 'rgba(255, 59, 48, 0.42)';
      ctx.lineWidth = baseLineWidth;
      ctx.stroke();

      // Subtle crisp center/rim indicator when exporting for AI vision clarity
      if (forAiExport) {
        traceSmoothPath(ctx, stroke.points, width, height);
        ctx.strokeStyle = 'rgba(255, 32, 24, 0.92)';
        ctx.lineWidth = Math.max(3, baseLineWidth * 0.16);
        ctx.stroke();
      }
      continue;
    }

    // Freehand / circle annotate mode: subtle dark halo + crisp signal coral-red stroke
    if (isClosedLoop(stroke.points)) {
      traceSmoothPath(ctx, stroke.points, width, height);
      ctx.closePath();
      ctx.fillStyle = forAiExport ? 'rgba(255, 59, 48, 0.16)' : 'rgba(255, 59, 48, 0.12)';
      ctx.fill();
    }

    traceSmoothPath(ctx, stroke.points, width, height);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.36)';
    ctx.lineWidth = baseLineWidth + (forAiExport ? 3 : 2);
    ctx.stroke();

    traceSmoothPath(ctx, stroke.points, width, height);
    ctx.strokeStyle = '#FF3B30';
    ctx.lineWidth = baseLineWidth;
    ctx.stroke();
  }

  ctx.restore();
}

/**
 * Compute per-stroke normalized bounding boxes (padded by stroke half-width) for coordinate anchoring.
 */
export function computeAnnotationRegions(strokes: AnnotationStroke[]): AnnotationRegion[] {
  const regions: AnnotationRegion[] = [];
  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    let minX = 1;
    let minY = 1;
    let maxX = 0;
    let maxY = 0;
    for (const [x, y] of stroke.points) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
    const pad = Math.max(0.008, stroke.widthNorm * 0.6);
    const x1 = clamp01(minX - pad);
    const y1 = clamp01(minY - pad);
    const x2 = clamp01(maxX + pad);
    const y2 = clamp01(maxY + pad);
    regions.push({
      x: Number(x1.toFixed(4)),
      y: Number(y1.toFixed(4)),
      w: Number(Math.max(0.01, x2 - x1).toFixed(4)),
      h: Number(Math.max(0.01, y2 - y1).toFixed(4)),
      mode: stroke.mode,
    });
  }
  return regions;
}

/**
 * Downsample long strokes cleanly (keeping shape fidelity) for compact JSON transport to backend pixel-lock.
 */
export function compactStrokesForPayload(strokes: AnnotationStroke[]): Array<{
  mode: AnnotationStrokeMode;
  widthNorm: number;
  points: Array<[number, number]>;
}> {
  return strokes.map((s) => {
    const pts = s.points;
    let sampled: Array<[number, number]> = pts;
    if (pts.length > 90) {
      const step = (pts.length - 1) / 89;
      sampled = Array.from({ length: 90 }, (_, i) => pts[Math.min(pts.length - 1, Math.round(i * step))]);
    }
    return {
      mode: s.mode,
      widthNorm: Number(s.widthNorm.toFixed(4)),
      points: sampled.map(([x, y]) => [Number(x.toFixed(4)), Number(y.toFixed(4))]),
    };
  });
}

async function loadImageFromUrlSafe(url: string): Promise<{ img: HTMLImageElement; revoke: () => void }> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`无法读取原图（HTTP ${res.status}）`);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('原图解码失败'));
      el.src = objectUrl;
    });
    return { img, revoke: () => URL.revokeObjectURL(objectUrl) };
  } catch (err) {
    URL.revokeObjectURL(objectUrl);
    throw err;
  }
}

/**
 * Composite original image + high-visibility red annotation strokes onto an offscreen PNG
 * (`@图2` visual guide) without ever tainting the canvas via CORS.
 */
export async function composeAnnotatedGuidePng(
  imageUrl: string,
  strokes: AnnotationStroke[],
  { maxSide = 1536 }: { maxSide?: number } = {}
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  regions: AnnotationRegion[];
}> {
  const { img, revoke } = await loadImageFromUrlSafe(imageUrl);
  try {
    const natW = img.naturalWidth || img.width;
    const natH = img.naturalHeight || img.height;
    if (!natW || !natH) {
      throw new Error('无法读取原图尺寸');
    }
    const scale = Math.min(1, maxSide / Math.max(natW, natH));
    const outW = Math.max(64, Math.round(natW * scale));
    const outH = Math.max(64, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = outW;
    canvas.height = outH;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('浏览器不支持 Canvas 2D 合成');

    ctx.drawImage(img, 0, 0, outW, outH);
    renderAnnotationStrokesToCtx(ctx, strokes, outW, outH, { forAiExport: true });

    const dataUrl = canvas.toDataURL('image/png');
    return {
      dataUrl,
      width: outW,
      height: outH,
      regions: computeAnnotationRegions(strokes),
    };
  } finally {
    revoke();
  }
}
