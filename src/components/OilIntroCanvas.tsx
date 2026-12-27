import { useEffect, useRef, useState } from 'react';
import anvelEmblemUrl from '../assets/anvel-emblem.png';
import { AnvelMark } from './MeonMark';

interface OilIntroCanvasProps {
  theme: 'dark' | 'light';
  onSettled?: () => void;
}

const VERT_SRC = `#version 300 es
in vec2 aP;
void main() { gl_Position = vec4(aP, 0.0, 1.0); }
`;

const FRAG_SRC = `#version 300 es
precision highp float;
out vec4 outColor;
uniform sampler2D uA;
uniform sampler2D uB;
uniform vec2 uRes;
uniform vec2 uC;
uniform vec2 uLensC;
uniform vec2 uWaveC;
uniform vec4 uDrop[8];
uniform vec4 uRing[8];
uniform float uRingW;
uniform float uMerge;
uniform vec2 uMixR;
uniform float uReach;
uniform float uSeparate;
uniform vec4 uReveal;
uniform vec2 uHalf;
uniform float uCorner;
uniform float uW;
uniform float uProfile;
uniform float uH;
uniform float uCrown;
uniform float uDepth;
uniform float uIor;
uniform float uDisp;
uniform float uMag;
uniform float uRip;
uniform float uRipK;
uniform float uRipPh;
uniform float uRingLight;
uniform float uSlosh;
uniform float uSloshPh;
uniform float uHalo;
uniform float uEdgeLo;
uniform float uEdgeHi;
uniform float uTwist;
uniform vec4 uWave[4];
uniform vec2 uIconHalf;
uniform float uIconCorner;
uniform float uTray;
uniform float uMix;
uniform float uFree;
uniform float uMarkScale;
uniform float uReflect;
uniform float uGlow;
uniform float uLight;
uniform float uFade;
uniform float uDark;
uniform float uKeep;
uniform float uPuff;
uniform float uBlur;
uniform float uGrain;
uniform float uSeed;
uniform vec3 uGround;
uniform vec3 uInk;
uniform vec3 uShine;
uniform vec3 uOil;

float sdRB(vec2 p, vec2 c, vec2 hs, float corner) {
  vec2 b = max(hs, vec2(0.5));
  float r = min(corner, min(b.x, b.y));
  vec2 q = abs(p - c) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float rmin() { return max(min(uHalf.x, uHalf.y), 0.5); }
float imin() { return max(min(uIconHalf.x, uIconHalf.y), 0.5); }

float wobble(vec2 dv, float r) {
  float th = atan(dv.y, dv.x);
  return 0.6 * sin(2.0 * th + uRipPh * 0.3) + 0.35 * sin(3.0 * th - uRipPh * 0.2 + r * 3.0);
}

float dropField(vec2 p, out float rad, out float hk) {
  float F = 0.0, wr = 0.0, wh = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 dr = uDrop[i];
    if (dr.w <= 0.0 || dr.z <= 0.5) continue;
    float x = length(p - uC - dr.xy) / (dr.z * uReach);
    if (x >= 1.0) continue;
    float g = 1.0 - x * x;
    g = g * g * g;
    F += g; wr += g * dr.z; wh += g * dr.w;
  }
  rad = wr / max(F, 1e-6);
  hk = wh / max(F, 1e-6);
  return F;
}

float capH(vec4 dr, vec2 p) {
  float dd = length(p - uC - dr.xy);
  if (dd >= dr.z) return 0.0;
  float x = 1.0 - dd / dr.z;
  return dr.w * dr.z * sqrt(max(1.0 - (1.0 - x) * (1.0 - x), 0.0));
}

float dropsApart(vec2 p) {
  float h = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 dr = uDrop[i];
    if (dr.w <= 0.0 || dr.z <= 0.5) continue;
    h = max(h, capH(dr, p));
  }
  return h;
}

float dropEdge() {
  float e = 1.0 - 1.0 / (uReach * uReach);
  return e * e * e;
}

float unionH(float a, float b) {
  float k = a > 0.0 && b > 0.0 ? uMerge * 2.0 * a * b / (a + b) : 0.0;
  if (k <= 1e-3) return max(a, b);
  float q = max(k - abs(a - b), 0.0) / k;
  return max(a, b) + q * q * k * 0.25;
}

float height(vec2 p) {
  float h = 0.0;
  vec2 lc = uC + uLensC;
  if (uH > 0.0 || uRip > 0.0) {
    float sd = sdRB(p, lc, uHalf, uCorner);
    float w = max(uW, 0.5);
    float d = clamp(-sd, 0.0, w);
    float x = d / w;
    float steep = sqrt(max(1.0 - (1.0 - x) * (1.0 - x), 0.0));
    float soft = x * x * (3.0 - 2.0 * x);
    float men = w * mix(steep, soft, uProfile);
    float inner = clamp(-sd / rmin(), 0.0, 1.0);
    float crown = uCrown * rmin() * 0.35 * (1.0 - (1.0 - inner) * (1.0 - inner)) * step(sd, 0.0);
    h += uH * (men + crown);
    if (uSlosh > 0.0 && sd < 0.0) {
      vec2 q = (p - lc) / rmin();
      float wv = sin(3.1 * q.x + uSloshPh) * cos(2.3 * q.y - 0.7 * uSloshPh)
               + 0.6 * sin(2.0 * (q.x + q.y) - 1.3 * uSloshPh);
      h += uSlosh * rmin() * 0.045 * smoothstep(0.0, 0.35, inner) * wv;
    }
    if (uRip > 0.0 && sd < 0.0) {
      vec2 dv = p - lc;
      float r = length(dv) / rmin();
      float env = smoothstep(0.0, 0.35 * rmin(), -sd) * smoothstep(0.0, 0.12, r);
      h += uRip * rmin() * 0.07 * sin(r * uRipK * 6.2831853 - uRipPh + wobble(dv, r)) * env;
    }
  }
  float hd = 0.0;
  float rad, hk;
  float fd = dropField(p, rad, hk);
  float T = dropEdge();
  if (fd > T && uSeparate < 1.0) {
    float u = (fd - T) / (1.0 - T);
    float v = max(u - 1.0, 0.0);
    hd = hk * rad * (u < 1.0 ? sqrt(u * (2.0 - u)) : 1.0 + 0.35 * v * v / (1.0 + v));
  }
  if (uSeparate > 0.0) hd = mix(hd, dropsApart(p), uSeparate);
  if (hd > 0.0) h = unionH(max(h, 0.0), hd) + min(h, 0.0);
  for (int i = 0; i < 4; i++) {
    vec4 wv = uWave[i];
    if (wv.y <= 0.0) continue;
    float d = wv.w > 0.5 ? max(sdRB(p, uC, uIconHalf, uIconCorner), 0.0) : length(p - uC - uWaveC);
    float u = (d - wv.x) / max(wv.z, 1.0);
    h += wv.y * wv.z * exp(-u * u) * cos(1.9 * u);
  }
  for (int i = 0; i < 8; i++) {
    vec4 rg = uRing[i];
    if (rg.w <= 0.0) continue;
    float u = (length(p - uC - rg.xy) - rg.z) / max(uRingW, 1.0);
    h += rg.w * uRingW * exp(-u * u) * cos(1.9 * u);
  }
  if (uTray > 0.0) {
    float tw = max(1.5, 0.014 * imin());
    float s1 = sdRB(p, uC, uIconHalf * 1.025, uIconCorner * 1.02);
    float s2 = sdRB(p, uC + vec2(0.0, 0.03 * imin()), uIconHalf * vec2(1.05, 1.035), uIconCorner * 1.05);
    vec2 v = (p - uC) / max(uIconHalf, vec2(1.0));
    float sides = 0.25 + 0.75 * clamp(smoothstep(0.55, 0.95, abs(v.x)) + smoothstep(0.7, 1.0, v.y), 0.0, 1.0);
    h += uTray * imin() * 0.035 * (exp(-pow(s1 / tw, 2.0)) + 0.8 * sides * exp(-pow(s2 / tw, 2.0)));
  }
  return h;
}

vec2 markUv(vec2 q) { return (uC + (q - uC) / max(uMarkScale, 0.01)) / uRes; }

float gMix = 0.0;

vec4 contentAt(vec2 q, float lod) {
  vec4 a = textureLod(uA, markUv(q), lod);
  vec4 b = textureLod(uB, q / uRes, lod);
  return mix(a, b, gMix);
}

float alphaAt(vec2 q, float lod) {
  return mix(textureLod(uA, markUv(q), lod).a, textureLod(uB, q / uRes, lod).a, gMix);
}

vec2 lensWarp(vec2 q, vec2 p, float inside) {
  vec2 lc = uC + uLensC;
  vec2 d = q - lc;
  d /= mix(1.0, uMag, inside);
  float r = length(p - lc) / rmin();
  float a = uTwist * pow(max(1.0 - r, 0.0), 1.6) * inside;
  float cs = cos(a), sn = sin(a);
  return lc + vec2(cs * d.x - sn * d.y, sn * d.x + cs * d.y);
}

float dropMask(vec2 p) {
  float rad, hk;
  float F = dropField(p, rad, hk) - dropEdge();
  float merged = clamp(F / max(fwidth(F) * 1.5, 1e-5) + 0.5, 0.0, 1.0);
  float apart = 0.0;
  for (int i = 0; i < 8; i++) {
    vec4 dr = uDrop[i];
    if (dr.w <= 0.0 || dr.z <= 0.5) continue;
    apart = max(apart, 1.0 - smoothstep(-1.5, 1.5, length(p - uC - dr.xy) - dr.z));
  }
  return mix(merged, apart, uSeparate);
}

float revealMask(vec2 p) {
  if (uReveal.x < 0.5) return 0.0;
  float v = uReveal.x < 1.5 ? length(p - uC) - uReveal.y : (p.x - uC.x) - uReveal.y;
  return 1.0 - smoothstep(-uReveal.z, uReveal.z, v);
}

vec2 floorHit(vec2 p, vec3 n, float h, float ior) {
  vec3 dir = refract(vec3(0.0, 0.0, -1.0), n, 1.0 / ior);
  float t = (h + uDepth) / max(-dir.z, 0.05);
  return p + dir.xy * t;
}

vec3 env(vec3 r) {
  float c = cos(uLight), s = sin(uLight);
  vec3 k1 = normalize(vec3(0.62 * c + 0.55 * s, -0.55 * c + 0.62 * s, 0.6));
  vec3 k2 = normalize(vec3(-0.66 * c - 0.5 * s, 0.5 * c - 0.66 * s, 0.5));
  float a = pow(smoothstep(0.86, 1.0, dot(r, k1)), 1.5);
  float b = pow(smoothstep(0.8, 1.0, dot(r, k2)), 1.5);
  vec2 hz = normalize(r.xy + 1e-5);
  float lobe = 0.35 + 0.65 * pow(abs(dot(hz, normalize(k1.xy))), 2.0);
  float rim = smoothstep(0.55, 0.0, r.z) * lobe * 1.25;
  float sky = smoothstep(0.35, 1.0, dot(r, k1)) * 2.2 + smoothstep(0.5, 1.0, dot(r, k2)) * 0.8;
  return uShine * (2.4 * a + 1.2 * b + rim + sky) * smoothstep(0.9995, 0.97, r.z);
}

float hash(vec2 p) {
  p = fract(p * vec2(443.897, 441.423));
  p += dot(p, p.yx + 19.19);
  return fract((p.x + p.y) * p.x);
}

void main() {
  vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  gMix = uMix;
  if (uMixR.y > 0.0) gMix = max(gMix, 1.0 - smoothstep(-uMixR.y, uMixR.y, length(p - uC) - uMixR.x));
  float sd = sdRB(p, uC + uLensC, uHalf, uCorner);
  float inside = 1.0 - smoothstep(-1.5, 1.5, sd);
  float pxs = max(uRes.x, uRes.y) / 900.0;

  float h0 = height(p);
  float hpx = height(p + vec2(1.0, 0.0)), hmx = height(p - vec2(1.0, 0.0));
  float hpy = height(p + vec2(0.0, 1.0)), hmy = height(p - vec2(0.0, 1.0));
  vec2 g = vec2(hpx - hmx, hpy - hmy) * 0.5;
  float squeeze = (h0 + uDepth) * (abs(hpx + hmx - 2.0 * h0) + abs(hpy + hmy - 2.0 * h0)) * 0.35;
  vec3 n = normalize(vec3(-g, 1.0));

  float lod = uBlur;
  vec2 fr = floorHit(p, n, h0, uIor - uDisp);
  vec2 fg = floorHit(p, n, h0, uIor);
  vec2 fb = floorHit(p, n, h0, uIor + uDisp);
  float warpIn = step(0.0005, inside);
  vec2 qr = lensWarp(fr, p, warpIn);
  vec2 qg = lensWarp(fg, p, warpIn);
  vec2 qb = lensWarp(fb, p, warpIn);
  vec4 cr = contentAt(qr, lod);
  vec4 cg = contentAt(qg, lod);
  vec4 cb = contentAt(qb, lod);
  if (inside > 0.0005 && inside < 0.9995) {
    cr = mix(contentAt(fr, lod), cr, inside);
    cg = mix(contentAt(fg, lod), cg, inside);
    cb = mix(contentAt(fb, lod), cb, inside);
  }

  float m = max(max(inside, dropMask(p)), max(uFree, revealMask(p))) * uFade;
  vec3 alpha = vec3(cr.a, cg.a, cb.a) * m;

  float px = max(uRes.x, uRes.y) / 900.0;
  float a0 = alphaAt(qg, 3.2);
  float ax = alphaAt(qg + vec2(3.0 * px, 0.0), 3.2);
  float ay = alphaAt(qg + vec2(0.0, 3.0 * px), 3.2);
  vec3 ln = normalize(vec3(-(ax - a0), -(ay - a0), 0.22));
  vec3 L = normalize(vec3(-0.45, -0.65, 0.62));
  float dif = dot(ln, L);
  float gloss = pow(max(dot(reflect(-L, ln), vec3(0.0, 0.0, 1.0)), 0.0), 18.0);
  float edgeShade = 1.0 - a0;

  vec3 inkLit;
  if (uDark > 0.5) {
    inkLit = uInk * (1.0 + uPuff * (0.2 * (dif - 0.62) - 0.26 * edgeShade * edgeShade)) + uShine * gloss * 0.12 * uPuff;
  } else {
    inkLit = mix(uInk, uGround, uPuff * (0.16 * edgeShade * edgeShade + 0.05 * max(dif - 0.62, 0.0))) + uShine * gloss * 0.1 * uPuff;
  }

  vec3 paint = uKeep > 0.5 ? vec3(cr.r, cg.g, cb.b) * m : inkLit * alpha;
  vec3 ground = uGround;
  float oilAmt = clamp(h0 / max(0.12 * imin(), 1.0), 0.0, 1.0) * uFade;
  ground = mix(ground, uOil, 0.5 * oilAmt);
  vec3 trans = ground * (1.0 - alpha) + paint;
  float steep = max(1.0 - smoothstep(uEdgeLo, uEdgeHi, n.z), smoothstep(3.0, 10.0, squeeze) * step(0.001, uEdgeLo));
  float sliver = steep * (1.0 - smoothstep(2.0 * pxs, 9.0 * pxs, h0)) * uFade;
  trans = mix(trans, ground, sliver);

  float f0 = pow((uIor - 1.0) / (uIor + 1.0), 2.0);
  float cosT = clamp(n.z, 0.0, 1.0);
  float fres = f0 + (1.0 - f0) * pow(1.0 - cosT, 5.0);
  vec3 rd = reflect(vec3(0.0, 0.0, -1.0), n);
  vec3 refl = env(rd) * uReflect * uFade;
  refl = mix(refl, ground, sliver);

  vec3 col;
  if (uDark > 0.5) {
    col = trans * (1.0 - fres) + refl * fres;
  } else {
    col = trans * (1.0 - fres) + mix(trans, refl, 0.6) * fres;
  }

  if (uRingLight > 0.0 && sd < 0.0) {
    vec2 dv = p - uC - uLensC;
    float r = length(dv) / rmin();
    float w = 0.5 + 0.5 * sin(r * uRipK * 6.2831853 - uRipPh + wobble(dv, r) + 1.4);
    float side = mix(1.0, pow(abs(dv.x) / max(length(dv), 1e-3), 1.5), 0.7);
    float band = smoothstep(0.25, 0.8, w) * smoothstep(0.1, 0.32, r) * (1.0 - smoothstep(0.82, 0.98, r)) * side * uRingLight * uFade;
    if (uDark > 0.5) col += mix(uShine, vec3(0.78, 0.88, 1.0), 0.45) * band * 0.85;
    else col = mix(col, uInk, band * 0.75);
  }

  if (uHalo > 0.0) {
    float od = max(sd, 0.0) / rmin();
    float hal = uHalo * uFade * exp(-od * 2.2) * (1.0 - 0.5 * inside);
    if (uDark > 0.5) col += mix(uShine, vec3(0.45, 0.6, 1.0), 0.6) * hal * 0.16;
    else col = mix(col, uInk, hal * 0.05);
  }

  float bl = 0.5 * (alphaAt(qg, 4.5) + alphaAt(qg, 6.0)) * m * uGlow;
  if (uDark > 0.5) col += uInk * bl * 0.5;
  else col = mix(col, uInk, clamp(bl * 0.12, 0.0, 1.0));

  col += (hash(gl_FragCoord.xy + uSeed) - 0.5) * uGrain;
  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

// MetalForge /oil default Oil Drop parameters (one-shot settle at 3.55s)
const OIL_CFG = {
  corners: 0.5,
  ior: 1.47,
  dispersion: 0.04,
  depth: 0.6,
  reflect: 1.2,
  edgeClean: 0.85,
  magnify: 1.5,
  edge: 0.26,
  crown: 0.34,
  thick: 0.8,
  bubble: 0.7,
  slosh: 1.8,
  sloshSpeed: 10,
  tray: 1.8,
  merge: 0.9,
  mergeReach: 0.55,
  waves: 1,
  wordDepth: 0.25,
  vortexSize: 0.62,
  ripples: 0.6,
  rings: 1.6,
  ringLight: 1.6,
  twist: 1.2,
  wordLens: 0.9,
  wordMag: 1.4,
  streaks: 1,
  wordSpan: 1.15,
  wordGrow: 2.1,
  wordEdge: 0.5,
  lightTurn: 0.8,
  glow: 0.55,
  puff: 0.55,
  softness: 0.55,
  // Phase durations (seconds)
  gap: 0.12,
  appear: 0.2,
  grow: 0.1,
  icon: 0.67,
  drain: 0.35,
  bare: 0.08,
  vortex: 0.25,
  morph: 0.37,
  settle: 1.0,
  hold: 0.45,
};

const PHASE_KEYS = ['gap', 'appear', 'grow', 'icon', 'drain', 'bare', 'vortex', 'morph', 'settle', 'hold'] as const;
const BOUNDS: number[] = [];
{
  let acc = 0;
  for (const k of PHASE_KEYS) {
    acc += OIL_CFG[k];
    BOUNDS.push(acc);
  }
}
const SETTLE_END_SEC = BOUNDS[BOUNDS.length - 1]; // ~3.59s (completely settled hold frame)

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const backOut = (t: number) => 1 + 2.2 * Math.pow(t - 1, 3) + 1.2 * Math.pow(t - 1, 2);
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};

interface OilFrameState {
  hx: number;
  hy: number;
  corner: number;
  w: number;
  profile: number;
  H: number;
  crown: number;
  depth: number;
  disp: number;
  mag: number;
  rip: number;
  ripPh: number;
  ring: number;
  slosh: number;
  halo: number;
  twist: number;
  tray: number;
  mix: number;
  free: number;
  markScale: number;
  refl: number;
  glow: number;
  fade: number;
  waves: Array<[number, number, number, number]>;
}

function evalOilDrop(t: number, iconHalf: number, wordHalfW: number): OilFrameState {
  const r = BOUNDS;
  const o = iconHalf;
  const l = o * OIL_CFG.vortexSize;
  const i = wordHalfW;

  const n: OilFrameState = {
    hx: 0,
    hy: 0,
    corner: 0,
    w: 1,
    profile: 0,
    H: 0,
    crown: 0,
    depth: OIL_CFG.depth * o,
    disp: 1,
    mag: 1,
    rip: 0,
    ripPh: 0,
    ring: 0,
    slosh: 0,
    halo: 0,
    twist: 0,
    tray: 0,
    mix: 0,
    free: 0,
    markScale: 1,
    refl: 1,
    glow: 0,
    fade: 1,
    waves: [],
  };

  const u = (idx: number) => {
    const start = idx ? r[idx - 1] : 0;
    return clamp01((t - start) / Math.max(1e-6, r[idx] - start));
  };
  const setCirc = (s: number) => {
    n.hx = n.hy = s;
    n.corner = s;
    n.w = s;
  };
  const setSquircle = (s: number) => {
    n.hx = n.hy = s;
    n.corner = s * OIL_CFG.corners;
    n.w = s * OIL_CFG.edge;
  };

  let d = 0;
  while (d < PHASE_KEYS.length - 1 && t >= r[d]) d++;

  const ripPh = (t - r[5]) * 10;
  const midDrain = r[3] + (r[4] - r[3]) * 0.5;
  const k = clamp01((t - midDrain) / Math.max(1e-6, r[6] - midDrain));
  const markScale = lerp(1, 0.3, k * k * (3 - 2 * k));

  if (d === 0) {
    n.fade = 0;
  } else if (d === 1) {
    const p = u(1);
    setCirc(0.94 * o * easeOutCubic(p));
    n.H = OIL_CFG.bubble * lerp(0.7, 1, smoothstep(0.3, 1, p));
    n.glow = 0.5;
    n.mag = 1;
  } else if (d === 2) {
    const p = u(2);
    const s = easeOutCubic(p);
    const rad = o * lerp(0.94, 1, backOut(p));
    n.hx = n.hy = rad;
    n.corner = lerp(rad, rad * OIL_CFG.corners, s);
    n.w = lerp(rad, rad * OIL_CFG.edge, s);
    n.H = lerp(OIL_CFG.bubble, OIL_CFG.thick, s);
    n.crown = OIL_CFG.crown * s;
    n.mag = lerp(1, OIL_CFG.magnify + 0.12, s);
    n.tray = OIL_CFG.tray * s;
    n.glow = lerp(0.5, 1, s);
    n.slosh = s;
    n.disp = lerp(1, 2.2, s);
    n.free = smoothstep(0.3, 1, p);
  } else if (d === 3) {
    setSquircle(o);
    n.H = OIL_CFG.thick;
    n.crown = OIL_CFG.crown;
    n.tray = OIL_CFG.tray;
    n.free = 1;
    n.glow = 1;
    n.mag = lerp(OIL_CFG.magnify + 0.12, OIL_CFG.magnify - 0.08, u(3));
    n.slosh = lerp(1, 0.6, u(3));
    n.disp = 2.2;
  } else if (d === 4) {
    const p = u(4);
    const s = smoothstep(0, 0.55, p);
    setSquircle(o);
    n.H = OIL_CFG.thick * (1 - s);
    n.crown = OIL_CFG.crown * (1 - s);
    n.mag = lerp(OIL_CFG.magnify - 0.08, 1, easeInOutCubic(clamp01(p / 0.6)));
    n.slosh = 0.6 * (1 - s);
    n.disp = lerp(2.2, 1, s);
    n.tray = OIL_CFG.tray * (1 - smoothstep(0.55, 1, p));
    n.markScale = markScale;
    n.free = 1;
    n.glow = lerp(1, 0.35, s);
  } else if (d === 5) {
    n.markScale = markScale;
    n.free = 1;
    n.glow = 0.35;
  } else if (d === 6) {
    const p = u(6);
    const s = easeOutCubic(p);
    setCirc(l * s);
    n.H = 0.25 * s;
    n.mag = lerp(1, OIL_CFG.wordMag, s);
    n.rip = OIL_CFG.ripples * s;
    n.ripPh = ripPh;
    n.ring = smoothstep(0, 0.35, p);
    n.twist = OIL_CFG.twist * s;
    n.markScale = markScale;
    n.free = 1 - smoothstep(0, 0.25, p);
    n.glow = lerp(0.35, 0.7, s);
    n.halo = s;
  } else if (d === 7) {
    const p = u(7);
    const s = 1 - Math.pow(1 - p, 1.5);
    setCirc(lerp(l, i * OIL_CFG.wordSpan, s));
    n.w = lerp(l, i * OIL_CFG.wordEdge, s);
    n.profile = smoothstep(0, 0.2, p);
    n.depth = lerp(OIL_CFG.depth, OIL_CFG.wordDepth, s) * o;
    n.disp = lerp(1, 3, s);
    n.refl = lerp(1, 0.35, s);
    n.H = lerp(0.25, OIL_CFG.wordLens, s);
    n.mag = lerp(OIL_CFG.wordMag, 1, s);
    n.rip = OIL_CFG.ripples * Math.pow(1 - smoothstep(0, 0.22, p), 2);
    n.ripPh = ripPh;
    n.ring = 1 - smoothstep(0, 0.14, p);
    n.twist = OIL_CFG.twist * (1 - smoothstep(0, 0.08, p));
    n.mix = smoothstep(0, 0.15, p);
    n.markScale = 0.3;
    n.free = 0.2 * smoothstep(0.6, 1, p);
    n.glow = lerp(0.7, 0.6, s);
    n.halo = lerp(1, 0.5, s);
  } else if (d === 8) {
    const p = u(8);
    setCirc(i * lerp(OIL_CFG.wordSpan, Math.max(OIL_CFG.wordGrow, OIL_CFG.wordSpan), easeInOutCubic(p)));
    n.w = i * OIL_CFG.wordEdge;
    n.profile = 1;
    n.depth = OIL_CFG.wordDepth * o;
    n.disp = 3;
    n.refl = 0.35;
    n.H = OIL_CFG.wordLens * OIL_CFG.streaks * (1 - smoothstep(0.55, 1, p));
    n.mix = 1;
    n.free = lerp(0.2, 1, smoothstep(0, 0.5, p));
    n.glow = lerp(0.6, 0.3, p);
    n.halo = 0.5 * (1 - smoothstep(0, 0.8, p));
  } else {
    // Hold: 100% settled, undistorted logo + wordmark
    n.mix = 1;
    n.free = 1;
    n.glow = 0.3 * Math.exp(-3.2 * (t - r[8]));
  }

  const addWave = (at: number, startRad: number, spd: number, amp: number, width: number, decay: number, mode: number) => {
    if (t < at || n.fade <= 0) return;
    const dt = t - at;
    const strength = amp * OIL_CFG.waves * Math.exp(-dt * decay) * smoothstep(0, 0.05, dt);
    if (strength <= 0.0005) return;
    n.waves.push([startRad + spd * dt, strength, width, mode]);
  };
  addWave(r[0], 0.1 * o, 4.2 * o, 0.05, 0.06 * o, 6, 0);
  addWave(r[1], 0.02 * o, 0.45 * o, 0.06, 0.05 * o, 3, 1);
  for (let idx = 0; idx < 3; idx++) {
    addWave(r[5] + 0.07 * idx, 0.3 * l, 1.1 * o, 0.07, 0.05 * o, 2.2, 0);
  }
  if (n.waves.length > 4) {
    n.waves = n.waves.slice(-4);
  }

  return n;
}

/**
 * Draw the iridescent Anvel halo+horns emblem centered at (cx, cy) inside `size` px.
 * Preserves full holographic RGB colors when `emblemImg` is loaded; falls back to an
 * optical halo+horns silhouette if the image hasn't finished decoding yet.
 */
function drawAnvelEmblem(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  emblemImg: HTMLImageElement | null
) {
  if (emblemImg && emblemImg.complete && emblemImg.naturalWidth > 0) {
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(emblemImg, cx - size * 0.5, cy - size * 0.5, size, size);
    ctx.restore();
    return;
  }

  // Minimal fallback ring while image decodes
  ctx.save();
  ctx.strokeStyle = '#d8d4ff';
  ctx.lineWidth = Math.max(2, size * 0.06);
  ctx.beginPath();
  ctx.ellipse(cx, cy + size * 0.08, size * 0.36, size * 0.16, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function buildContentTextures(
  width: number,
  height: number,
  dpr: number,
  theme: 'dark' | 'light',
  emblemImg: HTMLImageElement | null
) {
  const cx = width * 0.5;
  const cy = height * 0.44;
  const baseUnit = Math.min(width / 1.55, height * 0.92);
  const iconHalf = Math.min(0.32 * baseUnit, 128 * dpr);
  // Emblem occupies ~90% width x ~62% height of its 512x512 square canvas
  const markSizeA = iconHalf * 1.44;

  // Texture A: standalone iridescent Anvel emblem
  const canvasA = document.createElement('canvas');
  canvasA.width = width;
  canvasA.height = height;
  const ctxA = canvasA.getContext('2d');
  if (ctxA) {
    drawAnvelEmblem(ctxA, cx, cy, markSizeA, emblemImg);
  }

  // Texture B: horizontal lockup [Anvel Emblem] Anvel
  const canvasB = document.createElement('canvas');
  canvasB.width = width;
  canvasB.height = height;
  const ctxB = canvasB.getContext('2d');

  let wordHalfW = width * 0.22;
  if (ctxB) {
    const label = 'Anvel';
    const textColor = theme === 'light' ? '#0b0c11' : '#f2f5fa';
    let fontSize = Math.min(Math.max(46 * dpr, 0.155 * baseUnit), 88 * dpr);
    const fontFamily =
      '-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", "PingFang SC", "Segoe UI", sans-serif';

    const measureLockup = (fs: number) => {
      ctxB.font = `700 ${fs}px ${fontFamily}`;
      const tracking = -0.03 * fs;
      const chars = Array.from(label);
      let textW = 0;
      for (let i = 0; i < chars.length; i++) {
        textW += ctxB.measureText(chars[i]).width;
        if (i < chars.length - 1) textW += tracking;
      }
      const emblemSize = fs * 1.24;
      const gap = fs * 0.22;
      return { textW, emblemSize, gap, totalW: emblemSize + gap + textW, tracking };
    };

    let m = measureLockup(fontSize);
    const maxTotalW = Math.min(width * 0.72, 560 * dpr);
    if (m.totalW > maxTotalW) {
      fontSize *= maxTotalW / m.totalW;
      m = measureLockup(fontSize);
    }

    const startX = cx - m.totalW * 0.5;
    drawAnvelEmblem(ctxB, startX + m.emblemSize * 0.5, cy - fontSize * 0.02, m.emblemSize, emblemImg);

    ctxB.font = `700 ${fontSize}px ${fontFamily}`;
    ctxB.fillStyle = textColor;
    ctxB.textBaseline = 'middle';
    ctxB.textAlign = 'left';
    let cursorX = startX + m.emblemSize + m.gap;
    const chars = Array.from(label);
    for (let i = 0; i < chars.length; i++) {
      ctxB.fillText(chars[i], cursorX, cy + fontSize * 0.03);
      cursorX += ctxB.measureText(chars[i]).width + m.tracking;
    }

    wordHalfW = Math.max(m.totalW * 0.54, iconHalf * 1.25);
  }

  return { canvasA, canvasB, cx, cy, iconHalf, wordHalfW };
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function uploadTexture(gl: WebGL2RenderingContext, tex: WebGLTexture, src: HTMLCanvasElement) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.generateMipmap(gl.TEXTURE_2D);
}

const DARK_PALETTE = {
  ground: [10 / 255, 10 / 255, 10 / 255] as const, // matches --nc-canvas-bg #0a0a0a seamlessly
  ink: [242 / 255, 245 / 255, 250 / 255] as const,
  shine: [238 / 255, 243 / 255, 255 / 255] as const,
  oil: [5 / 255, 7 / 255, 11 / 255] as const,
  darkFlag: 1.0,
};

const LIGHT_PALETTE = {
  ground: [250 / 255, 250 / 255, 250 / 255] as const, // matches --nc-canvas-bg #fafafa seamlessly
  ink: [11 / 255, 12 / 255, 17 / 255] as const,
  shine: [1, 1, 1] as const,
  oil: [228 / 255, 231 / 255, 239 / 255] as const,
  darkFlag: 0.0,
};

export function OilIntroCanvas({ theme, onSettled }: OilIntroCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const themeRef = useRef<'dark' | 'light'>(theme);
  const onSettledRef = useRef(onSettled);
  const redrawRef = useRef<(() => void) | null>(null);
  const [fallback, setFallback] = useState(false);

  themeRef.current = theme;
  onSettledRef.current = onSettled;

  // Redraw immediately when toggling dark/light theme after animation settles
  useEffect(() => {
    redrawRef.current?.();
  }, [theme]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });

    if (!gl) {
      setFallback(true);
      onSettledRef.current?.();
      return;
    }

    const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vert || !frag) {
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
      setFallback(true);
      onSettledRef.current?.();
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      setFallback(true);
      return;
    }
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      setFallback(true);
      return;
    }

    const vao = gl.createVertexArray();
    const vbo = gl.createBuffer();
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW);
    const aPLoc = gl.getAttribLocation(program, 'aP');
    gl.enableVertexAttribArray(aPLoc);
    gl.vertexAttribPointer(aPLoc, 2, gl.FLOAT, false, 0, 0);

    const texA = gl.createTexture();
    const texB = gl.createTexture();
    if (!texA || !texB) {
      setFallback(true);
      return;
    }

    const loc = (name: string) => gl.getUniformLocation(program, name);
    const U = {
      uA: loc('uA'),
      uB: loc('uB'),
      uRes: loc('uRes'),
      uC: loc('uC'),
      uLensC: loc('uLensC'),
      uWaveC: loc('uWaveC'),
      uDrop: loc('uDrop[0]'),
      uRing: loc('uRing[0]'),
      uRingW: loc('uRingW'),
      uMerge: loc('uMerge'),
      uMixR: loc('uMixR'),
      uReach: loc('uReach'),
      uSeparate: loc('uSeparate'),
      uReveal: loc('uReveal'),
      uHalf: loc('uHalf'),
      uCorner: loc('uCorner'),
      uW: loc('uW'),
      uProfile: loc('uProfile'),
      uH: loc('uH'),
      uCrown: loc('uCrown'),
      uDepth: loc('uDepth'),
      uIor: loc('uIor'),
      uDisp: loc('uDisp'),
      uMag: loc('uMag'),
      uRip: loc('uRip'),
      uRipK: loc('uRipK'),
      uRipPh: loc('uRipPh'),
      uRingLight: loc('uRingLight'),
      uSlosh: loc('uSlosh'),
      uSloshPh: loc('uSloshPh'),
      uHalo: loc('uHalo'),
      uEdgeLo: loc('uEdgeLo'),
      uEdgeHi: loc('uEdgeHi'),
      uTwist: loc('uTwist'),
      uWave: loc('uWave[0]'),
      uIconHalf: loc('uIconHalf'),
      uIconCorner: loc('uIconCorner'),
      uTray: loc('uTray'),
      uMix: loc('uMix'),
      uFree: loc('uFree'),
      uMarkScale: loc('uMarkScale'),
      uReflect: loc('uReflect'),
      uGlow: loc('uGlow'),
      uLight: loc('uLight'),
      uFade: loc('uFade'),
      uDark: loc('uDark'),
      uKeep: loc('uKeep'),
      uPuff: loc('uPuff'),
      uBlur: loc('uBlur'),
      uGrain: loc('uGrain'),
      uSeed: loc('uSeed'),
      uGround: loc('uGround'),
      uInk: loc('uInk'),
      uShine: loc('uShine'),
      uOil: loc('uOil'),
    };

    const zeroDrops = new Float32Array(32);
    const zeroRings = new Float32Array(32);
    const waveArr = new Float32Array(16);

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let metrics = { cx: 640, cy: 350, iconHalf: 110, wordHalfW: 260, dpr: 1 };
    let currentT = reducedMotion ? SETTLE_END_SEC : 0;
    let settled = reducedMotion;
    let rafId = 0;
    let destroyed = false;

    const emblemImg = new Image();
    emblemImg.decoding = 'async';
    emblemImg.src = anvelEmblemUrl;

    const syncSizeAndTextures = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(4, Math.round(rect.width * dpr));
      const h = Math.max(4, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const built = buildContentTextures(w, h, dpr, themeRef.current, emblemImg);
      metrics = { cx: built.cx, cy: built.cy, iconHalf: built.iconHalf, wordHalfW: built.wordHalfW, dpr };
      uploadTexture(gl, texA, built.canvasA);
      uploadTexture(gl, texB, built.canvasB);
      gl.viewport(0, 0, w, h);
    };

    const renderAt = (t: number) => {
      if (destroyed) return;
      const w = canvas.width;
      const h = canvas.height;
      const pal = themeRef.current === 'light' ? LIGHT_PALETTE : DARK_PALETTE;
      const st = evalOilDrop(t, metrics.iconHalf, metrics.wordHalfW);

      gl.useProgram(program);
      gl.bindVertexArray(vao);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, texA);
      gl.uniform1i(U.uA, 0);

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, texB);
      gl.uniform1i(U.uB, 1);

      gl.uniform2f(U.uRes, w, h);
      gl.uniform2f(U.uC, metrics.cx, metrics.cy);
      gl.uniform2f(U.uLensC, 0, 0);
      gl.uniform2f(U.uWaveC, 0, 0);
      gl.uniform4fv(U.uDrop, zeroDrops);
      gl.uniform4fv(U.uRing, zeroRings);
      gl.uniform1f(U.uRingW, 1);
      gl.uniform1f(U.uMerge, OIL_CFG.merge);
      gl.uniform2f(U.uMixR, 0, 0);
      gl.uniform1f(U.uReach, 1 + 0.6 * OIL_CFG.mergeReach);
      gl.uniform1f(U.uSeparate, 0);
      gl.uniform4f(U.uReveal, 0, 0, 0, 0);

      gl.uniform2f(U.uHalf, st.hx, st.hy);
      gl.uniform1f(U.uCorner, st.corner);
      gl.uniform1f(U.uW, st.w);
      gl.uniform1f(U.uProfile, st.profile);
      gl.uniform1f(U.uH, st.H);
      gl.uniform1f(U.uCrown, st.crown);
      gl.uniform1f(U.uDepth, st.depth);
      gl.uniform1f(U.uIor, OIL_CFG.ior);
      gl.uniform1f(U.uDisp, OIL_CFG.dispersion * st.disp);
      gl.uniform1f(U.uMag, st.mag);
      gl.uniform1f(U.uRip, st.rip);
      gl.uniform1f(U.uRipK, OIL_CFG.rings);
      gl.uniform1f(U.uRipPh, st.ripPh);
      gl.uniform1f(U.uRingLight, OIL_CFG.ringLight * st.ring);
      gl.uniform1f(U.uSlosh, OIL_CFG.slosh * st.slosh);
      gl.uniform1f(U.uSloshPh, t * OIL_CFG.sloshSpeed);
      gl.uniform1f(U.uHalo, st.halo);

      const edgeLo = 0.6 * OIL_CFG.edgeClean;
      const edgeHi = edgeLo + 0.45 * Math.min(2 * OIL_CFG.edgeClean, 1) + 0.001;
      gl.uniform1f(U.uEdgeLo, edgeLo);
      gl.uniform1f(U.uEdgeHi, edgeHi);
      gl.uniform1f(U.uTwist, st.twist);

      waveArr.fill(0);
      for (let i = 0; i < st.waves.length && i < 4; i++) {
        const wv = st.waves[i];
        waveArr[i * 4] = wv[0];
        waveArr[i * 4 + 1] = wv[1];
        waveArr[i * 4 + 2] = wv[2];
        waveArr[i * 4 + 3] = wv[3];
      }
      gl.uniform4fv(U.uWave, waveArr);

      gl.uniform2f(U.uIconHalf, metrics.iconHalf, metrics.iconHalf);
      gl.uniform1f(U.uIconCorner, metrics.iconHalf * OIL_CFG.corners);
      gl.uniform1f(U.uTray, st.tray);
      gl.uniform1f(U.uMix, st.mix);
      gl.uniform1f(U.uFree, st.free);
      gl.uniform1f(U.uMarkScale, st.markScale);
      gl.uniform1f(U.uReflect, OIL_CFG.reflect * st.refl);
      gl.uniform1f(U.uGlow, OIL_CFG.glow * st.glow);
      gl.uniform1f(U.uLight, t * OIL_CFG.lightTurn * 0.25);
      gl.uniform1f(U.uFade, st.fade);
      gl.uniform1f(U.uDark, pal.darkFlag);
      gl.uniform1f(U.uKeep, 1);
      gl.uniform1f(U.uPuff, OIL_CFG.puff);
      gl.uniform1f(U.uBlur, OIL_CFG.softness * (metrics.dpr > 1.5 ? 1 : 0.6));
      gl.uniform1f(U.uGrain, 0);
      gl.uniform1f(U.uSeed, 0);
      gl.uniform3f(U.uGround, pal.ground[0], pal.ground[1], pal.ground[2]);
      gl.uniform3f(U.uInk, pal.ink[0], pal.ink[1], pal.ink[2]);
      gl.uniform3f(U.uShine, pal.shine[0], pal.shine[1], pal.shine[2]);
      gl.uniform3f(U.uOil, pal.oil[0], pal.oil[1], pal.oil[2]);

      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    syncSizeAndTextures();
    redrawRef.current = () => {
      syncSizeAndTextures();
      renderAt(currentT);
    };

    const onEmblemReady = () => {
      if (destroyed) return;
      syncSizeAndTextures();
      renderAt(currentT);
    };
    if (!emblemImg.complete) {
      emblemImg.addEventListener('load', onEmblemReady, { once: true });
    }

    let resizeObserver: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        if (destroyed) return;
        syncSizeAndTextures();
        renderAt(currentT);
      });
      resizeObserver.observe(canvas);
    }

    if (reducedMotion) {
      renderAt(SETTLE_END_SEC);
      onSettledRef.current?.();
    } else {
      let startMs = performance.now();
      let pausedAccum = 0;

      const tick = (now: number) => {
        if (destroyed || document.hidden) return;
        const t = pausedAccum + (now - startMs) / 1000;
        if (t >= SETTLE_END_SEC) {
          currentT = SETTLE_END_SEC;
          renderAt(SETTLE_END_SEC);
          if (!settled) {
            settled = true;
            onSettledRef.current?.();
          }
          return; // Stop cleanly on the fully revealed frame
        }
        currentT = t;
        renderAt(t);
        rafId = requestAnimationFrame(tick);
      };

      const onVisibility = () => {
        if (destroyed || settled) return;
        if (document.hidden) {
          pausedAccum += (performance.now() - startMs) / 1000;
          cancelAnimationFrame(rafId);
        } else {
          startMs = performance.now();
          cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(tick);
        }
      };
      document.addEventListener('visibilitychange', onVisibility);
      rafId = requestAnimationFrame(tick);

      return () => {
        destroyed = true;
        redrawRef.current = null;
        cancelAnimationFrame(rafId);
        resizeObserver?.disconnect();
        document.removeEventListener('visibilitychange', onVisibility);
        gl.deleteTexture(texA);
        gl.deleteTexture(texB);
        gl.deleteBuffer(vbo);
        gl.deleteVertexArray(vao);
        gl.deleteProgram(program);
        gl.getExtension('WEBGL_LOSE_CONTEXT')?.loseContext();
      };
    }

    return () => {
      destroyed = true;
      redrawRef.current = null;
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      gl.deleteTexture(texA);
      gl.deleteTexture(texB);
      gl.deleteBuffer(vbo);
      gl.deleteVertexArray(vao);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_LOSE_CONTEXT')?.loseContext();
    };
  }, []);

  if (fallback) {
    return (
      <div className="mc-launcher-fallback-lockup" aria-label="Anvel">
        <AnvelMark size={54} variant="emblem" />
        <span>Anvel</span>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      className="mc-launcher-oil-canvas"
      role="img"
      aria-label="Anvel"
    />
  );
}
