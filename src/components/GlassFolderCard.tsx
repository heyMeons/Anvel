import * as React from 'react';

/**
 * Glass Folder Card — adapted from @kedhareswer/glass-folder-cards for Meon Canvas ProjectHub.
 * Three physical layers: back panel (artwork / cover image), inner peeking sheets,
 * and a bottom-hinged frosted glass front panel that leans forward on hover.
 */

export type ArtPreset = 'aurora' | 'ember' | 'dusk' | 'glacier' | 'verdant';

export type ArtRecipe = {
  style: 'marble' | 'streak';
  colors: string[];
  scale?: number;
  warp?: number;
  angle?: number;
  gloss?: number;
  veins?: number;
};

export type FolderArt = ArtPreset | ArtRecipe | 'none';

export type FolderFile = {
  name: string;
  meta?: string;
  art?: ArtPreset | ArtRecipe;
  image?: string;
};

export type FolderMenuItem = {
  label: string;
  onSelect?: () => void;
  danger?: boolean;
};

export interface GlassFolderCardProps {
  label: string;
  meta?: string;
  submeta?: string;
  submetaTitle?: string;
  tone?: 'light' | 'dark';
  art?: FolderArt;
  seed?: number;
  image?: string;
  files?: FolderFile[];
  action?: 'more' | 'none';
  menu?: FolderMenuItem[];
  pinned?: boolean;
  onTogglePin?: () => void;
  workingCount?: number;
  folderPath?: string;
  draggable?: boolean;
  isDragging?: boolean;
  isDropTarget?: boolean;
  onDragStart?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragEnd?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragOver?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragLeave?: (e: React.DragEvent<HTMLDivElement>) => void;
  onDrop?: (e: React.DragEvent<HTMLDivElement>) => void;
  labelPlacement?: 'bottom-left' | 'top-left' | 'top-right';
  onOpen?: () => void;
  width?: number;
  appear?: boolean;
  appearDelay?: number;
  className?: string;
  style?: React.CSSProperties;
}

export const ART_PRESETS: Record<ArtPreset, ArtRecipe> = {
  aurora: {
    style: 'streak',
    colors: ['#f4efe9', '#e9c2b8', '#c2433f', '#2a1e2a', '#22395e', '#6f97c2', '#e5edf4'],
    scale: 0.7,
    warp: 1.4,
    angle: -0.62,
    gloss: 0.18,
    veins: 0,
  },
  ember: {
    style: 'marble',
    colors: ['#0a0a0b', '#1f2326', '#4a5257', '#1a1516', '#a3201a', '#ef4a2b', '#ff8a5c'],
    scale: 0.62,
    warp: 3.2,
    angle: -0.5,
    gloss: 0.55,
    veins: 0.6,
  },
  dusk: {
    style: 'marble',
    colors: ['#141018', '#3e2850', '#8f6c9c', '#2b1a24', '#b3502f', '#eab08a', '#fbe7d2'],
    scale: 0.75,
    warp: 3.6,
    angle: 0.8,
    gloss: 0.5,
    veins: 0.5,
  },
  glacier: {
    style: 'streak',
    colors: ['#fafafa', '#e6e6e6', '#bdbdbd', '#f2f2f2', '#d4d4d4', '#ffffff'],
    scale: 0.7,
    warp: 1.6,
    angle: 0.35,
    gloss: 0.25,
    veins: 0,
  },
  verdant: {
    style: 'marble',
    colors: ['#090c0a', '#173024', '#4f7a5a', '#141812', '#a7843a', '#e9cf87', '#fbf3d6'],
    scale: 0.7,
    warp: 3.4,
    angle: 2.1,
    gloss: 0.5,
    veins: 0.5,
  },
};

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.trim().replace(/^#/, '');
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const n = /^[0-9a-f]{6}$/i.test(h) ? parseInt(h, 16) : 0x808080;
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

function makeFbm(seed: number): (x: number, y: number, octaves: number) => number {
  const r = rng(seed);
  const perm = new Uint8Array(512);
  const grad = new Float32Array(512);
  const p: number[] = [];
  for (let i = 0; i < 256; i++) p.push(i);
  for (let i = 255; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = p[i];
    p[i] = p[j];
    p[j] = t;
  }
  for (let i = 0; i < 512; i++) perm[i] = p[i & 255];
  for (let i = 0; i < 256; i++) {
    const a = r() * Math.PI * 2;
    grad[i * 2] = Math.cos(a);
    grad[i * 2 + 1] = Math.sin(a);
  }
  const noise = (x: number, y: number): number => {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const xf = x - xi;
    const yf = y - yi;
    const X = xi & 255;
    const Y = yi & 255;
    const h00 = perm[X + perm[Y]] * 2;
    const h10 = perm[X + 1 + perm[Y]] * 2;
    const h01 = perm[X + perm[Y + 1]] * 2;
    const h11 = perm[X + 1 + perm[Y + 1]] * 2;
    const d00 = grad[h00] * xf + grad[h00 + 1] * yf;
    const d10 = grad[h10] * (xf - 1) + grad[h10 + 1] * yf;
    const d01 = grad[h01] * xf + grad[h01 + 1] * (yf - 1);
    const d11 = grad[h11] * (xf - 1) + grad[h11 + 1] * (yf - 1);
    const u = xf * xf * xf * (xf * (xf * 6 - 15) + 10);
    const v = yf * yf * yf * (yf * (yf * 6 - 15) + 10);
    return d00 + u * (d10 - d00) + v * (d01 - d00 + u * (d11 - d01 - d10 + d00));
  };
  return (x, y, octaves) => {
    let sum = 0;
    let amp = 0.5;
    for (let i = 0; i < octaves; i++) {
      sum += amp * noise(x, y);
      const nx = 1.6 * x + 1.2 * y + 7.1;
      y = -1.2 * x + 1.6 * y + 3.3;
      x = nx;
      amp *= 0.5;
    }
    return sum;
  };
}

type ArtJob = {
  width: number;
  height: number;
  pixels: Uint8ClampedArray;
  step: (rows: number) => boolean;
};

function createArtJob(width: number, height: number, recipe: ArtRecipe, seed: number): ArtJob {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  const colors = recipe.colors.length >= 2 ? recipe.colors : ['#111111', '#eeeeee'];
  const stops = colors.map((c, i) => ({ t: i / (colors.length - 1), c: hexToRgb(c) }));
  const scale = recipe.scale ?? 0.7;
  const warp = recipe.warp ?? 3;
  const gloss = recipe.gloss ?? 0.4;
  const veins = recipe.veins ?? 0;
  const streak = recipe.style === 'streak';
  const fbm = makeFbm(seed * 977 + 13);
  const r = rng(seed + 1);
  const ox = r() * 50;
  const oy = r() * 50;
  const angle = (recipe.angle ?? 0) + (r() - 0.5) * 0.5;
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  const m = Math.min(w, h);
  const gw = Math.ceil(w / 2) + 3;
  const gh = Math.ceil(h / 2) + 3;
  const G = new Float32Array(gw * gh);
  const GQ = new Float32Array(gw * gh);
  const F = new Float32Array(w * h);
  const Q = new Float32Array(w * h);
  const pixels = new Uint8ClampedArray(w * h * 4);
  let row = 0;

  const field = (gy: number) => {
    for (let gx = 0; gx < gw; gx++) {
      const u = ((gx - 1) * 2 - w / 2) / m;
      const v = ((gy - 1) * 2 - h / 2) / m;
      let px = (u * ca - v * sa) * scale;
      let py = (u * sa + v * ca) * scale;
      if (streak) {
        px *= 0.14;
        py *= 2.2;
      }
      px += ox;
      py += oy;
      const qx = fbm(px, py, 3);
      const qy = fbm(px + 5.2, py + 1.3, 3);
      const rx = fbm(px + warp * qx + 1.7, py + warp * qy + 9.2, 3);
      const ry = fbm(px + warp * qx + 8.3, py + warp * qy + 2.8, 3);
      G[gy * gw + gx] = fbm(px + warp * rx, py + warp * ry, 4);
      GQ[gy * gw + gx] = Math.sqrt(qx * qx + qy * qy);
    }
  };

  const upsample = () => {
    const cr = (a: number, b: number, c: number, d: number) => (-a + 9 * b + 9 * c - d) / 16;
    const T = new Float32Array(w * gh);
    for (let gy = 0; gy < gh; gy++) {
      const rOff = gy * gw;
      for (let x = 0; x < w; x++) {
        const c = (x >> 1) + 1;
        T[gy * w + x] = x & 1 ? cr(G[rOff + c - 1], G[rOff + c], G[rOff + c + 1], G[rOff + c + 2]) : G[rOff + c];
      }
    }
    for (let y = 0; y < h; y++) {
      const c = (y >> 1) + 1;
      for (let x = 0; x < w; x++) {
        F[y * w + x] =
          y & 1 ? cr(T[(c - 1) * w + x], T[c * w + x], T[(c + 1) * w + x], T[(c + 2) * w + x]) : T[c * w + x];
        const gx = (x >> 1) + 1;
        const q0 = GQ[c * gw + gx];
        const qx = x & 1 ? (q0 + GQ[c * gw + gx + 1]) / 2 : q0;
        const q1 =
          y & 1
            ? x & 1
              ? (GQ[(c + 1) * gw + gx] + GQ[(c + 1) * gw + gx + 1]) / 2
              : GQ[(c + 1) * gw + gx]
            : qx;
        Q[y * w + x] = (qx + q1) / 2;
      }
    }
  };

  const colorize = () => {
    const sample: number[] = [];
    const stride = Math.max(1, Math.floor(F.length / 4096));
    for (let i = 0; i < F.length; i += stride) sample.push(F[i]);
    sample.sort((a, b) => a - b);
    const lo = sample[Math.floor(sample.length * 0.02)];
    const hi = sample[Math.floor(sample.length * 0.98)];
    const k = 1 / (hi - lo || 1);
    const lx = -0.55;
    const ly = -0.65;
    const lz = 0.52;
    const slope = k * m * 0.012;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        let t = (F[i] - lo) * k;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        let j = 1;
        while (j < stops.length - 1 && stops[j].t < t) j++;
        const a = stops[j - 1];
        const b = stops[j];
        let f = (t - a.t) / (b.t - a.t || 1);
        f = f < 0 ? 0 : f > 1 ? 1 : f;
        f = f * f * (3 - 2 * f);
        const gx = (F[x < w - 1 ? i + 1 : i] - F[x > 0 ? i - 1 : i]) * slope;
        const gy = (F[y < h - 1 ? i + w : i] - F[y > 0 ? i - w : i]) * slope;
        const nd = (-gx * lx - gy * ly + lz) / Math.sqrt(gx * gx + gy * gy + 1);
        const spec = Math.pow(nd > 0 ? nd : 0, 24) * gloss * 255;
        const silk = 1 + 0.035 * Math.sin(t * 150 + Q[i] * 24);
        const vein = veins * Math.max(0, 1 - Math.abs(Q[i] - 0.42) * 14) * 0.6;
        const lit = (0.82 + 0.28 * nd) * silk * (1 - vein);
        pixels[i * 4] = (a.c[0] + (b.c[0] - a.c[0]) * f) * lit + spec;
        pixels[i * 4 + 1] = (a.c[1] + (b.c[1] - a.c[1]) * f) * lit + spec;
        pixels[i * 4 + 2] = (a.c[2] + (b.c[2] - a.c[2]) * f) * lit + spec;
        pixels[i * 4 + 3] = 255;
      }
    }
  };

  const step = (rows: number): boolean => {
    if (row >= gh) return true;
    const end = Math.min(gh, row + Math.max(1, rows));
    while (row < end) field(row++);
    if (row < gh) return false;
    upsample();
    colorize();
    return true;
  };

  return { width: w, height: h, pixels, step };
}

function fanSlot(index: number, count: number): number {
  return count <= 1 ? 0 : (index / (count - 1)) * 2 - 1;
}

const recipeOf = (art: ArtPreset | ArtRecipe): ArtRecipe =>
  typeof art === 'string' ? ART_PRESETS[art] : art;

type Painted = HTMLCanvasElement;
const artCache = new Map<string, Promise<Painted>>();
const queue: { job: ArtJob; priority: number; done: (c: Painted) => void }[] = [];
let pumping = false;

function pump() {
  if (pumping) return;
  pumping = true;
  const tick = () => {
    const until = performance.now() + 7;
    while (queue.length && performance.now() < until) {
      const head = queue[0];
      if (head.job.step(4)) {
        queue.shift();
        const c = document.createElement('canvas');
        c.width = head.job.width;
        c.height = head.job.height;
        c.getContext('2d')?.putImageData(
          new ImageData(head.job.pixels as Uint8ClampedArray<ArrayBuffer>, c.width, c.height),
          0,
          0
        );
        head.done(c);
      }
    }
    if (queue.length) requestAnimationFrame(tick);
    else pumping = false;
  };
  requestAnimationFrame(tick);
}

function paint(recipe: ArtRecipe, seed: number, w: number, h: number, priority: number): Promise<Painted> {
  const key = JSON.stringify([recipe, seed, w, h]);
  let p = artCache.get(key);
  if (!p) {
    p = new Promise<Painted>((done) => {
      let at = queue.length;
      while (at > 1 && queue[at - 1].priority > priority) at--;
      queue.splice(at, 0, { job: createArtJob(w, h, recipe, seed), priority, done });
      pump();
    });
    artCache.set(key, p);
  }
  return p;
}

function ArtCanvas({
  art,
  seed,
  w,
  h,
  density,
  priority,
  className,
}: {
  art: ArtPreset | ArtRecipe;
  seed: number;
  w: number;
  h: number;
  density: number;
  priority: number;
  className?: string;
}) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const [ready, setReady] = React.useState(false);
  const recipe = recipeOf(art);
  const key = JSON.stringify(recipe);
  const pw = Math.max(1, Math.round(w * density));
  const ph = Math.max(1, Math.round(h * density));

  React.useEffect(() => {
    let live = true;
    setReady(false);
    paint(JSON.parse(key) as ArtRecipe, seed, pw, ph, priority).then((src) => {
      const c = ref.current;
      if (!live || !c) return;
      c.width = src.width;
      c.height = src.height;
      c.getContext('2d')?.drawImage(src, 0, 0);
      setReady(true);
    });
    return () => {
      live = false;
    };
  }, [key, seed, pw, ph, priority]);

  return (
    <canvas
      ref={ref}
      aria-hidden="true"
      className={className}
      data-ready={ready || undefined}
      style={{ width: w, height: h, maxWidth: 'none' }}
    />
  );
}

const W = 340;
const H = 272;
const HEADROOM = 44;
const FRONT_TOP = 74;
const FRONT_H = H - FRONT_TOP;
const SHEET_W = 272;
const SHEET_H = 184;

const BACK_PATH =
  'M0 56A22 22 0 0 1 22 34L146 34C170 34 172 0 198 0L318 0A22 22 0 0 1 340 22L340 250A22 22 0 0 1 318 272L22 272A22 22 0 0 1 0 250Z';
const FRONT_PATH =
  'M0 22A22 22 0 0 1 22 0L118 0C144 0 146 32 172 32L318 32A22 22 0 0 1 340 54L340 ' +
  (FRONT_H - 22) +
  'A22 22 0 0 1 318 ' +
  FRONT_H +
  'L22 ' +
  FRONT_H +
  'A22 22 0 0 1 0 ' +
  (FRONT_H - 22) +
  'Z';

const MAX_VISIBLE = 4;

export function GlassFolderCard({
  label,
  meta,
  submeta,
  submetaTitle,
  tone = 'dark',
  art = 'none',
  seed = 3,
  image,
  files = [],
  action = 'more',
  menu = [],
  pinned = false,
  onTogglePin,
  workingCount = 0,
  folderPath,
  draggable = false,
  isDragging = false,
  isDropTarget = false,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop,
  labelPlacement = 'bottom-left',
  onOpen,
  width = 276,
  appear = true,
  appearDelay = 0,
  className,
  style,
}: GlassFolderCardProps) {
  const uid = React.useId().replace(/:/g, '');
  const rootRef = React.useRef<HTMLDivElement>(null);
  const keyRef = React.useRef<HTMLButtonElement>(null);
  const menuRef = React.useRef<HTMLDivElement>(null);

  const [menuOpen, setMenuOpen] = React.useState(false);
  const [entered, setEntered] = React.useState(!appear);
  const [backImgFailed, setBackImgFailed] = React.useState(false);

  React.useEffect(() => {
    setBackImgFailed(false);
  }, [image]);

  const k = width / W;
  const density =
    Math.min(1.5, Math.max(1, typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1)) * k;

  React.useEffect(() => {
    if (!appear) return;
    const el = rootRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setEntered(true);
      return;
    }
    let t = 0;
    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        t = window.setTimeout(() => setEntered(true), appearDelay);
      },
      { threshold: 0.1 }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      window.clearTimeout(t);
    };
  }, [appear, appearDelay]);

  React.useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    let raf = 0;
    let px = 0;
    let py = 0;
    const write = () => {
      raf = 0;
      el.style.setProperty('--gf-px', px.toFixed(3));
      el.style.setProperty('--gf-py', py.toFixed(3));
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const r = el.getBoundingClientRect();
      px = ((e.clientX - r.left) / r.width) * 2 - 1;
      py = ((e.clientY - r.top) / r.height) * 2 - 1;
      if (!raf) raf = requestAnimationFrame(write);
    };
    const leave = () => {
      px = 0;
      py = 0;
      if (!raf) raf = requestAnimationFrame(write);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerleave', leave);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerleave', leave);
      cancelAnimationFrame(raf);
    };
  }, []);

  React.useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      setMenuOpen(false);
      keyRef.current?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!menuRef.current?.contains(t) && !keyRef.current?.contains(t)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [menuOpen]);

  React.useEffect(() => {
    if (menuOpen) menuRef.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus();
  }, [menuOpen]);

  const onMenuKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role=menuitem]') ?? []);
    const at = items.indexOf(document.activeElement as HTMLElement);
    const go = (i: number) => {
      e.preventDefault();
      items[(i + items.length) % items.length]?.focus();
    };
    if (e.key === 'ArrowDown') go(at + 1);
    else if (e.key === 'ArrowUp') go(at - 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(items.length - 1);
    else if (e.key === 'Tab') setMenuOpen(false);
  };

  const visible = files.slice(-MAX_VISIBLE);
  const metaLine = meta ?? `${files.length} 项`;
  const showBackImage = Boolean(image && !backImgFailed);

  return (
    <div
      className={
        'mc-gf-card-wrap' +
        (isDragging ? ' is-dragging' : '') +
        (isDropTarget ? ' is-drop-target' : '')
      }
      draggable={draggable}
      data-folder-path={folderPath}
      data-drop-target={isDropTarget ? 'true' : undefined}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div
        ref={rootRef}
        className={'gf-root' + (className ? ' ' + className : '')}
        data-tone={tone}
        data-entered={entered || undefined}
        data-place={labelPlacement}
        data-menu-open={menuOpen || undefined}
        data-pinned={pinned || undefined}
        data-drop-target={isDropTarget || undefined}
        style={{ width, height: (H + HEADROOM) * k, ...style }}
      >
        <div
          className="gf-stage"
          style={{ transform: 'translateY(' + HEADROOM * k + 'px) scale(' + k + ')' }}
        >
          <div className="gf-tilt">
            <div className="gf-shadow" aria-hidden="true" />

            {/* Back panel and its artwork */}
            <div className="gf-back" style={{ clipPath: "path('" + BACK_PATH + "')" }} aria-hidden="true">
              {showBackImage ? (
                <img
                  className="gf-art"
                  src={image}
                  alt=""
                  width={W + 24}
                  height={H + 24}
                  draggable={false}
                  onError={() => setBackImgFailed(true)}
                />
              ) : art !== 'none' ? (
                <ArtCanvas
                  className="gf-art"
                  art={art}
                  seed={seed}
                  w={W + 24}
                  h={H + 24}
                  density={density}
                  priority={0}
                />
              ) : null}
              <div className="gf-back-sheen" />
            </div>
            <svg className="gf-rim gf-back-rim" viewBox={'0 0 ' + W + ' ' + H} aria-hidden="true">
              <path d={BACK_PATH} />
            </svg>

            {/* Frosted front panel, hinged on its bottom edge */}
            <div className="gf-front" style={{ clipPath: "path('" + FRONT_PATH + "')" }}>
              <div className="gf-tint" aria-hidden="true" />
              <div className="gf-spec" aria-hidden="true" />
              <svg className="gf-rim gf-front-rim" viewBox={'0 0 ' + W + ' ' + FRONT_H} aria-hidden="true">
                <defs>
                  <linearGradient id={'gf-rim-' + uid} x1="0" y1="0" x2="0" y2="1">
                    {tone === 'light' ? (
                      <>
                        <stop offset="0" stopColor="#ffffff" stopOpacity="0.98" />
                        <stop offset="0.4" stopColor="#000000" stopOpacity="0.1" />
                        <stop offset="1" stopColor="#000000" stopOpacity="0.16" />
                      </>
                    ) : (
                      <>
                        <stop offset="0" stopColor="#ffffff" stopOpacity="0.88" />
                        <stop offset="0.35" stopColor="#ffffff" stopOpacity="0.3" />
                        <stop offset="1" stopColor="#ffffff" stopOpacity="0.12" />
                      </>
                    )}
                  </linearGradient>
                </defs>
                <path d={FRONT_PATH} stroke={'url(#gf-rim-' + uid + ')'} />
              </svg>
              <button
                type="button"
                className="gf-hit"
                aria-label={`打开文件夹 ${label}，${metaLine}`}
                onClick={() => {
                  setMenuOpen(false);
                  onOpen?.();
                }}
              />
              <div className="gf-label">
                <span className="gf-title" title={label}>
                  {label}
                </span>
                <span className="gf-meta">{metaLine}</span>
              </div>

              {workingCount > 0 && !isDropTarget && (
                <div className="gf-working-pill" aria-label={`正在执行 ${workingCount} 个任务`}>
                  <span className="gf-working-dot" />
                  <span>工作中 · {workingCount}</span>
                </div>
              )}

              {isDropTarget && (
                <div className="gf-drop-pill" aria-hidden="true">
                  <span>松开移入</span>
                </div>
              )}
            </div>

            {onTogglePin && (
              <button
                type="button"
                className={`gf-pin-btn ${pinned ? 'is-pinned' : ''}`}
                aria-label={pinned ? `取消置顶 ${label}` : `置顶 ${label}`}
                aria-pressed={pinned}
                title={pinned ? '取消置顶' : '置顶到最顶部'}
                data-action="folder-toggle-pin"
                onClick={(e) => {
                  e.stopPropagation();
                  setMenuOpen(false);
                  onTogglePin();
                }}
              >
                <svg className="gf-pin-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path
                    d="M12 17v5M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"
                    fill={pinned ? 'currentColor' : 'none'}
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                  />
                </svg>
              </button>
            )}

            {/* Inner peeking sheets */}
            <div className="gf-files" aria-hidden="true">
              {visible.map((file, v) => {
                const slot = fanSlot(v, visible.length);
                const jitter = rng(hashString(file.name) + v * 31);
                const picture = Boolean(file.art || file.image);
                return (
                  <div
                    key={`${file.name}-${v}`}
                    className={'gf-sheet' + (picture ? ' gf-sheet--art' : '')}
                    style={
                      {
                        '--gf-slot': slot,
                        '--gf-depth': visible.length - 1 - v,
                        '--gf-jx': ((jitter() - 0.5) * 10).toFixed(2) + 'px',
                        '--gf-jr': ((jitter() - 0.5) * 3.2).toFixed(2) + 'deg',
                        zIndex: v + 1,
                      } as React.CSSProperties
                    }
                  >
                    {picture ? (
                      file.image ? (
                        <img
                          className="gf-sheet-art"
                          src={file.image}
                          alt=""
                          width={SHEET_W}
                          height={SHEET_H}
                          draggable={false}
                        />
                      ) : (
                        <ArtCanvas
                          className="gf-sheet-art"
                          art={file.art as ArtPreset | ArtRecipe}
                          seed={hashString(file.name) % 997}
                          w={SHEET_W}
                          h={SHEET_H}
                          density={Math.min(density, 1.25)}
                          priority={1}
                        />
                      )
                    ) : (
                      <span className="gf-lines">
                        <i style={{ width: '86%' }} />
                        <i style={{ width: '92%' }} />
                        <i style={{ width: '64%' }} />
                        <i style={{ width: '88%' }} />
                        <i style={{ width: '42%' }} />
                      </span>
                    )}
                    <span className="gf-sheet-head">
                      <span className="gf-sheet-name">{file.name}</span>
                      {file.meta ? <span className="gf-sheet-meta">{file.meta}</span> : null}
                    </span>
                  </div>
                );
              })}
            </div>

            {action === 'more' && menu.length > 0 ? (
              <>
                <button
                  ref={keyRef}
                  type="button"
                  className="gf-key gf-key--more"
                  aria-label={`${label} 更多操作`}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={'gf-menu-' + uid}
                  onClick={(e) => {
                    e.stopPropagation();
                    setMenuOpen((m) => !m);
                  }}
                >
                  <svg className="gf-glyph gf-glyph--more" viewBox="0 0 30 12" aria-hidden="true">
                    <rect x="1" y="1.5" width="8" height="9" rx="3.4" />
                    <rect x="11" y="1.5" width="8" height="9" rx="3.4" />
                    <rect x="21" y="1.5" width="8" height="9" rx="3.4" />
                  </svg>
                </button>

                <div
                  ref={menuRef}
                  id={'gf-menu-' + uid}
                  role="menu"
                  aria-label={`${label} 选项`}
                  className="gf-menu"
                  data-open={menuOpen || undefined}
                  onKeyDown={onMenuKey}
                  onClick={(e) => e.stopPropagation()}
                >
                  {menu.map((item, i) => (
                    <button
                      key={item.label + i}
                      type="button"
                      role="menuitem"
                      tabIndex={menuOpen ? -1 : undefined}
                      disabled={!menuOpen}
                      className={'gf-menu-item' + (item.danger ? ' gf-menu-item--danger' : '')}
                      onClick={() => {
                        setMenuOpen(false);
                        item.onSelect?.();
                      }}
                    >
                      {item.label}
                    </button>
                  ))}
                </div>
              </>
            ) : null}
          </div>
        </div>
      </div>

      {submeta && (
        <div className="mc-gf-card-submeta" title={submetaTitle || submeta}>
          {submeta}
        </div>
      )}
    </div>
  );
}
