#!/usr/bin/env node
/**
 * Generate Meon Canvas minimal geometric node-"M" app icons:
 * - assets/icons/icon.svg
 * - assets/icons/icon.png (1024x1024)
 * - assets/icons/icon.ico (16/32/48/64/128/256 PNG-in-ICO)
 * - assets/icons/icon.icns (via iconutil on macOS, pure JS fallback otherwise)
 * Zero external npm dependencies.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'assets', 'icons');
fs.mkdirSync(OUT_DIR, { recursive: true });

// Node geometry in normalized [0..1024] space
const NODES = [
  { x: 288, y: 716 }, // bottom-left
  { x: 288, y: 316 }, // top-left
  { x: 512, y: 540 }, // center valley
  { x: 736, y: 316 }, // top-right
  { x: 736, y: 716 }, // bottom-right
];
const SEGMENTS = [
  [NODES[0], NODES[1]],
  [NODES[1], NODES[2]],
  [NODES[2], NODES[3]],
  [NODES[3], NODES[4]],
];
const STROKE_RADIUS = 30;
const NODE_OUTER_RADIUS = 56;
const NODE_INNER_RADIUS = 24;

const SVG_CONTENT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">
  <defs>
    <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#1b1f2b" />
      <stop offset="55%" stop-color="#131620" />
      <stop offset="100%" stop-color="#0d0f16" />
    </linearGradient>
    <radialGradient id="topGlow" cx="50%" cy="18%" r="60%">
      <stop offset="0%" stop-color="#ffffff" stop-opacity="0.09" />
      <stop offset="100%" stop-color="#ffffff" stop-opacity="0" />
    </radialGradient>
  </defs>
  <rect x="64" y="64" width="896" height="896" rx="200" ry="200" fill="url(#bg)" />
  <rect x="64" y="64" width="896" height="896" rx="200" ry="200" fill="url(#topGlow)" />
  <rect x="68" y="68" width="888" height="888" rx="196" ry="196" fill="none" stroke="rgba(255,255,255,0.14)" stroke-width="8" />
  <g stroke="#f4f6fa" stroke-width="60" stroke-linecap="round" stroke-linejoin="round" fill="none">
    <path d="M288 716 L288 316 L512 540 L736 316 L736 716" />
  </g>
  <g>
    ${NODES.map(
      (n) =>
        `<circle cx="${n.x}" cy="${n.y}" r="${NODE_OUTER_RADIUS}" fill="#f4f6fa" /><circle cx="${n.x}" cy="${n.y}" r="${NODE_INNER_RADIUS}" fill="#141722" />`
    ).join('\n    ')}
  </g>
</svg>
`;

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sdRoundedBox(px, py, cx, cy, hw, hh, r) {
  const dx = Math.abs(px - cx) - (hw - r);
  const dy = Math.abs(py - cy) - (hh - r);
  const ox = dx > 0 ? dx : 0;
  const oy = dy > 0 ? dy : 0;
  const outside = Math.hypot(ox, oy);
  const inside = Math.min(Math.max(dx, dy), 0);
  return outside + inside - r;
}

function sdSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const denom = bax * bax + bay * bay;
  const h = denom > 0 ? clamp01((pax * bax + pay * bay) / denom) : 0;
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function blendOver(dst, sr, sg, sb, sa) {
  const a = clamp01(sa);
  if (a <= 0) return;
  const da = dst[3];
  const outA = a + da * (1 - a);
  if (outA <= 0) {
    dst[0] = dst[1] = dst[2] = dst[3] = 0;
    return;
  }
  dst[0] = (sr * a + dst[0] * da * (1 - a)) / outA;
  dst[1] = (sg * a + dst[1] * da * (1 - a)) / outA;
  dst[2] = (sb * a + dst[2] * da * (1 - a)) / outA;
  dst[3] = outA;
}

/**
 * Pure SDF rasterizer with smooth anti-aliased edges (no external libs).
 */
function renderIconRgba(size) {
  const buf = Buffer.alloc(size * size * 4);
  const scale = 1024 / size;
  const aa = Math.max(1.0, scale * 0.75);

  const pxOut = [0, 0, 0, 0];

  for (let y = 0; y < size; y += 1) {
    const wy = (y + 0.5) * scale;
    for (let x = 0; x < size; x += 1) {
      const wx = (x + 0.5) * scale;
      pxOut[0] = 0;
      pxOut[1] = 0;
      pxOut[2] = 0;
      pxOut[3] = 0;

      // Subtle drop shadow for small floating presence
      const shadowDist = sdRoundedBox(wx, wy - 10, 512, 512, 448, 448, 200);
      if (shadowDist < 36) {
        const sAlpha = (1 - smoothstep(-8, 36, shadowDist)) * 0.28;
        blendOver(pxOut, 0, 0, 0, sAlpha);
      }

      // Main squircle background
      const bgDist = sdRoundedBox(wx, wy, 512, 512, 448, 448, 200);
      const bgCov = 1 - smoothstep(-aa, aa, bgDist);
      if (bgCov > 0.001) {
        const gradT = clamp01((wx + wy) / 2048);
        // #1b1f2b (27,31,43) -> #0d0f16 (13,15,22)
        let r = 27 + (13 - 27) * gradT;
        let g = 31 + (15 - 31) * gradT;
        let b = 43 + (22 - 43) * gradT;

        // Subtle radial highlight near top center
        const glowD = Math.hypot(wx - 512, (wy - 210) * 1.15) / 620;
        const glow = (1 - clamp01(glowD)) ** 2 * 0.1;
        r += (255 - r) * glow;
        g += (255 - g) * glow;
        b += (255 - b) * glow;

        // Smooth vertical inner rim highlight (no hard seam at mid-height)
        const rimDist = Math.abs(bgDist + 4) - 4;
        const rimStrength = 0.06 + 0.15 * (1 - clamp01((wy - 64) / 896));
        const rimCov = (1 - smoothstep(-aa, aa, rimDist)) * rimStrength;
        r += (255 - r) * rimCov;
        g += (255 - g) * rimCov;
        b += (255 - b) * rimCov;

        blendOver(pxOut, r, g, b, bgCov);
      }

      // Glyph: connected M skeleton
      let minSeg = 1e9;
      for (const [a, b] of SEGMENTS) {
        const d = sdSegment(wx, wy, a.x, a.y, b.x, b.y);
        if (d < minSeg) minSeg = d;
      }
      const strokeDist = minSeg - STROKE_RADIUS;
      const strokeCov = 1 - smoothstep(-aa, aa, strokeDist);

      // Glyph: nodes (outer white ring + dark inner hole)
      let outerMin = 1e9;
      let innerMin = 1e9;
      for (const n of NODES) {
        const d = Math.hypot(wx - n.x, wy - n.y);
        if (d - NODE_OUTER_RADIUS < outerMin) outerMin = d - NODE_OUTER_RADIUS;
        if (d - NODE_INNER_RADIUS < innerMin) innerMin = d - NODE_INNER_RADIUS;
      }
      const outerCov = 1 - smoothstep(-aa, aa, outerMin);
      const innerCov = 1 - smoothstep(-aa, aa, innerMin);

      // Soft shadow beneath glyph
      if (minSeg < 72 || outerMin < 40) {
        let sMin = 1e9;
        for (const [a, b] of SEGMENTS) {
          const d = sdSegment(wx, wy - 12, a.x, a.y, b.x, b.y) - STROKE_RADIUS;
          if (d < sMin) sMin = d;
        }
        for (const n of NODES) {
          const d = Math.hypot(wx - n.x, wy - 12 - n.y) - NODE_OUTER_RADIUS;
          if (d < sMin) sMin = d;
        }
        const gs = (1 - smoothstep(-6, 34, sMin)) * 0.34;
        blendOver(pxOut, 4, 5, 10, gs * bgCov);
      }

      // Draw glyph white
      const whiteCov = Math.max(strokeCov, outerCov);
      if (whiteCov > 0.001) {
        const vShift = clamp01((wy - 260) / 520);
        const wr = 248 - 10 * vShift;
        const wg = 250 - 10 * vShift;
        const wb = 253 - 6 * vShift;
        blendOver(pxOut, wr, wg, wb, whiteCov);
      }

      // Punch node inner wells with subtle obsidian tone (plus crisp edge)
      if (innerCov > 0.001) {
        blendOver(pxOut, 18, 22, 34, innerCov);
      }

      const idx = (y * size + x) * 4;
      buf[idx] = Math.round(Math.min(255, Math.max(0, pxOut[0])));
      buf[idx + 1] = Math.round(Math.min(255, Math.max(0, pxOut[1])));
      buf[idx + 2] = Math.round(Math.min(255, Math.max(0, pxOut[2])));
      buf[idx + 3] = Math.round(Math.min(255, Math.max(0, pxOut[3] * 255)));
    }
  }

  return buf;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0; // filter type None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, pngChunk('IHDR', ihdr), pngChunk('IDAT', compressed), pngChunk('IEND', Buffer.alloc(0))]);
}

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type 1 = ICO
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const dirBuffers = [];
  const dataBuffers = [];

  for (const { size, png } of entries) {
    const dir = Buffer.alloc(16);
    dir[0] = size >= 256 ? 0 : size;
    dir[1] = size >= 256 ? 0 : size;
    dir[2] = 0;
    dir[3] = 0;
    dir.writeUInt16LE(1, 4); // planes
    dir.writeUInt16LE(32, 6); // bpp
    dir.writeUInt32LE(png.length, 8);
    dir.writeUInt32LE(offset, 12);
    dirBuffers.push(dir);
    dataBuffers.push(png);
    offset += png.length;
  }

  return Buffer.concat([header, ...dirBuffers, ...dataBuffers]);
}

function encodeIcnsFallback(pngMap) {
  const typeBySize = [
    [16, 'icp4'],
    [32, 'icp5'],
    [64, 'icp6'],
    [128, 'ic07'],
    [256, 'ic08'],
    [512, 'ic09'],
    [1024, 'ic10'],
  ];
  const chunks = [];
  for (const [size, type] of typeBySize) {
    const data = pngMap.get(size);
    if (!data) continue;
    const hdr = Buffer.alloc(8);
    hdr.write(type, 0, 4, 'ascii');
    hdr.writeUInt32BE(data.length + 8, 4);
    chunks.push(hdr, data);
  }
  const body = Buffer.concat(chunks);
  const top = Buffer.alloc(8);
  top.write('icns', 0, 4, 'ascii');
  top.writeUInt32BE(body.length + 8, 4);
  return Buffer.concat([top, body]);
}

// Write SVG
const svgPath = path.join(OUT_DIR, 'icon.svg');
fs.writeFileSync(svgPath, SVG_CONTENT, 'utf8');

// Render PNG sizes
const sizes = [16, 32, 48, 64, 128, 256, 512, 1024];
const pngMap = new Map();
for (const size of sizes) {
  pngMap.set(size, encodePng(size, size, renderIconRgba(size)));
}

// Write 1024px PNG
const pngPath = path.join(OUT_DIR, 'icon.png');
fs.writeFileSync(pngPath, pngMap.get(1024));

// Write multi-size ICO (Windows)
const icoSizes = [16, 32, 48, 64, 128, 256];
const icoPath = path.join(OUT_DIR, 'icon.ico');
fs.writeFileSync(
  icoPath,
  encodeIco(icoSizes.map((size) => ({ size, png: pngMap.get(size) })))
);

// Write ICNS (macOS)
const icnsPath = path.join(OUT_DIR, 'icon.icns');
if (process.platform === 'darwin') {
  const iconsetDir = path.join(os.tmpdir(), `MeonCanvas-${process.pid}-${Date.now()}.iconset`);
  fs.rmSync(iconsetDir, { recursive: true, force: true });
  fs.mkdirSync(iconsetDir, { recursive: true });
  const pairs = [
    ['icon_16x16.png', 16],
    ['icon_16x16@2x.png', 32],
    ['icon_32x32.png', 32],
    ['icon_32x32@2x.png', 64],
    ['icon_128x128.png', 128],
    ['icon_128x128@2x.png', 256],
    ['icon_256x256.png', 256],
    ['icon_256x256@2x.png', 512],
    ['icon_512x512.png', 512],
    ['icon_512x512@2x.png', 1024],
  ];
  for (const [filename, size] of pairs) {
    fs.writeFileSync(path.join(iconsetDir, filename), pngMap.get(size));
  }
  try {
    execFileSync('iconutil', ['-c', 'icns', iconsetDir, '-o', icnsPath], { stdio: 'inherit' });
  } catch {
    fs.writeFileSync(icnsPath, encodeIcnsFallback(pngMap));
  } finally {
    fs.rmSync(iconsetDir, { recursive: true, force: true });
  }
} else {
  fs.writeFileSync(icnsPath, encodeIcnsFallback(pngMap));
}

console.log(
  `Generated icons in ${OUT_DIR}:\n` +
    ['icon.svg', 'icon.png', 'icon.ico', 'icon.icns']
      .map((f) => `  - ${f} (${fs.statSync(path.join(OUT_DIR, f)).size} bytes)`)
      .join('\n')
);
