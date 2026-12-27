#!/usr/bin/env node
/**
 * Generate Anvel app icons & UI brand marks from assets/icons/logo-source.jpg:
 * - assets/icons/icon.png (1024x1024 macOS/Windows squircle app icon)
 * - assets/icons/icon.ico (16/32/48/64/128/256 PNG-in-ICO for Windows)
 * - assets/icons/icon.icns (via iconutil on macOS, pure JS fallback otherwise)
 * - src/assets/anvel-icon-128.png (128x128 crisp squircle UI badge)
 * - src/assets/anvel-emblem.png (512x512 alpha-matted iridescent emblem for Oil Intro)
 *
 * Pure Node.js + repo's zero-dep pixel codec (works identically on macOS, Windows, and Linux CI).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { decodeImageBuffer } from '../server/pixel-codec.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'assets', 'icons');
const SRC_ASSETS_DIR = path.join(ROOT, 'src', 'assets');
const SOURCE_PATH = path.join(OUT_DIR, 'logo-source.jpg');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(SRC_ASSETS_DIR, { recursive: true });

if (!fs.existsSync(SOURCE_PATH)) {
  throw new Error(`Missing master logo artwork: ${SOURCE_PATH}`);
}

const sourceDecoded = decodeImageBuffer(fs.readFileSync(SOURCE_PATH));
const SRC_W = sourceDecoded.width;
const SRC_H = sourceDecoded.height;
const SRC_DATA = sourceDecoded.data;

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
 * Area-averaged bilinear sampling from source RGBA buffer over box [x0..x1, y0..y1].
 */
function sampleBox(data, w, h, x0, y0, x1, y1, out) {
  const ix0 = Math.max(0, Math.floor(x0));
  const iy0 = Math.max(0, Math.floor(y0));
  const ix1 = Math.min(w - 1, Math.ceil(x1) - 1);
  const iy1 = Math.min(h - 1, Math.ceil(y1) - 1);
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  let wSum = 0;

  for (let y = iy0; y <= iy1; y += 1) {
    const wy = Math.max(0, Math.min(y + 1, y1) - Math.max(y, y0));
    if (wy <= 0) continue;
    for (let x = ix0; x <= ix1; x += 1) {
      const wx = Math.max(0, Math.min(x + 1, x1) - Math.max(x, x0));
      const wt = wx * wy;
      if (wt <= 0) continue;
      const idx = (y * w + x) * 4;
      const pa = data[idx + 3] / 255;
      r += data[idx] * pa * wt;
      g += data[idx + 1] * pa * wt;
      b += data[idx + 2] * pa * wt;
      a += pa * wt;
      wSum += wt;
    }
  }

  if (wSum <= 0 || a <= 1e-6) {
    out[0] = out[1] = out[2] = out[3] = 0;
    return;
  }
  out[0] = r / a;
  out[1] = g / a;
  out[2] = b / a;
  out[3] = a / wSum;
}

/**
 * Downsample RGBA image cleanly with premultiplied area averaging.
 */
function downsampleRgba(src, srcW, srcH, dstW, dstH) {
  const dst = Buffer.alloc(dstW * dstH * 4);
  const sx = srcW / dstW;
  const sy = srcH / dstH;
  const tmp = [0, 0, 0, 0];
  for (let y = 0; y < dstH; y += 1) {
    const y0 = y * sy;
    const y1 = (y + 1) * sy;
    for (let x = 0; x < dstW; x += 1) {
      sampleBox(src, srcW, srcH, x * sx, y0, (x + 1) * sx, y1, tmp);
      const idx = (y * dstW + x) * 4;
      dst[idx] = Math.round(Math.min(255, Math.max(0, tmp[0])));
      dst[idx + 1] = Math.round(Math.min(255, Math.max(0, tmp[1])));
      dst[idx + 2] = Math.round(Math.min(255, Math.max(0, tmp[2])));
      dst[idx + 3] = Math.round(Math.min(255, Math.max(0, tmp[3] * 255)));
    }
  }
  return dst;
}

/**
 * Render 1024x1024 macOS/Windows squircle app icon directly from logo-source.jpg.
 * Gently zooms crop (88% of source span) so the holographic horns+halo sit bold & centered
 * with generous breathing room inside the Apple-standard 896x896 (rx=200) squircle.
 */
function renderAppIcon1024() {
  const size = 1024;
  const buf = Buffer.alloc(size * size * 4);
  const aa = 1.05;

  // Map squircle inner rect [64..960] -> centered crop of source image
  const cropSpan = Math.min(SRC_W, SRC_H) * 0.88;
  const cropX0 = (SRC_W - cropSpan) * 0.5;
  const cropY0 = (SRC_H - cropSpan) * 0.5;
  const srcPerDst = cropSpan / 896;

  const pxOut = [0, 0, 0, 0];
  const sample = [0, 0, 0, 0];

  for (let y = 0; y < size; y += 1) {
    const wy = y + 0.5;
    for (let x = 0; x < size; x += 1) {
      const wx = x + 0.5;
      pxOut[0] = 0;
      pxOut[1] = 0;
      pxOut[2] = 0;
      pxOut[3] = 0;

      // Subtle floating shadow matching macOS Dock elevation
      const shadowDist = sdRoundedBox(wx, wy - 10, 512, 512, 448, 448, 200);
      if (shadowDist < 36) {
        const sAlpha = (1 - smoothstep(-8, 36, shadowDist)) * 0.28;
        blendOver(pxOut, 0, 0, 0, sAlpha);
      }

      // Main squircle container
      const bgDist = sdRoundedBox(wx, wy, 512, 512, 448, 448, 200);
      const bgCov = 1 - smoothstep(-aa, aa, bgDist);
      if (bgCov > 0.001) {
        const sx0 = cropX0 + (x - 64) * srcPerDst;
        const sy0 = cropY0 + (y - 64) * srcPerDst;
        sampleBox(SRC_DATA, SRC_W, SRC_H, sx0, sy0, sx0 + srcPerDst, sy0 + srcPerDst, sample);
        let r = sample[0];
        let g = sample[1];
        let b = sample[2];

        // Subtle glass top-to-bottom inner rim highlight
        const rimDist = Math.abs(bgDist + 3.5) - 3.5;
        const rimStrength = 0.05 + 0.14 * (1 - clamp01((wy - 64) / 896));
        const rimCov = (1 - smoothstep(-aa, aa, rimDist)) * rimStrength;
        r += (255 - r) * rimCov;
        g += (255 - g) * rimCov;
        b += (255 - b) * rimCov;

        blendOver(pxOut, r, g, b, bgCov);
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

/**
 * Extract crisp alpha-matted iridescent Anvel emblem (512x512, transparent background)
 * by estimating the smooth radial dark backdrop profile and applying soft chroma-preserving
 * unpremultiplication on edges so the halo+horns float seamlessly on dark canvas & Oil Intro.
 */
function renderTransparentEmblem512() {
  const cx = SRC_W * 0.5;
  const cy = SRC_H * 0.5;
  const maxR = Math.ceil(Math.hypot(cx, cy));
  const bins = 64;
  const binR = Array.from({ length: bins }, () => []);
  const binG = Array.from({ length: bins }, () => []);
  const binB = Array.from({ length: bins }, () => []);

  // Sample radial background color using low-percentile pixels (background dominates each annulus)
  const stride = 6;
  for (let y = 0; y < SRC_H; y += stride) {
    for (let x = 0; x < SRC_W; x += stride) {
      const idx = (y * SRC_W + x) * 4;
      const r = SRC_DATA[idx];
      const g = SRC_DATA[idx + 1];
      const b = SRC_DATA[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      if (lum > 72) continue; // ignore foreground metal
      const dist = Math.hypot(x - cx, y - cy);
      const bi = Math.min(bins - 1, Math.floor((dist / maxR) * bins));
      binR[bi].push(r);
      binG[bi].push(g);
      binB[bi].push(b);
    }
  }

  const median = (arr, fallback) => {
    if (!arr.length) return fallback;
    arr.sort((a, b) => a - b);
    return arr[Math.floor(arr.length * 0.5)];
  };

  const bgProfR = new Float32Array(bins);
  const bgProfG = new Float32Array(bins);
  const bgProfB = new Float32Array(bins);
  let lastR = 36;
  let lastG = 42;
  let lastB = 64;
  for (let i = 0; i < bins; i += 1) {
    bgProfR[i] = lastR = median(binR[i], lastR);
    bgProfG[i] = lastG = median(binG[i], lastG);
    bgProfB[i] = lastB = median(binB[i], lastB);
  }

  const getBg = (x, y) => {
    const dist = Math.hypot(x - cx, y - cy);
    const f = Math.min(bins - 1.001, (dist / maxR) * bins);
    const i0 = Math.floor(f);
    const i1 = Math.min(bins - 1, i0 + 1);
    const t = f - i0;
    return [
      bgProfR[i0] + (bgProfR[i1] - bgProfR[i0]) * t,
      bgProfG[i0] + (bgProfG[i1] - bgProfG[i0]) * t,
      bgProfB[i0] + (bgProfB[i1] - bgProfB[i0]) * t,
    ];
  };

  // Crop tightly around emblem with balanced square padding: emblem is x[275..1724], y[505..1496]
  const cropSpan = 1600;
  const x0 = Math.round((SRC_W - cropSpan) * 0.5);
  const y0 = Math.round((SRC_H - cropSpan) * 0.5);

  // Build full-res cropped RGBA with clean alpha matte
  const matte = Buffer.alloc(cropSpan * cropSpan * 4);
  for (let ly = 0; ly < cropSpan; ly += 1) {
    const sy = y0 + ly;
    for (let lx = 0; lx < cropSpan; lx += 1) {
      const sx = x0 + lx;
      const sIdx = (sy * SRC_W + sx) * 4;
      const r = SRC_DATA[sIdx];
      const g = SRC_DATA[sIdx + 1];
      const b = SRC_DATA[sIdx + 2];
      const [br, bg, bb] = getBg(sx, sy);

      const dr = Math.max(0, r - br);
      const dg = Math.max(0, g - bg);
      const db = Math.max(0, b - bb);
      const delta = Math.hypot(dr, dg, db);

      // Background noise sits at delta < 16; crisp beveled emblem edges ramp cleanly 18..58
      const alpha = smoothstep(18, 56, delta);
      const dIdx = (ly * cropSpan + lx) * 4;
      if (alpha <= 0.002) {
        matte[dIdx] = matte[dIdx + 1] = matte[dIdx + 2] = matte[dIdx + 3] = 0;
      } else {
        // Color decontamination on semi-transparent fringe: fg = (px - (1-a)*bg) / a
        const invA = 1 / Math.max(alpha, 0.15);
        const fr = (r - (1 - alpha) * br) * invA;
        const fg = (g - (1 - alpha) * bg) * invA;
        const fb = (b - (1 - alpha) * bb) * invA;
        matte[dIdx] = Math.round(Math.min(255, Math.max(0, fr)));
        matte[dIdx + 1] = Math.round(Math.min(255, Math.max(0, fg)));
        matte[dIdx + 2] = Math.round(Math.min(255, Math.max(0, fb)));
        matte[dIdx + 3] = Math.round(Math.min(255, Math.max(0, alpha * 255)));
      }
    }
  }

  return downsampleRgba(matte, cropSpan, cropSpan, 512, 512);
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
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', compressed),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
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
    dir.writeUInt16LE(1, 4);
    dir.writeUInt16LE(32, 6);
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

// 1. Render 1024x1024 squircle app icon + downsampled pyramid
const icon1024Rgba = renderAppIcon1024();
const sizes = [16, 32, 48, 64, 128, 256, 512, 1024];
const pngMap = new Map();
for (const size of sizes) {
  const rgba = size === 1024 ? icon1024Rgba : downsampleRgba(icon1024Rgba, 1024, 1024, size, size);
  pngMap.set(size, encodePng(size, size, rgba));
}

// Write 1024px app icon PNG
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
  const iconsetDir = path.join(os.tmpdir(), `AnvelIcon-${process.pid}-${Date.now()}.iconset`);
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

// 2. Write UI brand assets for Vite single-file bundling
const uiIconPath = path.join(SRC_ASSETS_DIR, 'anvel-icon-128.png');
fs.writeFileSync(uiIconPath, pngMap.get(128));

const emblemRgba = renderTransparentEmblem512();
const emblemPath = path.join(SRC_ASSETS_DIR, 'anvel-emblem.png');
fs.writeFileSync(emblemPath, encodePng(512, 512, emblemRgba));

// Remove legacy geometric M icon.svg if present
const legacySvg = path.join(OUT_DIR, 'icon.svg');
if (fs.existsSync(legacySvg)) {
  fs.rmSync(legacySvg, { force: true });
}

console.log(
  `Generated Anvel icons & UI brand assets:\n` +
    [pngPath, icoPath, icnsPath, uiIconPath, emblemPath]
      .map((f) => `  - ${path.relative(ROOT, f)} (${fs.statSync(f).size} bytes)`)
      .join('\n')
);
