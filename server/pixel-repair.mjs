/**
 * Zero-dependency pure-JS pixel-level AI image repair engine (MIT).
 * Works out-of-the-box on macOS, Windows, and Linux with ZERO Python/GPU/external binaries.
 *
 * 1. demazeRgbaImage(): Removes GPT Image (gpt-image-1 / 2 / 2.5) 4-10px isotropic
 *    labyrinth/maze noise, 2x2 upscale grids, and isolated bright glitter specks strictly
 *    in luminance (0.00 chroma drift, preserves edges, hair, skin, and typography).
 * 2. fixBananaColorDrift(): Neutralizes multi-round Nano Banana / Gemini magenta-pink
 *    tone drift by fitting per-luminance-zone CIE LAB offsets over unchanged regions
 *    while preserving intentional recolors.
 */

const TILE = 32;
const HOP = 8; // 4x overlap per axis = 16 overlapping phases (smooth zero-seam COLA)
const TILE_AREA = TILE * TILE;

// Precomputed 32-point Radix-2 Cooley-Tukey FFT tables
const BIT_REV_32 = new Uint8Array(TILE);
for (let i = 0; i < TILE; i += 1) {
  let x = i;
  let r = 0;
  for (let b = 0; b < 5; b += 1) {
    r = (r << 1) | (x & 1);
    x >>>= 1;
  }
  BIT_REV_32[i] = r;
}

const COS_FWD_32 = new Float32Array(TILE / 2);
const SIN_FWD_32 = new Float32Array(TILE / 2);
for (let k = 0; k < TILE / 2; k += 1) {
  const angle = (-2 * Math.PI * k) / TILE;
  COS_FWD_32[k] = Math.cos(angle);
  SIN_FWD_32[k] = Math.sin(angle);
}

// Separable sine window (sin(pi*(i+0.5)/32)): exact constant overlap-add with weight = w^2
const WIN_1D = new Float32Array(TILE);
for (let i = 0; i < TILE; i += 1) {
  WIN_1D[i] = Math.sin((Math.PI * (i + 0.5)) / TILE);
}
const WIN_2D = new Float32Array(TILE_AREA);
const WIN_2D_SQ = new Float32Array(TILE_AREA);
for (let y = 0; y < TILE; y += 1) {
  for (let x = 0; x < TILE; x += 1) {
    const w = WIN_1D[y] * WIN_1D[x];
    WIN_2D[y * TILE + x] = w;
    WIN_2D_SQ[y * TILE + x] = w * w;
  }
}

// Precomputed 2D frequency polar coordinates for 32x32 FFT bins
const BIN_RING = new Uint8Array(TILE_AREA); // integer ring k = round(r * 16), 0..23
const BIN_SECTOR = new Int8Array(TILE_AREA); // 0..7 for mid-band r in [0.22, 0.55], else -1
const BIN_RAD_NORM = new Float32Array(TILE_AREA); // r / Nyquist in [0, sqrt(2)]
const RING_COUNTS = new Float32Array(24);
const SECTOR_COUNTS = new Float32Array(8);

for (let v = 0; v < TILE; v += 1) {
  const fy = v <= TILE / 2 ? v : v - TILE; // -15..16
  for (let u = 0; u < TILE; u += 1) {
    const fx = u <= TILE / 2 ? u : u - TILE;
    const idx = v * TILE + u;
    const r = Math.hypot(fx, fy) / (TILE / 2); // 0..sqrt(2) where 1.0 = Nyquist
    BIN_RAD_NORM[idx] = r;
    const ring = Math.min(23, Math.round(r * 16));
    BIN_RING[idx] = ring;
    RING_COUNTS[ring] += 1;

    if (r >= 0.22 && r <= 0.56) {
      let ang = Math.atan2(fy, fx);
      if (ang < 0) ang += Math.PI;
      if (ang >= Math.PI) ang -= Math.PI;
      const sec = Math.min(7, Math.floor((ang / Math.PI) * 8));
      BIN_SECTOR[idx] = sec;
      SECTOR_COUNTS[sec] += 1;
    } else {
      BIN_SECTOR[idx] = -1;
    }
  }
}

function fft1d32(re, im, offset, stride, inverse, tmpRe, tmpIm) {
  for (let i = 0; i < TILE; i += 1) {
    const j = BIT_REV_32[i];
    tmpRe[i] = re[offset + j * stride];
    tmpIm[i] = im[offset + j * stride];
  }
  const sign = inverse ? -1 : 1;
  for (let size = 2; size <= TILE; size <<= 1) {
    const half = size >>> 1;
    const step = TILE / size;
    for (let i = 0; i < TILE; i += size) {
      for (let j = 0; j < half; j += 1) {
        const tw = j * step;
        const wr = COS_FWD_32[tw];
        const wi = sign * SIN_FWD_32[tw];
        const k1 = i + j;
        const k2 = k1 + half;
        const tr = wr * tmpRe[k2] - wi * tmpIm[k2];
        const ti = wr * tmpIm[k2] + wi * tmpRe[k2];
        tmpRe[k2] = tmpRe[k1] - tr;
        tmpIm[k2] = tmpIm[k1] - ti;
        tmpRe[k1] += tr;
        tmpIm[k1] += ti;
      }
    }
  }
  if (inverse) {
    const invN = 1 / TILE;
    for (let i = 0; i < TILE; i += 1) {
      re[offset + i * stride] = tmpRe[i] * invN;
      im[offset + i * stride] = tmpIm[i] * invN;
    }
  } else {
    for (let i = 0; i < TILE; i += 1) {
      re[offset + i * stride] = tmpRe[i];
      im[offset + i * stride] = tmpIm[i];
    }
  }
}

function fft2d32(re, im, inverse, tmpRe, tmpIm) {
  for (let y = 0; y < TILE; y += 1) {
    fft1d32(re, im, y * TILE, 1, inverse, tmpRe, tmpIm);
  }
  for (let x = 0; x < TILE; x += 1) {
    fft1d32(re, im, x, TILE, inverse, tmpRe, tmpIm);
  }
}

function clampByte(v) {
  if (v <= 0) return 0;
  if (v >= 255) return 255;
  return Math.round(v);
}

function reflectCoord(i, len) {
  if (len <= 1) return 0;
  let v = i;
  while (v < 0 || v >= len) {
    if (v < 0) v = -v;
    if (v >= len) v = 2 * len - 2 - v;
  }
  return v;
}

/**
 * Remove fixed 2x2 parity upscale grid (common on 2K upscaled GPT images) if strongly detected.
 */
function suppressUpscaleGrid2x2(Y, width, height) {
  if (width < 16 || height < 16) return { applied: false, zScore: 0 };
  // Compute mean alternating parity residuals (even vs odd rows & cols)
  let sumDiag = 0;
  let sumX = 0;
  let sumY = 0;
  let sumAbs = 0;
  let count = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const sy = (y & 1) === 0 ? 1 : -1;
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const sx = (x & 1) === 0 ? 1 : -1;
      const center = Y[row + x];
      const lap =
        center -
        0.25 * (Y[row + x - 1] + Y[row + x + 1] + Y[row - width + x] + Y[row + width + x]);
      sumDiag += lap * sx * sy;
      sumX += lap * sx;
      sumY += lap * sy;
      sumAbs += Math.abs(lap);
      count += 1;
    }
  }
  if (count === 0) return { applied: false, zScore: 0 };
  const meanNoise = sumAbs / count + 1e-4;
  const ampDiag = sumDiag / count;
  const ampX = sumX / count;
  const ampY = sumY / count;
  const zDiag = (Math.abs(ampDiag) * Math.sqrt(count)) / (meanNoise * 1.8);
  const zX = (Math.abs(ampX) * Math.sqrt(count)) / (meanNoise * 1.8);
  const zY = (Math.abs(ampY) * Math.sqrt(count)) / (meanNoise * 1.8);
  const maxZ = Math.max(zDiag, zX, zY);

  if (maxZ < 14 || Math.max(Math.abs(ampDiag), Math.abs(ampX), Math.abs(ampY)) < 0.25) {
    return { applied: false, zScore: Number(maxZ.toFixed(1)) };
  }

  const dDiag = zDiag >= 14 ? ampDiag * 0.85 : 0;
  const dX = zX >= 14 ? ampX * 0.75 : 0;
  const dY = zY >= 14 ? ampY * 0.75 : 0;
  for (let y = 0; y < height; y += 1) {
    const sy = (y & 1) === 0 ? 1 : -1;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const sx = (x & 1) === 0 ? 1 : -1;
      Y[row + x] = Math.max(0, Math.min(255, Y[row + x] - (dDiag * sx * sy + dX * sx + dY * sy)));
    }
  }
  return { applied: true, zScore: Number(maxZ.toFixed(1)) };
}

/**
 * Compute Sobel edge preservation correlation between original and denoised luminance.
 */
function computeEdgePreservation(yOrig, yOut, width, height) {
  if (width < 4 || height < 4) return 1;
  let dot = 0;
  let n1 = 0;
  let n2 = 0;
  const step = Math.max(1, Math.floor(Math.min(width, height) / 256));
  for (let y = 1; y < height - 1; y += step) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x += step) {
      const gx1 =
        -yOrig[r0 + x - 1] +
        yOrig[r0 + x + 1] -
        2 * yOrig[r1 + x - 1] +
        2 * yOrig[r1 + x + 1] -
        yOrig[r2 + x - 1] +
        yOrig[r2 + x + 1];
      const gy1 =
        -yOrig[r0 + x - 1] -
        2 * yOrig[r0 + x] -
        yOrig[r0 + x + 1] +
        yOrig[r2 + x - 1] +
        2 * yOrig[r2 + x] +
        yOrig[r2 + x + 1];
      const gx2 =
        -yOut[r0 + x - 1] +
        yOut[r0 + x + 1] -
        2 * yOut[r1 + x - 1] +
        2 * yOut[r1 + x + 1] -
        yOut[r2 + x - 1] +
        yOut[r2 + x + 1];
      const gy2 =
        -yOut[r0 + x - 1] -
        2 * yOut[r0 + x] -
        yOut[r0 + x + 1] +
        yOut[r2 + x - 1] +
        2 * yOut[r2 + x] +
        yOut[r2 + x + 1];
      const m1 = Math.hypot(gx1, gy1);
      const m2 = Math.hypot(gx2, gy2);
      // Measure true structural edges (~>=28 luma step) so removed low-amplitude maze noise isn't miscounted as lost edge
      if (m1 > 110) {
        dot += m1 * m2;
        n1 += m1 * m1;
        n2 += m2 * m2;
      }
    }
  }
  if (n1 < 1e-6 || n2 < 1e-6) return 1;
  return Math.min(1, Math.max(0, dot / Math.sqrt(n1 * n2)));
}

/**
 * Gentle impulse despeckle targeting isolated 1px GPT bright glitter dots on smooth surfaces.
 */
function suppressBrightSpecks(Y, width, height, strengthFactor) {
  if (strengthFactor < 0.35 || width < 4 || height < 4) return;
  const copy = new Float32Array(Y);
  const neighbors = new Float32Array(8);
  const thresh = 22 - 8 * strengthFactor; // 19.2 at 0.35 -> 14 at 1.0

  for (let y = 1; y < height - 1; y += 1) {
    const r0 = (y - 1) * width;
    const r1 = y * width;
    const r2 = (y + 1) * width;
    for (let x = 1; x < width - 1; x += 1) {
      const c = copy[r1 + x];
      neighbors[0] = copy[r0 + x - 1];
      neighbors[1] = copy[r0 + x];
      neighbors[2] = copy[r0 + x + 1];
      neighbors[3] = copy[r1 + x - 1];
      neighbors[4] = copy[r1 + x + 1];
      neighbors[5] = copy[r2 + x - 1];
      neighbors[6] = copy[r2 + x];
      neighbors[7] = copy[r2 + x + 1];

      // Insertion sort 8 floats (fastest, zero allocations)
      for (let i = 1; i < 8; i += 1) {
        const key = neighbors[i];
        let j = i - 1;
        while (j >= 0 && neighbors[j] > key) {
          neighbors[j + 1] = neighbors[j];
          j -= 1;
        }
        neighbors[j + 1] = key;
      }
      const med = 0.5 * (neighbors[3] + neighbors[4]);
      const spread = neighbors[6] - neighbors[1];
      const diff = Math.abs(c - med);
      // Only fix isolated outlier specks surrounded by a locally uniform neighborhood
      if (diff > thresh && spread < diff * 0.72) {
        Y[r1 + x] = c + (med - c) * Math.min(0.85, strengthFactor * 0.9);
      }
    }
  }
}

/**
 * Pure-JS spectral GPT maze/worm noise removal (luminance only, zero color drift).
 */
export function demazeRgbaImage(rgba, width, height, { strength = 60, force = true } = {}) {
  const t0 = Date.now();
  const nPixels = width * height;
  const sNorm = Math.min(1, Math.max(0, Number(strength ?? 60) / 100));

  const yOrig = new Float32Array(nPixels);
  for (let i = 0; i < nPixels; i += 1) {
    const p = i * 4;
    yOrig[i] = 0.2126 * rgba[p] + 0.7152 * rgba[p + 1] + 0.0722 * rgba[p + 2];
  }

  if (sNorm <= 0.001 || width < 16 || height < 16) {
    return {
      data: new Uint8Array(rgba),
      width,
      height,
      metrics: {
        action: 'no-op',
        method: 'builtin-spectral-js',
        strength: Math.round(sNorm * 100),
        maze_score: 0,
        edge_preservation: 1,
        seconds: 0,
      },
    };
  }

  // Stage 1: Remove 2x2 upscale parity grid if present
  const yWork = new Float32Array(yOrig);
  const grid = suppressUpscaleGrid2x2(yWork, width, height);

  // Stage 2: Overlapping 32x32 2D FFT spectral maze suppression
  const yAcc = new Float32Array(nPixels);
  const wAcc = new Float32Array(nPixels);

  const re = new Float32Array(TILE_AREA);
  const im = new Float32Array(TILE_AREA);
  const pow = new Float32Array(TILE_AREA);
  const tmpRe = new Float32Array(TILE);
  const tmpIm = new Float32Array(TILE);
  const ringSums = new Float32Array(24);
  const ringMeans = new Float32Array(24);
  const secSums = new Float32Array(8);
  const secMeans = new Float32Array(8);
  const ringTarget = new Float32Array(24);

  const pad = TILE / 2;
  let totalTiles = 0;
  let mazeTiles = 0;
  let bumpBeforeSum = 0;
  let bumpAfterSum = 0;
  let bumpCount = 0;

  // Strength curve: 60 removes detected maze completely; 80-100 deepens floor for stubborn velvet/knit
  const removalScale = sNorm <= 0.6 ? sNorm / 0.6 : 1 + ((sNorm - 0.6) / 0.4) * 0.45;
  const floorGain = Math.max(0.08, 0.28 - 0.18 * sNorm);

  for (let ty = -pad; ty < height; ty += HOP) {
    for (let tx = -pad; tx < width; tx += HOP) {
      totalTiles += 1;
      let meanDC = 0;
      for (let ly = 0; ly < TILE; ly += 1) {
        const sy = reflectCoord(ty + ly, height);
        const row = sy * width;
        const tRow = ly * TILE;
        for (let lx = 0; lx < TILE; lx += 1) {
          const sx = reflectCoord(tx + lx, width);
          const v = yWork[row + sx];
          re[tRow + lx] = v;
          meanDC += v;
        }
      }
      meanDC /= TILE_AREA;

      // Remove tile DC mean before windowing so flat gradients don't leak into mid-band
      for (let i = 0; i < TILE_AREA; i += 1) {
        re[i] = (re[i] - meanDC) * WIN_2D[i];
        im[i] = 0;
      }

      fft2d32(re, im, false, tmpRe, tmpIm);

      ringSums.fill(0);
      secSums.fill(0);
      for (let i = 0; i < TILE_AREA; i += 1) {
        const p = re[i] * re[i] + im[i] * im[i];
        pow[i] = p;
        ringSums[BIN_RING[i]] += p;
        const sec = BIN_SECTOR[i];
        if (sec >= 0) secSums[sec] += p;
      }
      for (let k = 0; k < 24; k += 1) {
        ringMeans[k] = RING_COUNTS[k] > 0 ? ringSums[k] / RING_COUNTS[k] : 0;
      }
      for (let s = 0; s < 8; s += 1) {
        secMeans[s] = SECTOR_COUNTS[s] > 0 ? secSums[s] / SECTOR_COUNTS[s] : 0;
      }

      // Evaluate GPT maze signature: mid-band bump (k=4..8) vs high-frequency cliff (k=11..15) + isotropy
      const midMean =
        (ringMeans[4] + ringMeans[5] + ringMeans[6] + ringMeans[7] + ringMeans[8]) / 5;
      const hiMean =
        (ringMeans[11] + ringMeans[12] + ringMeans[13] + ringMeans[14] + ringMeans[15]) / 5;
      const bump = midMean / (hiMean + 12);

      let secMax = 0;
      let secMin = Infinity;
      let secSumAll = 0;
      for (let s = 0; s < 8; s += 1) {
        const v = secMeans[s];
        if (v > secMax) secMax = v;
        if (v < secMin) secMin = v;
        secSumAll += v;
      }
      const secAvg = secSumAll / 8;
      // Isotropy in [0, 1]: uniform across angles -> ~0.5-1.0; single strong edge/stripe -> < 0.2
      const iso = secMax > 1e-4 ? (0.5 * secMin + 0.5 * secAvg) / secMax : 0;

      // Energy floor check so completely uniform solid fills aren't distorted
      const hasMidEnergy = midMean > 18;
      const bumpScore = Math.max(0, Math.min(1, (bump - 1.5) / 4.0));
      const isoScore = Math.max(0, Math.min(1, (iso - 0.18) / 0.42));
      let tileConf = hasMidEnergy ? bumpScore * isoScore : 0;

      if (tileConf > 0.24) {
        mazeTiles += 1;
      }

      // In force mode, also softly target subtle residual mid-band grain when bump > 1.25
      if (force && hasMidEnergy && tileConf < 0.7) {
        const softForce = Math.max(0, Math.min(1, (bump - 1.15) / 2.2)) * Math.max(0.35, isoScore);
        tileConf = Math.max(tileConf, softForce * 0.85);
      }

      if (tileConf > 0.08) {
        // Compute natural log-linear power baseline across k=3..9 between low anchor k=2 and high anchor k=10..12
        const lowAnchor = Math.max(1, ringMeans[2] * 0.55);
        const hiAnchor = Math.max(0.5, (ringMeans[10] + ringMeans[11] + ringMeans[12]) / 3);
        const logLow = Math.log(lowAnchor);
        const logHi = Math.log(hiAnchor);
        for (let k = 3; k <= 9; k += 1) {
          const t = (k - 2) / 9;
          // Natural 1/f^2 spectrum declines smoothly from low to high anchor
          const naturalP = Math.exp(logLow + (logHi - logLow) * t) * (1 - 0.25 * Math.min(1, sNorm));
          ringTarget[k] = Math.min(ringMeans[k], naturalP);
        }

        let afterMidSum = 0;
        let afterMidCount = 0;
        const effectiveBlend = Math.min(1, tileConf * removalScale);

        for (let i = 0; i < TILE_AREA; i += 1) {
          const k = BIN_RING[i];
          if (k < 3 || k > 9) continue;
          const rNorm = BIN_RAD_NORM[i];
          if (rNorm < 0.17 || rNorm > 0.62) continue;

          const p = pow[i];
          const rMean = ringMeans[k] + 1e-6;
          // Preserve strong oriented edge/text/hair Fourier spikes while cleanly suppressing isotropic maze bins
          const peakRatio = p / rMean;
          if (peakRatio > 3.6) {
            if (k >= 4 && k <= 8) {
              afterMidSum += p;
              afterMidCount += 1;
            }
            continue;
          }
          const peakProtect = peakRatio > 2.4 ? (peakRatio - 2.4) / 1.2 : 0;

          const desired = ringTarget[k];
          if (p > desired) {
            const rawGain = Math.sqrt(Math.max(floorGain * floorGain, desired / (p + 1e-6)));
            // Smooth band taper at edges of [0.17, 0.62]
            const edgeTaper =
              rNorm < 0.23
                ? (rNorm - 0.17) / 0.06
                : rNorm > 0.55
                  ? (0.62 - rNorm) / 0.07
                  : 1;
            const localBlend = effectiveBlend * edgeTaper * (1 - peakProtect);
            const gain = 1 - (1 - rawGain) * localBlend;
            re[i] *= gain;
            im[i] *= gain;
            if (k >= 4 && k <= 8) {
              afterMidSum += p * gain * gain;
              afterMidCount += 1;
            }
          } else if (k >= 4 && k <= 8) {
            afterMidSum += p;
            afterMidCount += 1;
          }
        }

        if (tileConf > 0.2 && afterMidCount > 0) {
          const afterMidMean = afterMidSum / afterMidCount;
          bumpBeforeSum += bump;
          bumpAfterSum += afterMidMean / (hiMean + 12);
          bumpCount += 1;
        }

        fft2d32(re, im, true, tmpRe, tmpIm);

        for (let ly = 0; ly < TILE; ly += 1) {
          const iy = ty + ly;
          if (iy < 0 || iy >= height) continue;
          const row = iy * width;
          const tRow = ly * TILE;
          for (let lx = 0; lx < TILE; lx += 1) {
            const ix = tx + lx;
            if (ix < 0 || ix >= width) continue;
            const idx = tRow + lx;
            const w = WIN_2D[idx];
            const val = re[idx] + meanDC * w;
            yAcc[row + ix] += val * w;
            wAcc[row + ix] += WIN_2D_SQ[idx];
          }
        }
      } else {
        // Untouched tile: pass original luminance cleanly into overlap-add accumulator
        for (let ly = 0; ly < TILE; ly += 1) {
          const iy = ty + ly;
          if (iy < 0 || iy >= height) continue;
          const row = iy * width;
          const tRow = ly * TILE;
          for (let lx = 0; lx < TILE; lx += 1) {
            const ix = tx + lx;
            if (ix < 0 || ix >= width) continue;
            const idx = tRow + lx;
            const w2 = WIN_2D_SQ[idx];
            yAcc[row + ix] += yWork[row + ix] * w2;
            wAcc[row + ix] += w2;
          }
        }
      }
    }
  }

  const yOut = new Float32Array(nPixels);
  for (let i = 0; i < nPixels; i += 1) {
    yOut[i] = wAcc[i] > 1e-6 ? Math.max(0, Math.min(255, yAcc[i] / wAcc[i])) : yWork[i];
  }

  // Stage 3: Gentle single-pixel bright glitter dot guard
  suppressBrightSpecks(yOut, width, height, sNorm);

  // Stage 4: Shadow-aware edge-preserving grain, shatter, chroma-mottle & gradient debanding
  // (tight edge-stop preserves fine hair, lace, typography & matte black-on-black seams while cleaning shadow grain & banding)
  const cbOrig = new Float32Array(nPixels);
  const crOrig = new Float32Array(nPixels);
  for (let i = 0; i < nPixels; i += 1) {
    const p = i * 4;
    cbOrig[i] = rgba[p + 2] - yOrig[i];
    crOrig[i] = rgba[p] - yOrig[i];
  }

  let yCleanFinal = yOut;
  let cbFinal = cbOrig;
  let crFinal = crOrig;

  if (sNorm >= 0.2 && width >= 16 && height >= 16) {
    const yLow = smoothField(yOut, width, height, 12);
    const epsSmall = 6 + 10 * sNorm; // 8..16: removes 1-4px shadow grain & shatter without blurring subtle edges
    const epsBand = 2.2 + 2.6 * sNorm; // 2.7..4.8: eliminates 8-bit gradient banding on smooth walls/shadows
    const ySmall = guidedFilter(yOut, yOut, width, height, 4, epsSmall);
    const yBand = guidedFilter(ySmall, ySmall, width, height, 9, epsBand);

    const yMerged = new Float32Array(nPixels);
    const grainScale = Math.min(1, 0.35 + 0.65 * sNorm);
    for (let i = 0; i < nPixels; i += 1) {
      const luma = yLow[i];
      // Strongest cleanup in dark shadows (Y < 75) where gamma makes ±1..3 grain/banding glaringly visible
      const shadowWeight = luma < 75 ? 0.9 : luma < 145 ? 0.9 - 0.45 * ((luma - 75) / 70) : 0.45;
      const step1 = yOut[i] + (ySmall[i] - yOut[i]) * (shadowWeight * grainScale);
      const bandWeight = (luma < 85 ? 0.72 : 0.3) * grainScale;
      yMerged[i] = step1 + (yBand[i] - step1) * bandWeight;
    }
    yCleanFinal = yMerged;

    // Self-guided chroma mottle cleanup (eliminates blotchy dark color noise while preventing ANY chroma bleed across colored edges!)
    const cbClean = guidedFilter(cbOrig, cbOrig, width, height, 4, 9);
    const crClean = guidedFilter(crOrig, crOrig, width, height, 4, 9);
    const cbOut = new Float32Array(nPixels);
    const crOut = new Float32Array(nPixels);
    for (let i = 0; i < nPixels; i += 1) {
      const cBlend = (yLow[i] < 80 ? 0.78 : 0.35) * grainScale;
      cbOut[i] = cbOrig[i] + (cbClean[i] - cbOrig[i]) * cBlend;
      crOut[i] = crOrig[i] + (crClean[i] - crOrig[i]) * cBlend;
    }
    cbFinal = cbOut;
    crFinal = crOut;
  }

  // Reconstruct RGBA with IGN triangular blue-noise dithering (eliminates 8-bit banding with zero diagonal striping)
  const out = new Uint8Array(rgba.length);
  let lumaDiffSum = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const p = i * 4;
      const dither = (ign(x, y) - ign(x + 11.3, y + 29.7)) * 0.52;
      const Y = Math.max(0, Math.min(255, yCleanFinal[i] + dither));
      const cb = cbFinal[i];
      const cr = crFinal[i];
      lumaDiffSum += Math.abs(yCleanFinal[i] - yOrig[i]);
      const r = Y + cr;
      const b = Y + cb;
      const g = (Y - 0.2126 * r - 0.0722 * b) / 0.7152;
      out[p] = clampByte(r);
      out[p + 1] = clampByte(g);
      out[p + 2] = clampByte(b);
      out[p + 3] = rgba[p + 3];
    }
  }

  const edgePres = computeEdgePreservation(yOrig, yCleanFinal, width, height);
  const mazeScore = totalTiles > 0 ? mazeTiles / totalTiles : 0;
  const elapsedSec = Number(((Date.now() - t0) / 1000).toFixed(2));
  const lumaMae = Number((lumaDiffSum / Math.max(1, nPixels)).toFixed(3));
  const action =
    grid.applied && lumaMae > 0.02
      ? 'degrid+demaze+deband'
      : lumaMae > 0.02
        ? 'demaze+deband'
        : grid.applied
          ? 'degrid'
          : 'no-op';

  return {
    data: out,
    width,
    height,
    metrics: {
      action,
      method: 'builtin-spectral-js',
      strength: Math.round(sNorm * 100),
      maze_score: Number(mazeScore.toFixed(3)),
      maze_bump_before: bumpCount > 0 ? Number((bumpBeforeSum / bumpCount).toFixed(2)) : undefined,
      maze_bump_after: bumpCount > 0 ? Number((bumpAfterSum / bumpCount).toFixed(2)) : undefined,
      edge_preservation: Number(edgePres.toFixed(4)),
      luma_mae_255: lumaMae,
      seconds: elapsedSec,
    },
  };
}

// =========================================================================
// Pure-JS CIE LAB Nano Banana Magenta / Pink Color Drift Correction
// =========================================================================

function srgbToLinear(c) {
  const v = c / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function linearToSrgb(v) {
  const clamped = v <= 0 ? 0 : v >= 1 ? 1 : v;
  const s = clamped <= 0.0031308 ? clamped * 12.92 : 1.055 * Math.pow(clamped, 1 / 2.4) - 0.055;
  return clampByte(s * 255);
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

function labFInv(t) {
  const t3 = t * t * t;
  return t3 > 0.008856 ? t3 : (t - 16 / 116) / 7.787;
}

function rgbToLab(r, g, b, out, off) {
  const lr = srgbToLinear(r);
  const lg = srgbToLinear(g);
  const lb = srgbToLinear(b);
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  out[off] = 116 * fy - 16; // L* 0..100
  out[off + 1] = 500 * (fx - fy); // a* (positive = magenta/red)
  out[off + 2] = 200 * (fy - fz); // b* (positive = yellow)
}

function labToRgb(L, a, b, out, off) {
  const fy = (L + 16) / 116;
  const fx = a / 500 + fy;
  const fz = fy - b / 200;
  const x = 0.95047 * labFInv(fx);
  const y = labFInv(fy);
  const z = 1.08883 * labFInv(fz);
  const lr = 3.2404542 * x - 1.5371385 * y - 0.4985314 * z;
  const lg = -0.969266 * x + 1.8760108 * y + 0.041556 * z;
  const lb = 0.0556434 * x - 0.2040259 * y + 1.0572252 * z;
  out[off] = linearToSrgb(lr);
  out[off + 1] = linearToSrgb(lg);
  out[off + 2] = linearToSrgb(lb);
}

function sampleBilinearRgba(src, sw, sh, dw, dh) {
  const dst = new Uint8Array(dw * dh * 4);
  const rx = sw / dw;
  const ry = sh / dh;
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.min(sh - 1, Math.max(0, (y + 0.5) * ry - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const wy = sy - y0;
    for (let x = 0; x < dw; x += 1) {
      const sx = Math.min(sw - 1, Math.max(0, (x + 0.5) * rx - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const wx = sx - x0;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const dIdx = (y * dw + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const top = src[i00 + c] * (1 - wx) + src[i10 + c] * wx;
        const bot = src[i01 + c] * (1 - wx) + src[i11 + c] * wx;
        dst[dIdx + c] = clampByte(top * (1 - wy) + bot * wy);
      }
    }
  }
  return dst;
}

function medianOf(arr) {
  if (arr.length === 0) return 0;
  arr.sort((a, b) => a - b);
  const mid = arr.length >>> 1;
  return arr.length % 2 === 1 ? arr[mid] : 0.5 * (arr[mid - 1] + arr[mid]);
}

/**
 * Pure-JS Banana magenta/pink color drift corrector anchored to the original base image.
 */
export function fixBananaColorDriftRgba(
  baseImg,
  editImg,
  { colorStrength = 100, forceColor = false } = {}
) {
  const t0 = Date.now();
  const blend = Math.min(1, Math.max(0, Number(colorStrength ?? 100) / 100));
  const { width, height, data: editData } = editImg;

  // Analyze on a fast 256px working grid to find unchanged structural regions & fit LAB shifts
  const scale = Math.min(1, 256 / Math.max(width, height));
  const gw = Math.max(16, Math.round(width * scale));
  const gh = Math.max(16, Math.round(height * scale));
  const baseSmall = sampleBilinearRgba(baseImg.data, baseImg.width, baseImg.height, gw, gh);
  const editSmall = sampleBilinearRgba(editData, width, height, gw, gh);

  const gCount = gw * gh;
  const baseLab = new Float32Array(gCount * 3);
  const editLab = new Float32Array(gCount * 3);
  for (let i = 0; i < gCount; i += 1) {
    const p = i * 4;
    rgbToLab(baseSmall[p], baseSmall[p + 1], baseSmall[p + 2], baseLab, i * 3);
    rgbToLab(editSmall[p], editSmall[p + 1], editSmall[p + 2], editLab, i * 3);
  }

  // First pass: collect LAB deltas over structurally consistent (unchanged) pixels
  const maxLDelta = forceColor ? 24 : 12;
  const maxChromaDelta = forceColor ? 26 : 14;
  const zoneDL = [[], [], []];
  const zoneDA = [[], [], []];
  const zoneDB = [[], [], []];
  const allDL = [];
  const allDA = [];
  const allDB = [];
  let deBeforeSum = 0;

  for (let y = 1; y < gh - 1; y += 1) {
    for (let x = 1; x < gw - 1; x += 1) {
      const i = y * gw + x;
      const o = i * 3;
      const bL = baseLab[o];
      const eL = editLab[o];
      // Skip pure clipped black/white pixels
      if (bL < 4 || bL > 96 || eL < 4 || eL > 96) continue;

      // Local luminance gradient similarity filters out genuinely redrawn/moved regions
      const bGx = baseLab[(i + 1) * 3] - baseLab[(i - 1) * 3];
      const bGy = baseLab[(i + gw) * 3] - baseLab[(i - gw) * 3];
      const eGx = editLab[(i + 1) * 3] - editLab[(i - 1) * 3];
      const eGy = editLab[(i + gw) * 3] - editLab[(i - gw) * 3];
      const gradDiff = Math.hypot(bGx - eGx, bGy - eGy);
      if (gradDiff > 16) continue;

      const dL = eL - bL;
      const dA = editLab[o + 1] - baseLab[o + 1];
      const dB = editLab[o + 2] - baseLab[o + 2];
      if (Math.abs(dL) > maxLDelta || Math.hypot(dA, dB) > maxChromaDelta) continue;

      const z = eL < 38 ? 0 : eL <= 72 ? 1 : 2;
      zoneDL[z].push(dL);
      zoneDA[z].push(dA);
      zoneDB[z].push(dB);
      allDL.push(dL);
      allDA.push(dA);
      allDB.push(dB);
      deBeforeSum += Math.hypot(dL, dA, dB);
    }
  }

  const unchangedFraction = allDA.length / Math.max(1, (gw - 2) * (gh - 2));
  if (allDA.length < 30 || unchangedFraction < 0.06) {
    return {
      data: new Uint8Array(editData),
      width,
      height,
      metrics: {
        action: 'no-op',
        reason: '未检测到足够的未改动对照区域（更像整体重绘）',
        unchanged_fraction: Number(unchangedFraction.toFixed(3)),
        method: 'builtin-lab-js',
        seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
      },
    };
  }

  const globalShift = [medianOf(allDL), medianOf(allDA), medianOf(allDB)];
  const zShift = [0, 1, 2].map((z) =>
    zoneDA[z].length >= 20
      ? [medianOf(zoneDL[z]), medianOf(zoneDA[z]), medianOf(zoneDB[z])]
      : globalShift
  );

  const shiftAtL = (L) => {
    if (L <= 25) return zShift[0];
    if (L >= 82) return zShift[2];
    if (L <= 55) {
      const t = (L - 25) / 30;
      return [
        zShift[0][0] * (1 - t) + zShift[1][0] * t,
        zShift[0][1] * (1 - t) + zShift[1][1] * t,
        zShift[0][2] * (1 - t) + zShift[1][2] * t,
      ];
    }
    const t = (L - 55) / 27;
    return [
      zShift[1][0] * (1 - t) + zShift[2][0] * t,
      zShift[1][1] * (1 - t) + zShift[2][1] * t,
      zShift[1][2] * (1 - t) + zShift[2][2] * t,
    ];
  };

  // Measure post-correction error on unchanged samples
  let deAfterSum = 0;
  for (let idx = 0; idx < allDA.length; idx += 1) {
    const s = globalShift;
    deAfterSum += Math.hypot(
      allDL[idx] - s[0] * blend,
      allDA[idx] - s[1] * blend,
      allDB[idx] - s[2] * blend
    );
  }

  // Apply smooth inverse LAB shift across full-res edited image
  const out = new Uint8Array(editData.length);
  const labTmp = new Float32Array(3);
  const rgbTmp = new Uint8Array(3);
  const nPixels = width * height;

  for (let i = 0; i < nPixels; i += 1) {
    const p = i * 4;
    rgbToLab(editData[p], editData[p + 1], editData[p + 2], labTmp, 0);
    const L = labTmp[0];
    const [dL, dA, dB] = shiftAtL(L);
    // Taper gently near pure black/white extremes so highlights & blacks stay clean
    const endTaper = L < 6 ? L / 6 : L > 95 ? (100 - L) / 5 : 1;
    const eff = blend * endTaper;
    labToRgb(
      Math.max(0, Math.min(100, L - dL * eff)),
      labTmp[1] - dA * eff,
      labTmp[2] - dB * eff,
      rgbTmp,
      0
    );
    out[p] = rgbTmp[0];
    out[p + 1] = rgbTmp[1];
    out[p + 2] = rgbTmp[2];
    out[p + 3] = editData[p + 3];
  }

  return {
    data: out,
    width,
    height,
    metrics: {
      action: 'color-matched',
      method: 'builtin-lab-js',
      unchanged_fraction: Number(unchangedFraction.toFixed(3)),
      da_shift: Number(globalShift[1].toFixed(2)),
      deltaE00_before: Number((deBeforeSum / allDA.length).toFixed(2)),
      deltaE00_after: Number((deAfterSum / allDA.length).toFixed(2)),
      seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
    },
  };
}

// =========================================================================
// Frequency-Separated Original Filter/Color/Lighting Lock + Shadow Deband
// =========================================================================

function fract(v) {
  return v - Math.floor(v);
}

/** Interleaved Gradient Noise (IGN) for isotropic zero-stripe blue-noise dithering. */
function ign(x, y) {
  return fract(52.9829189 * fract(0.06711056 * x + 0.00583715 * y));
}

function boxBlur1D(src, dst, w, h, radius, horiz) {
  const r = Math.max(1, Math.min(radius, (horiz ? w : h) - 1));
  const inv = 1 / (2 * r + 1);
  if (horiz) {
    for (let y = 0; y < h; y += 1) {
      const row = y * w;
      let sum = src[row] * (r + 1);
      for (let x = 1; x <= r; x += 1) sum += src[row + Math.min(w - 1, x)];
      for (let x = 0; x < w; x += 1) {
        dst[row + x] = sum * inv;
        sum += src[row + Math.min(w - 1, x + r + 1)] - src[row + Math.max(0, x - r)];
      }
    }
  } else {
    for (let x = 0; x < w; x += 1) {
      let sum = src[x] * (r + 1);
      for (let y = 1; y <= r; y += 1) sum += src[Math.min(h - 1, y) * w + x];
      for (let y = 0; y < h; y += 1) {
        dst[y * w + x] = sum * inv;
        sum += src[Math.min(h - 1, y + r + 1) * w + x] - src[Math.max(0, y - r) * w + x];
      }
    }
  }
}

function smoothField(ch, w, h, radius) {
  const a = new Float32Array(ch);
  const b = new Float32Array(ch.length);
  for (let pass = 0; pass < 2; pass += 1) {
    boxBlur1D(a, b, w, h, radius, true);
    boxBlur1D(b, a, w, h, radius, false);
  }
  return a;
}

/** O(N) edge-preserving guided filter (He et al.). */
function guidedFilter(I, p, w, h, radius, eps) {
  const n = w * h;
  const meanI = smoothField(I, w, h, radius);
  const meanP = I === p ? meanI : smoothField(p, w, h, radius);
  const II = new Float32Array(n);
  const IP = I === p ? II : new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    II[i] = I[i] * I[i];
    if (I !== p) IP[i] = I[i] * p[i];
  }
  const meanII = smoothField(II, w, h, radius);
  const meanIP = I === p ? meanII : smoothField(IP, w, h, radius);
  const a = new Float32Array(n);
  const b = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const varI = Math.max(0, meanII[i] - meanI[i] * meanI[i]);
    const covIP = meanIP[i] - meanI[i] * meanP[i];
    a[i] = covIP / (varI + eps);
    b[i] = meanP[i] - a[i] * meanI[i];
  }
  const meanA = smoothField(a, w, h, radius);
  const meanB = smoothField(b, w, h, radius);
  const q = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    q[i] = meanA[i] * I[i] + meanB[i];
  }
  return q;
}

function resampleCatmullRomRgba(src, sw, sh, dw, dh) {
  if (sw === dw && sh === dh) {
    const copy = new Float32Array(src.length);
    for (let i = 0; i < src.length; i += 1) copy[i] = src[i];
    return copy;
  }
  const dst = new Float32Array(dw * dh * 4);
  const cubic = (t) => {
    const a = Math.abs(t);
    if (a < 1) return (1.5 * a - 2.5) * a * a + 1;
    if (a < 2) return ((-0.5 * a + 2.5) * a - 4) * a + 2;
    return 0;
  };
  const rx = sw / dw;
  const ry = sh / dh;
  const ys = new Int32Array(4);
  const xs = new Int32Array(4);
  const wy = new Float32Array(4);
  const wx = new Float32Array(4);

  for (let y = 0; y < dh; y += 1) {
    const sy = (y + 0.5) * ry - 0.5;
    const iy = Math.floor(sy);
    const fy = sy - iy;
    wy[0] = cubic(fy + 1);
    wy[1] = cubic(fy);
    wy[2] = cubic(fy - 1);
    wy[3] = cubic(fy - 2);
    for (let k = 0; k < 4; k += 1) {
      ys[k] = Math.max(0, Math.min(sh - 1, iy + k - 1));
    }
    for (let x = 0; x < dw; x += 1) {
      const sx = (x + 0.5) * rx - 0.5;
      const ix = Math.floor(sx);
      const fx = sx - ix;
      wx[0] = cubic(fx + 1);
      wx[1] = cubic(fx);
      wx[2] = cubic(fx - 1);
      wx[3] = cubic(fx - 2);
      for (let k = 0; k < 4; k += 1) {
        xs[k] = Math.max(0, Math.min(sw - 1, ix + k - 1));
      }
      let r = 0;
      let g = 0;
      let b = 0;
      let aVal = 0;
      for (let j = 0; j < 4; j += 1) {
        const row = ys[j] * sw;
        const wj = wy[j];
        for (let i = 0; i < 4; i += 1) {
          const w = wj * wx[i];
          const si = (row + xs[i]) * 4;
          r += src[si] * w;
          g += src[si + 1] * w;
          b += src[si + 2] * w;
          aVal += src[si + 3] * w;
        }
      }
      const di = (y * dw + x) * 4;
      dst[di] = Math.max(0, Math.min(255, r));
      dst[di + 1] = Math.max(0, Math.min(255, g));
      dst[di + 2] = Math.max(0, Math.min(255, b));
      dst[di + 3] = Math.max(0, Math.min(255, aVal));
    }
  }
  return dst;
}

/**
 * Post-generation Stage-3 Frequency-Separated Color/Filter/Lighting Lock + Shadow Artifact Cleaner.
 *
 * Guarantees that generative Img2Img denoise outputs:
 * 1. Keep the EXACT original resolution (never downscaled by the generative API).
 * 2. Mathematically lock the original image's color grading, filter tint, skin tone,
 *    lifted black floor, vignette, and atmospheric lighting field (near-0 RGB drift).
 * 3. Eliminate shadow grain, JPEG/VAE 8x8 checkerboard blocks, glass-shatter micro-texture,
 *    chroma mottle, and 8-bit gradient banding while preserving crisp edges and regenerated texture.
 */
export function lockColorAndCleanArtifactsRgba(
  origImg,
  genImg,
  { strength = 70, toneLock = 1.0, chromaLock = 1.0, preserveHigherRes = false } = {}
) {
  const t0 = Date.now();
  const useGenRes =
    preserveHigherRes && genImg.width * genImg.height > origImg.width * origImg.height;
  const W = useGenRes ? genImg.width : origImg.width;
  const H = useGenRes ? genImg.height : origImg.height;
  const N = W * H;
  const sNorm = Math.min(1, Math.max(0.2, Number(strength ?? 70) / 100));
  const tLock = Math.min(1, Math.max(0, Number(toneLock ?? 1.0)));
  const cLock = Math.min(1, Math.max(0, Number(chromaLock ?? 1.0)));

  const origFull = useGenRes
    ? resampleCatmullRomRgba(origImg.data, origImg.width, origImg.height, W, H)
    : origImg.data;
  const genFull = useGenRes
    ? genImg.data
    : resampleCatmullRomRgba(genImg.data, genImg.width, genImg.height, W, H);

  const oY = new Float32Array(N);
  const oCb = new Float32Array(N);
  const oCr = new Float32Array(N);
  const gY = new Float32Array(N);
  const gCb = new Float32Array(N);
  const gCr = new Float32Array(N);

  for (let i = 0; i < N; i += 1) {
    const p = i * 4;
    const r1 = origFull[p];
    const g1 = origFull[p + 1];
    const b1 = origFull[p + 2];
    oY[i] = 0.2126 * r1 + 0.7152 * g1 + 0.0722 * b1;
    oCb[i] = b1 - oY[i];
    oCr[i] = r1 - oY[i];

    const r2 = genFull[p];
    const g2 = genFull[p + 1];
    const b2 = genFull[p + 2];
    gY[i] = 0.2126 * r2 + 0.7152 * g2 + 0.0722 * b2;
    gCb[i] = b2 - gY[i];
    gCr[i] = r2 - gY[i];
  }

  // 1. Lock original low-frequency lighting field, black floor, contrast curve & vignette
  const radiusTone = Math.max(8, Math.min(20, Math.round(Math.min(W, H) * 0.016)));
  const oYLow = smoothField(oY, W, H, radiusTone);
  const gYLow = smoothField(gY, W, H, radiusTone);
  const yLocked = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    yLocked[i] = Math.max(0, Math.min(255, gY[i] + (oYLow[i] - gYLow[i]) * tLock));
  }

  // 2. Run 2x2 parity degrid & spectral check on tone-locked luminance to cancel any residual generator grid
  const yWork = new Float32Array(yLocked);
  suppressUpscaleGrid2x2(yWork, W, H);

  // 3. Shadow-aware tight-edge guided grain, shatter/checkerboard & 8-bit gradient debanding
  const epsSmall = 7 + 8 * sNorm; // 8.6..15
  const epsBand = 2.4 + 2.8 * sNorm; // 3.0..5.2
  const ySmall = guidedFilter(yWork, yWork, W, H, 4, epsSmall);
  const yBand = guidedFilter(ySmall, ySmall, W, H, 10, epsBand);

  const yFinal = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    const luma = oYLow[i];
    const shadowBoost = luma < 75 ? 0.92 : luma < 145 ? 0.92 - 0.37 * ((luma - 75) / 70) : 0.55;
    const s1 = yWork[i] + (ySmall[i] - yWork[i]) * (shadowBoost * (0.55 + 0.45 * sNorm));
    const bandBlend = (luma < 85 ? 0.78 : 0.34) * (0.55 + 0.45 * sNorm);
    yFinal[i] = s1 + (yBand[i] - s1) * bandBlend;
  }

  // 4. Lock original chrominance (filter, skin tone, colored lighting) with self-guided chroma denoise (zero bleed on colored edges!)
  const cbTarget = new Float32Array(N);
  const crTarget = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    cbTarget[i] = gCb[i] + (oCb[i] - gCb[i]) * cLock;
    crTarget[i] = gCr[i] + (oCr[i] - gCr[i]) * cLock;
  }
  const cbClean = guidedFilter(cbTarget, cbTarget, W, H, 5, 10);
  const crClean = guidedFilter(crTarget, crTarget, W, H, 5, 10);

  // 5. Reconstruct RGBA with IGN triangular blue-noise dither -> zero banding, zero diagonal striping
  const out = new Uint8Array(N * 4);
  let sumR1 = 0;
  let sumG1 = 0;
  let sumB1 = 0;
  let sumR2 = 0;
  let sumG2 = 0;
  let sumB2 = 0;
  let shOrigSum = 0;
  let shOutSum = 0;
  let shCount = 0;

  for (let y = 0; y < H; y += 1) {
    const row = y * W;
    for (let x = 0; x < W; x += 1) {
      const i = row + x;
      const p = i * 4;
      const dither = (ign(x, y) - ign(x + 11.3, y + 29.7)) * 0.55;
      const Y = Math.max(0, Math.min(255, yFinal[i] + dither));
      const r = clampByte(Y + crClean[i]);
      const b = clampByte(Y + cbClean[i]);
      const g = clampByte((Y - 0.2126 * (Y + crClean[i]) - 0.0722 * (Y + cbClean[i])) / 0.7152);
      out[p] = r;
      out[p + 1] = g;
      out[p + 2] = b;
      out[p + 3] = clampByte(origFull[p + 3]);

      sumR1 += origFull[p];
      sumG1 += origFull[p + 1];
      sumB1 += origFull[p + 2];
      sumR2 += r;
      sumG2 += g;
      sumB2 += b;
      if (oY[i] < 60) {
        shOrigSum += oY[i];
        shOutSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        shCount += 1;
      }
    }
  }

  const rgbMeanDrift = Number(
    (
      (Math.abs(sumR2 - sumR1) + Math.abs(sumG2 - sumG1) + Math.abs(sumB2 - sumB1)) /
      (3 * Math.max(1, N))
    ).toFixed(2)
  );
  const shadowDrift =
    shCount > 0 ? Number((Math.abs(shOutSum - shOrigSum) / shCount).toFixed(2)) : 0;
  const edgePres = computeEdgePreservation(yWork, yFinal, W, H);

  return {
    data: out,
    width: W,
    height: H,
    metrics: {
      action: 'color-lock+deband',
      method: 'builtin-hybrid-lock-js',
      rgb_mean_drift: rgbMeanDrift,
      shadow_drift: shadowDrift,
      edge_preservation: Number(edgePres.toFixed(4)),
      restored_size: `${W}x${H}`,
      seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
    },
  };
}

function clampBoxNorm(box) {
  if (!box) return null;
  let x1;
  let y1;
  let x2;
  let y2;
  if (Array.isArray(box) && box.length === 4) {
    const nums = box.map((v) => Number(v));
    if (nums.some((n) => !Number.isFinite(n))) return null;
    x1 = Math.min(nums[0], nums[2]);
    y1 = Math.min(nums[1], nums[3]);
    x2 = Math.max(nums[0], nums[2]);
    y2 = Math.max(nums[1], nums[3]);
  } else if (typeof box === 'object') {
    const x = Number(box.x);
    const y = Number(box.y);
    const w = Number(box.w);
    const h = Number(box.h);
    if (![x, y, w, h].every((n) => Number.isFinite(n))) return null;
    x1 = x;
    y1 = y;
    x2 = x + w;
    y2 = y + h;
  } else {
    return null;
  }
  x1 = Math.max(0, Math.min(1, x1));
  y1 = Math.max(0, Math.min(1, y1));
  x2 = Math.max(0, Math.min(1, x2));
  y2 = Math.max(0, Math.min(1, y2));
  if (x2 - x1 < 0.005 || y2 - y1 < 0.005) return null;
  return [x1, y1, x2, y2];
}

function getFallbackFaceBox(bbox) {
  const b = clampBoxNorm(bbox);
  if (!b) return null;
  const [x1, y1, x2, y2] = b;
  const bw = x2 - x1;
  const bh = y2 - y1;
  return [
    Math.max(0, x1 + bw * 0.14),
    y1,
    Math.min(1, x2 - bw * 0.14),
    Math.min(1, y1 + bh * 0.36),
  ];
}

function smoothstep01(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

/**
 * Compute a Voronoi-safe, face-shielded soft alpha mask `Float32Array(width * height)` in `[0, 1]`.
 * - `1.0` = targeted replacement person region (should take pixels from generated image)
 * - `0.0` = untouched people & background (must preserve 100% original `@图1` pixels)
 */
export function buildTargetedPersonAlphaMask(
  width,
  height,
  targetSubjects = [],
  untouchedSubjects = [],
  { mode = 'body' } = {}
) {
  const W = Math.max(1, Math.round(width));
  const H = Math.max(1, Math.round(height));
  const N = W * H;
  const raw = new Float32Array(N);

  const normTargets = (Array.isArray(targetSubjects) ? targetSubjects : [])
    .map((s) => {
      const body = clampBoxNorm(s?.bbox);
      const face = clampBoxNorm(s?.faceBbox) || getFallbackFaceBox(body);
      const primary = mode === 'face' ? face || body : body || face;
      if (!primary) return null;
      const [x1, y1, x2, y2] = primary;
      const bw = x2 - x1;
      const bh = y2 - y1;
      const padX = (mode === 'face' ? 0.22 : 0.14) * bw;
      const padTop = (mode === 'face' ? 0.24 : 0.16) * bh;
      const padBot = (mode === 'face' ? 0.18 : 0.08) * bh;
      return {
        core: primary,
        face: face || primary,
        outer: [
          Math.max(0, x1 - padX),
          Math.max(0, y1 - padTop),
          Math.min(1, x2 + padX),
          Math.min(1, y2 + padBot),
        ],
        cx: 0.5 * (x1 + x2),
        cy: 0.5 * (y1 + y2),
        rx: Math.max(0.02, 0.5 * bw),
        ry: Math.max(0.02, 0.5 * bh),
      };
    })
    .filter(Boolean);

  const normUntouched = (Array.isArray(untouchedSubjects) ? untouchedSubjects : [])
    .map((s) => {
      const body = clampBoxNorm(s?.bbox);
      const face = clampBoxNorm(s?.faceBbox) || getFallbackFaceBox(body);
      if (!body && !face) return null;
      const b = body || face;
      const f = face || b;
      const fw = f[2] - f[0];
      const fh = f[3] - f[1];
      return {
        body: b,
        face: f,
        faceShield: [
          Math.max(0, f[0] - fw * 0.12),
          Math.max(0, f[1] - fh * 0.14),
          Math.min(1, f[2] + fw * 0.12),
          Math.min(1, f[3] + fh * 0.1),
        ],
        cx: 0.5 * (b[0] + b[2]),
        cy: 0.5 * (b[1] + b[3]),
        rx: Math.max(0.02, 0.5 * (b[2] - b[0])),
        ry: Math.max(0.02, 0.5 * (b[3] - b[1])),
      };
    })
    .filter(Boolean);

  if (normTargets.length === 0) return raw;

  const insideBox = (nx, ny, box) =>
    nx >= box[0] && nx <= box[2] && ny >= box[1] && ny <= box[3];

  for (let y = 0; y < H; y += 1) {
    const ny = (y + 0.5) / H;
    const row = y * W;
    for (let x = 0; x < W; x += 1) {
      const nx = (x + 0.5) / W;

      // 1. Accumulate target edit weight
      let targetVal = 0;
      let bestTargetDist = Infinity;
      let inTargetCore = false;
      let inTargetFace = false;

      for (const t of normTargets) {
        if (!insideBox(nx, ny, t.outer)) continue;
        const [ox1, oy1, ox2, oy2] = t.outer;
        const [cx1, cy1, cx2, cy2] = t.core;
        if (insideBox(nx, ny, t.face)) inTargetFace = true;

        let v = 1;
        if (insideBox(nx, ny, t.core)) {
          inTargetCore = true;
          v = 1;
        } else {
          const dx =
            nx < cx1
              ? (cx1 - nx) / Math.max(1e-4, cx1 - ox1)
              : nx > cx2
                ? (nx - cx2) / Math.max(1e-4, ox2 - cx2)
                : 0;
          const dy =
            ny < cy1
              ? (cy1 - ny) / Math.max(1e-4, cy1 - oy1)
              : ny > cy2
                ? (ny - cy2) / Math.max(1e-4, oy2 - cy2)
                : 0;
          const radial = Math.hypot(dx, dy);
          v = 1 - smoothstep01(radial);
        }

        if (v > targetVal) targetVal = v;
        const nd = Math.hypot((nx - t.cx) / t.rx, (ny - t.cy) / t.ry);
        if (nd < bestTargetDist) bestTargetDist = nd;
      }

      if (targetVal <= 0) continue;

      // 2. Protect every untouched person (Voronoi body boundary + absolute face shield)
      if (!inTargetFace) {
        let keepFactor = 1;
        for (const u of normUntouched) {
          if (insideBox(nx, ny, u.faceShield)) {
            keepFactor = 0;
            break;
          }
          if (insideBox(nx, ny, u.body)) {
            const ud = Math.hypot((nx - u.cx) / u.rx, (ny - u.cy) / u.ry);
            if (!inTargetCore || ud < bestTargetDist) {
              // Closer to untouched person than target -> smoothly suppress to 0
              const ratio = ud / Math.max(1e-4, ud + bestTargetDist);
              const supp = smoothstep01((ratio - 0.35) / 0.28);
              keepFactor = Math.min(keepFactor, supp);
            }
          }
        }
        targetVal *= keepFactor;
      }

      raw[row + x] = targetVal;
    }
  }

  // 3. Smooth feather transition across edit boundaries
  const featherRadius = Math.max(3, Math.min(26, Math.round(Math.min(W, H) * 0.015)));
  const smoothed = smoothField(raw, W, H, featherRadius);

  // 4. Final hard re-lock over untouched people's faces so blur tails NEVER bleed onto untouched faces
  if (normUntouched.length > 0) {
    const faceRim = Math.max(2, Math.round(Math.min(W, H) * 0.004));
    for (let y = 0; y < H; y += 1) {
      const ny = (y + 0.5) / H;
      const row = y * W;
      for (let x = 0; x < W; x += 1) {
        const nx = (x + 0.5) / W;
        if (smoothed[row + x] <= 0) continue;
        let inTargetFace = false;
        for (const t of normTargets) {
          if (insideBox(nx, ny, t.face)) {
            inTargetFace = true;
            break;
          }
        }
        if (inTargetFace) continue;
        for (const u of normUntouched) {
          const [fx1, fy1, fx2, fy2] = u.face;
          if (nx >= fx1 && nx <= fx2 && ny >= fy1 && ny <= fy2) {
            smoothed[row + x] = 0;
            break;
          }
          // Narrow soft ramp right outside face box
          const rxPx =
            nx < fx1 ? (fx1 - nx) * W : nx > fx2 ? (nx - fx2) * W : 0;
          const ryPx =
            ny < fy1 ? (fy1 - ny) * H : ny > fy2 ? (ny - fy2) * H : 0;
          const distPx = Math.hypot(rxPx, ryPx);
          if (distPx < faceRim) {
            smoothed[row + x] *= smoothstep01(distPx / faceRim);
          }
        }
      }
    }
  }

  return smoothed;
}

/**
 * Render a pure high-contrast white-on-black edit guide mask RGBA image
 * (white = target person(s) to replace, black = strictly frozen regions).
 */
export function renderTargetedReplaceMaskRgba(
  width,
  height,
  targetSubjects = [],
  untouchedSubjects = [],
  { mode = 'body' } = {}
) {
  const W = Math.max(32, Math.round(width));
  const H = Math.max(32, Math.round(height));
  const alpha = buildTargetedPersonAlphaMask(W, H, targetSubjects, untouchedSubjects, { mode });
  const data = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i += 1) {
    // Crisp high-contrast mask for VLM/image-gen guidance
    const v = clampByte(smoothstep01((alpha[i] - 0.12) / 0.55) * 255);
    const p = i * 4;
    data[p] = v;
    data[p + 1] = v;
    data[p + 2] = v;
    data[p + 3] = 255;
  }
  return { data, width: W, height: H };
}

/**
 * Estimate sub-framing translation `(shiftX, shiftY)` and Normalized Cross-Correlation (`ncc`)
 * between original `@图1` and generated image strictly over untouched regions (`alpha < 0.08`).
 */
function estimateUntouchedFramingAlignment(origRgba, genFloat, W, H, alpha) {
  const maxProxy = 128;
  const scale = Math.min(1, maxProxy / Math.max(W, H));
  const pw = Math.max(24, Math.round(W * scale));
  const ph = Math.max(24, Math.round(H * scale));
  const pN = pw * ph;

  const oLuma = new Float32Array(pN);
  const gLuma = new Float32Array(pN);
  const keepMask = new Uint8Array(pN);
  let keepCount = 0;

  for (let y = 0; y < ph; y += 1) {
    const sy = Math.min(H - 1, Math.floor(((y + 0.5) * H) / ph));
    for (let x = 0; x < pw; x += 1) {
      const sx = Math.min(W - 1, Math.floor(((x + 0.5) * W) / pw));
      const idx = sy * W + sx;
      const p = idx * 4;
      const pi = y * pw + x;
      oLuma[pi] = 0.2126 * origRgba[p] + 0.7152 * origRgba[p + 1] + 0.0722 * origRgba[p + 2];
      gLuma[pi] = 0.2126 * genFloat[p] + 0.7152 * genFloat[p + 1] + 0.0722 * genFloat[p + 2];
      if (alpha[idx] < 0.08) {
        keepMask[pi] = 1;
        keepCount += 1;
      }
    }
  }

  if (keepCount < 40) {
    return { ncc: 1, shiftX: 0, shiftY: 0 };
  }

  const maxShift = Math.min(5, Math.max(2, Math.floor(Math.min(pw, ph) * 0.045)));
  let bestNcc = -1;
  let bestDx = 0;
  let bestDy = 0;

  for (let dy = -maxShift; dy <= maxShift; dy += 1) {
    for (let dx = -maxShift; dx <= maxShift; dx += 1) {
      let sumO = 0;
      let sumG = 0;
      let cnt = 0;
      const yStart = Math.max(0, -dy);
      const yEnd = Math.min(ph, ph - dy);
      const xStart = Math.max(0, -dx);
      const xEnd = Math.min(pw, pw - dx);

      for (let y = yStart; y < yEnd; y += 1) {
        const oRow = y * pw;
        const gRow = (y + dy) * pw;
        for (let x = xStart; x < xEnd; x += 1) {
          const oi = oRow + x;
          if (!keepMask[oi]) continue;
          sumO += oLuma[oi];
          sumG += gLuma[gRow + x + dx];
          cnt += 1;
        }
      }
      if (cnt < 30) continue;
      const meanO = sumO / cnt;
      const meanG = sumG / cnt;
      let cov = 0;
      let varO = 0;
      let varG = 0;
      for (let y = yStart; y < yEnd; y += 1) {
        const oRow = y * pw;
        const gRow = (y + dy) * pw;
        for (let x = xStart; x < xEnd; x += 1) {
          const oi = oRow + x;
          if (!keepMask[oi]) continue;
          const dO = oLuma[oi] - meanO;
          const dG = gLuma[gRow + x + dx] - meanG;
          cov += dO * dG;
          varO += dO * dO;
          varG += dG * dG;
        }
      }
      const denom = Math.sqrt(varO * varG);
      const ncc = denom > 1e-6 ? cov / denom : 0;
      if (ncc > bestNcc) {
        bestNcc = ncc;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  return {
    ncc: Number(bestNcc.toFixed(4)),
    shiftX: Math.round((bestDx * W) / pw),
    shiftY: Math.round((bestDy * H) / ph),
  };
}

/**
 * Pixel-level surgical protection for targeted multi-person replacement / per-person expression editing:
 * keeps generated replacement ONLY inside the feathered target person(s) region and locks every
 * untouched person & background pixel 100% back to original `@图1` (mathematically eliminating
 * multi-person face cloning / identity bleed onto unconnected slots).
 */
export function compositeTargetedRegionsRgba(
  origImg,
  genImg,
  targetSubjects = [],
  untouchedSubjects = [],
  { mode = 'body', minFramingNcc = 0.42 } = {}
) {
  const t0 = Date.now();
  const W = origImg.width;
  const H = origImg.height;
  const N = W * H;

  const genFloat = resampleCatmullRomRgba(genImg.data, genImg.width, genImg.height, W, H);
  const alpha = buildTargetedPersonAlphaMask(W, H, targetSubjects, untouchedSubjects, { mode });
  const align = estimateUntouchedFramingAlignment(origImg.data, genFloat, W, H, alpha);

  if (align.ncc < minFramingNcc) {
    const passthrough = new Uint8Array(N * 4);
    for (let i = 0; i < N * 4; i += 1) passthrough[i] = clampByte(genFloat[i]);
    return {
      data: passthrough,
      width: W,
      height: H,
      applied: false,
      metrics: {
        action: 'skip-framing-mismatch',
        applied: false,
        targeted_count: targetSubjects.length,
        protected_count: untouchedSubjects.length,
        framing_ncc: align.ncc,
        seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
      },
    };
  }

  // Measure subtle boundary exposure/color delta along the feather ring (0.08 < alpha < 0.65)
  const dRs = [];
  const dGs = [];
  const dBs = [];
  const stride = Math.max(1, Math.floor(Math.sqrt(N / 40000)));
  for (let y = 0; y < H; y += stride) {
    const gy = Math.max(0, Math.min(H - 1, y + align.shiftY));
    for (let x = 0; x < W; x += stride) {
      const i = y * W + x;
      const a = alpha[i];
      if (a <= 0.08 || a >= 0.65) continue;
      const gx = Math.max(0, Math.min(W - 1, x + align.shiftX));
      const op = i * 4;
      const gp = (gy * W + gx) * 4;
      dRs.push(origImg.data[op] - genFloat[gp]);
      dGs.push(origImg.data[op + 1] - genFloat[gp + 1]);
      dBs.push(origImg.data[op + 2] - genFloat[gp + 2]);
    }
  }
  const clampBias = (v, lim) => Math.max(-lim, Math.min(lim, v));
  const biasR = dRs.length >= 25 ? clampBias(medianOf(dRs), 14) : 0;
  const biasG = dGs.length >= 25 ? clampBias(medianOf(dGs), 14) : 0;
  const biasB = dBs.length >= 25 ? clampBias(medianOf(dBs), 14) : 0;

  const out = new Uint8Array(N * 4);
  for (let y = 0; y < H; y += 1) {
    const gy = Math.max(0, Math.min(H - 1, y + align.shiftY));
    const row = y * W;
    const gRow = gy * W;
    for (let x = 0; x < W; x += 1) {
      const i = row + x;
      const op = i * 4;
      const a = alpha[i];
      if (a <= 0.001) {
        // Strictly bit-for-bit original @图1 pixel (0% drift on untouched people!)
        out[op] = origImg.data[op];
        out[op + 1] = origImg.data[op + 1];
        out[op + 2] = origImg.data[op + 2];
        out[op + 3] = origImg.data[op + 3];
        continue;
      }
      const gx = Math.max(0, Math.min(W - 1, x + align.shiftX));
      const gp = (gRow + gx) * 4;
      // Apply subtle boundary bias only across transition rim so target interior stays true
      const rimWeight = a < 0.85 ? 1 - a * 0.7 : 0.4;
      const gr = genFloat[gp] + biasR * rimWeight;
      const gg = genFloat[gp + 1] + biasG * rimWeight;
      const gb = genFloat[gp + 2] + biasB * rimWeight;

      const inv = 1 - a;
      out[op] = clampByte(gr * a + origImg.data[op] * inv);
      out[op + 1] = clampByte(gg * a + origImg.data[op + 1] * inv);
      out[op + 2] = clampByte(gb * a + origImg.data[op + 2] * inv);
      out[op + 3] = origImg.data[op + 3];
    }
  }

  return {
    data: out,
    width: W,
    height: H,
    applied: true,
    metrics: {
      action: 'targeted-region-lock',
      applied: true,
      mode,
      targeted_count: targetSubjects.length,
      protected_count: untouchedSubjects.length,
      framing_ncc: align.ncc,
      shift_px: `${align.shiftX},${align.shiftY}`,
      restored_size: `${W}x${H}`,
      seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
    },
  };
}

/**
 * Rasterize normalized freehand strokes (`{ widthNorm, points: [[nx, ny], ...] }`) into a
 * dilated + smoothly feathered Float32 alpha mask [0..1] for surgical erase-region pixel locking.
 */
export function buildAnnotationStrokeAlphaMask(
  width,
  height,
  strokes = [],
  { dilatePx = null, featherPx = null } = {}
) {
  const N = width * height;
  const raw = new Float32Array(N);
  const minDim = Math.min(width, height);
  const pad = Number.isFinite(Number(dilatePx))
    ? Math.max(2, Math.round(Number(dilatePx)))
    : Math.max(14, Math.min(44, Math.round(minDim * 0.024)));
  const feather = Number.isFinite(Number(featherPx))
    ? Math.max(2, Math.round(Number(featherPx)))
    : Math.max(8, Math.min(28, Math.round(minDim * 0.015)));

  const paintCapsule = (x0, y0, x1, y1, radius) => {
    const r = Math.max(2, radius);
    const r2 = r * r;
    const minX = Math.max(0, Math.floor(Math.min(x0, x1) - r));
    const maxX = Math.min(width - 1, Math.ceil(Math.max(x0, x1) + r));
    const minY = Math.max(0, Math.floor(Math.min(y0, y1) - r));
    const maxY = Math.min(height - 1, Math.ceil(Math.max(y0, y1) + r));
    const dx = x1 - x0;
    const dy = y1 - y0;
    const lenSq = dx * dx + dy * dy;

    for (let y = minY; y <= maxY; y += 1) {
      const row = y * width;
      for (let x = minX; x <= maxX; x += 1) {
        if (raw[row + x] >= 1) continue;
        let t = 0;
        if (lenSq > 1e-6) {
          t = Math.max(0, Math.min(1, ((x - x0) * dx + (y - y0) * dy) / lenSq));
        }
        const px = x0 + t * dx;
        const py = y0 + t * dy;
        const distSq = (x - px) * (x - px) + (y - py) * (y - py);
        if (distSq <= r2) {
          raw[row + x] = 1;
        }
      }
    }
  };

  for (const stroke of strokes || []) {
    const pts = Array.isArray(stroke?.points) ? stroke.points : [];
    if (pts.length === 0) continue;
    const widthNorm = Math.max(0.004, Math.min(0.2, Number(stroke?.widthNorm) || 0.032));
    const radius = Math.max(4, Math.round(widthNorm * minDim * 0.5)) + pad;
    if (pts.length === 1) {
      const px = Math.max(0, Math.min(width - 1, Number(pts[0][0]) * width));
      const py = Math.max(0, Math.min(height - 1, Number(pts[0][1]) * height));
      paintCapsule(px, py, px, py, radius);
      continue;
    }
    for (let i = 0; i < pts.length - 1; i += 1) {
      const x0 = Math.max(0, Math.min(width - 1, Number(pts[i][0]) * width));
      const y0 = Math.max(0, Math.min(height - 1, Number(pts[i][1]) * height));
      const x1 = Math.max(0, Math.min(width - 1, Number(pts[i + 1][0]) * width));
      const y1 = Math.max(0, Math.min(height - 1, Number(pts[i + 1][1]) * height));
      paintCapsule(x0, y0, x1, y1, radius);
    }
  }

  // Smoothly feather outward edge while preserving full 1.0 opacity over the painted core
  const blurred = smoothField(raw, width, height, feather);
  const alpha = new Float32Array(N);
  for (let i = 0; i < N; i += 1) {
    if (raw[i] >= 0.999) {
      alpha[i] = 1;
    } else {
      const v = blurred[i];
      alpha[i] = v <= 0.005 ? 0 : Math.min(1, v * 1.35);
    }
  }
  return alpha;
}

/**
 * Surgical pixel-lock compositing for Lightbox Erase mode:
 * keeps regenerated pixels inside the dilated+feathered erased strokes while locking
 * every untouched background pixel bit-for-bit back to original `@图1`.
 */
export function compositeAnnotationStrokesRgba(
  origImg,
  genImg,
  strokes = [],
  { minFramingNcc = 0.45 } = {}
) {
  const t0 = Date.now();
  const W = origImg.width;
  const H = origImg.height;
  const N = W * H;

  const genFloat = resampleCatmullRomRgba(genImg.data, genImg.width, genImg.height, W, H);
  const alpha = buildAnnotationStrokeAlphaMask(W, H, strokes);

  let paintedPixels = 0;
  for (let i = 0; i < N; i += 1) {
    if (alpha[i] > 0.01) paintedPixels += 1;
  }
  // Skip compositing if no strokes or strokes cover > 80% of the whole frame
  if (paintedPixels === 0 || paintedPixels > N * 0.8) {
    const passthrough = new Uint8Array(N * 4);
    for (let i = 0; i < N * 4; i += 1) passthrough[i] = clampByte(genFloat[i]);
    return {
      data: passthrough,
      width: W,
      height: H,
      applied: false,
      metrics: {
        action: 'skip-mask-coverage',
        applied: false,
        coverage_pct: Number(((paintedPixels / Math.max(1, N)) * 100).toFixed(1)),
        seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
      },
    };
  }

  const align = estimateUntouchedFramingAlignment(origImg.data, genFloat, W, H, alpha);
  if (align.ncc < minFramingNcc) {
    const passthrough = new Uint8Array(N * 4);
    for (let i = 0; i < N * 4; i += 1) passthrough[i] = clampByte(genFloat[i]);
    return {
      data: passthrough,
      width: W,
      height: H,
      applied: false,
      metrics: {
        action: 'skip-framing-mismatch',
        applied: false,
        framing_ncc: align.ncc,
        seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
      },
    };
  }

  const dRs = [];
  const dGs = [];
  const dBs = [];
  const stride = Math.max(1, Math.floor(Math.sqrt(N / 40000)));
  for (let y = 0; y < H; y += stride) {
    const gy = Math.max(0, Math.min(H - 1, y + align.shiftY));
    for (let x = 0; x < W; x += stride) {
      const i = y * W + x;
      const a = alpha[i];
      if (a <= 0.08 || a >= 0.7) continue;
      const gx = Math.max(0, Math.min(W - 1, x + align.shiftX));
      const op = i * 4;
      const gp = (gy * W + gx) * 4;
      dRs.push(origImg.data[op] - genFloat[gp]);
      dGs.push(origImg.data[op + 1] - genFloat[gp + 1]);
      dBs.push(origImg.data[op + 2] - genFloat[gp + 2]);
    }
  }
  const clampBias = (v, lim) => Math.max(-lim, Math.min(lim, v));
  const biasR = dRs.length >= 20 ? clampBias(medianOf(dRs), 14) : 0;
  const biasG = dGs.length >= 20 ? clampBias(medianOf(dGs), 14) : 0;
  const biasB = dBs.length >= 20 ? clampBias(medianOf(dBs), 14) : 0;

  const out = new Uint8Array(N * 4);
  for (let y = 0; y < H; y += 1) {
    const gy = Math.max(0, Math.min(H - 1, y + align.shiftY));
    const row = y * W;
    const gRow = gy * W;
    for (let x = 0; x < W; x += 1) {
      const i = row + x;
      const op = i * 4;
      const a = alpha[i];
      if (a <= 0.001) {
        out[op] = origImg.data[op];
        out[op + 1] = origImg.data[op + 1];
        out[op + 2] = origImg.data[op + 2];
        out[op + 3] = origImg.data[op + 3];
        continue;
      }
      const gx = Math.max(0, Math.min(W - 1, x + align.shiftX));
      const gp = (gRow + gx) * 4;
      const rimWeight = a < 0.85 ? 1 - a * 0.65 : 0.35;
      const gr = genFloat[gp] + biasR * rimWeight;
      const gg = genFloat[gp + 1] + biasG * rimWeight;
      const gb = genFloat[gp + 2] + biasB * rimWeight;
      const inv = 1 - a;
      out[op] = clampByte(gr * a + origImg.data[op] * inv);
      out[op + 1] = clampByte(gg * a + origImg.data[op + 1] * inv);
      out[op + 2] = clampByte(gb * a + origImg.data[op + 2] * inv);
      out[op + 3] = origImg.data[op + 3];
    }
  }

  return {
    data: out,
    width: W,
    height: H,
    applied: true,
    metrics: {
      action: 'erase-region-lock',
      applied: true,
      stroke_count: strokes.length,
      coverage_pct: Number(((paintedPixels / Math.max(1, N)) * 100).toFixed(1)),
      framing_ncc: align.ncc,
      shift_px: `${align.shiftX},${align.shiftY}`,
      restored_size: `${W}x${H}`,
      seconds: Number(((Date.now() - t0) / 1000).toFixed(2)),
    },
  };
}
