/**
 * Anvel Independent Official Website — Real-time Graphics & Kinetic Physics Engine
 * Pure native ES Module · Zero external dependencies · HTTP & file:// safe (0 CORS)
 *
 * Modules:
 *  1. Dual-Layer 3D Chromatic Dispersion Glass Orbs Engine (#bg-orbs-canvas & #fg-orbs-canvas)
 *  2. Fast Preloader Choreography (Act 00)
 *  3. Native-Scroll Spring Interpolation, Blur Reveal & Multi-Act Parallax (Act 01/03/04/06)
 *  4. Act 05 4-Step Sticky Workflow Stage, SVG Progress Ring & Live Compare/Mix/Lock Controls
 *  5. Act 07 Giant Feature Matrix & 2D Damped Spring Floating Preview / Mobile Accordion
 *  6. Act 08 Dark Glass 3-Tab Foundation Panel & 3 Interactive Micro-Demos
 *  7. Header Navigation, Back-to-Top, Story Modal & Fullscreen Lightbox Modal
 *  8. Verification & Automation Hook (window.ANVEL_ENGINE)
 */

const clamp = (v, min, max) => (v < min ? min : v > max ? max : v);
const lerp = (a, b, t) => a + (b - a) * t;
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0 || 1), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutExpo = (t) => (t >= 1 ? 1 : 1 - Math.pow(2, -10 * t));
const easeInOutCubic = (t) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

const $ = (sel, root = document) => (root ? root.querySelector(sel) : null);
const $$ = (sel, root = document) =>
  root ? Array.from(root.querySelectorAll(sel)) : [];

/* ==========================================================================
   Configuration & Constants
   ========================================================================== */

const ORB_ASSET_PATHS = [
  './assets/orb-portrait.jpg',           // 0
  './assets/orb-coat.jpg',               // 1
  './assets/orb-mix-v1.jpg',             // 2
  './assets/orb-mix-v2.jpg',             // 3
  './assets/orb-duo.jpg',                // 4
  './assets/orb-fragrance.jpg',          // 5
  './assets/07-project-hub-folders.png', // 6
  './assets/anvel-emblem.png',           // 7
];

const ORB_COUNT = 18;
const SPRITE_SIZE = 256;
const SPRITE_CENTER = SPRITE_SIZE / 2;
const SPRITE_RADIUS = 112; // Leaves 16px margin for outer RGB chromatic halo
const SPRITE_DRAW_RATIO = SPRITE_SIZE / (SPRITE_RADIUS * 2);

const RING_CIRCUMFERENCE = 125.66;

const CANVAS_DAG_EDGES = [
  [0, 3],
  [1, 3],
  [1, 4],
  [2, 4],
  [3, 6],
  [4, 6],
  [5, 7],
  [6, 8],
  [7, 9],
  [8, 9],
  [4, 7],
];

// Deterministic orb distribution: indices 0..6 are the 7 core Singularity orbs
const ORB_SPRITE_MAP = [
  0, 1, 2, 3, 4, 5, 6, 7,
  0, 2, 3, 5, 1, 4, 6, 2, 0, 5,
];

// Normalized Hero perimeter slots (avoids center headline/CTA zone)
const HERO_SLOTS = [
  { x: 0.09, y: 0.22, z: 0.34, r: 56 },
  { x: 0.90, y: 0.20, z: -0.28, r: 62 },
  { x: 0.14, y: 0.56, z: -0.42, r: 48 },
  { x: 0.88, y: 0.54, z: 0.44, r: 54 },
  { x: 0.07, y: 0.84, z: 0.24, r: 44 },
  { x: 0.93, y: 0.82, z: -0.36, r: 50 },
  { x: 0.23, y: 0.14, z: -0.52, r: 38 },
  { x: 0.77, y: 0.13, z: 0.22, r: 42 },
];

// Act 03 Manifesto: 5 background (z < 0) + 5 foreground (z >= 0) threading through 7vw text
const MANIFESTO_SLOTS = [
  { x: 0.12, y: 0.24, z: -0.58, r: 62, speed: 0.42 },
  { x: 0.84, y: 0.20, z: 0.48,  r: 58, speed: 0.76 },
  { x: 0.30, y: 0.44, z: 0.36,  r: 50, speed: 0.64 },
  { x: 0.68, y: 0.48, z: -0.44, r: 66, speed: 0.35 },
  { x: 0.18, y: 0.70, z: 0.54,  r: 56, speed: 0.84 },
  { x: 0.86, y: 0.66, z: -0.52, r: 60, speed: 0.40 },
  { x: 0.48, y: 0.28, z: -0.68, r: 48, speed: 0.30 },
  { x: 0.54, y: 0.76, z: 0.30,  r: 46, speed: 0.68 },
  { x: 0.08, y: 0.50, z: -0.36, r: 44, speed: 0.48 },
  { x: 0.92, y: 0.42, z: 0.24,  r: 42, speed: 0.60 },
];

// Quiet peripheral coordinates for Act 05–08 (ambient depth only, never blocks stage)
const AMBIENT_SLOTS = [
  { x: 0.05, y: 0.18, z: -0.82, r: 44 },
  { x: 0.95, y: 0.24, z: -0.76, r: 48 },
  { x: 0.04, y: 0.78, z: -0.88, r: 42 },
  { x: 0.96, y: 0.74, z: -0.78, r: 46 },
  { x: 0.12, y: 0.94, z: -0.92, r: 36 },
  { x: 0.88, y: 0.08, z: -0.90, r: 38 },
];

/* ==========================================================================
   Shared Engine State
   ========================================================================== */

const reducedMotionQuery = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null;
const desktopHoverQuery = window.matchMedia
  ? window.matchMedia('(hover: hover) and (min-width: 901px)')
  : null;

const state = {
  ready: false,
  reducedMotion: Boolean(reducedMotionQuery && reducedMotionQuery.matches),
  desktopHover: Boolean(desktopHoverQuery && desktopHoverQuery.matches),
  vw: window.innerWidth || 1440,
  vh: window.innerHeight || 900,
  dpr: Math.min(window.devicePixelRatio || 1, 2),
  scrollY: window.scrollY || window.pageYOffset || 0,
  smoothY: window.scrollY || window.pageYOffset || 0,
  activeAct: '01',
  coreMode: 'vault', // 'vault' | 'canvas'
  coreMorph: 0,      // 0 = vault, 1 = canvas (smoothly interpolated)
  activeStep: 1,
  step3Mode: 'mix',  // 'mix' | 'lock'
  compareSplit: 58,
  compareUserControlled: false,
  compareDragging: false,
  compareRingVisible: true,
  upscaleMode: '2k', // '2k' | '4k'
  singularityP: 0,
  singularityPulsed: false,
  singularityShockwaves: [], // { age, duration }
  specTab: 'cli',    // 'cli' | 'skills' | 'trust'
  menuOpen: false,
  storyOpen: false,
  lightboxOpen: false,
  spritesLoaded: 0,
  pointerX: (window.innerWidth || 1440) * 0.5,
  pointerY: (window.innerHeight || 900) * 0.5,
  pointerActive: false,
  heroTiltX: 0,
  heroTiltY: 0,
  heroTargetTiltX: 0,
  heroTargetTiltY: 0,
  heroGlareX: 50,
  heroGlareY: 50,
  heroTargetGlareX: 50,
  heroTargetGlareY: 50,
  fgMix: 1,
  fgDirty: true,
  rafId: 0,
  lastTime: 0,
  elapsed: 0,
  staticRenderedOnce: false,
};

// Cached DOM References (all null-safe)
const dom = {};

function collectDOM() {
  dom.bgCanvas = $('#bg-orbs-canvas');
  dom.fgCanvas = $('#fg-orbs-canvas');
  dom.header = $('#site-header');
  dom.brandHomeLink = $('#brand-home-link');
  dom.menuToggle = $('#btn-menu-toggle');
  dom.menuDropdown = $('#nav-menu-dropdown');
  dom.backTop = $('#btn-back-top');

  // Act 00 Preloader
  dom.preloader = $('#preloader');
  dom.preloaderEmblem = $('#preloader-emblem');
  dom.preloaderPercent = $('#preloader-percent');
  dom.preloaderSkip = $('#btn-preloader-skip');

  // Acts
  dom.acts = {
    '01': $('#act-01'),
    '02': $('#act-02'),
    '03': $('#act-03'),
    '04': $('#act-04'),
    '05': $('#act-05'),
    '06': $('#act-06'),
    '07': $('#act-07'),
    '08': $('#act-08'),
    '09': $('#act-09'),
  };

  // Act 01
  dom.heroStage3d = $('#hero-stage-3d');

  // Act 02
  dom.whatisCoreTabs = $('#whatis-core-tabs');
  dom.whatisOrbZone = $('#whatis-orb-zone');
  dom.coreModeBtns = $$('[data-core-mode]');

  // Act 03
  dom.manifestoLines = $$('.manifesto-line');

  // Act 04
  dom.singularityCore = $('#singularity-core');
  dom.singularityEmblem = $('#singularity-emblem');
  dom.singularityPulse = $('#singularity-pulse');
  dom.singularityCaption = $('#singularity-caption');

  // Act 05
  dom.stepHud = $('#step-progress-hud');
  dom.stepRingArc = $('#step-ring-arc');
  dom.stepRingCounter = $('#step-ring-counter');
  dom.stepJumpBtns = $$('[data-jump-step]');
  dom.stepNavBtns = $$('[data-step-nav]');
  dom.workflowPanels = $$('.workflow-panel[data-step]');
  dom.act05StepScoped = dom.acts['05'] ? $$('[data-step]', dom.acts['05']) : [];
  dom.act05StepCopies = dom.acts['05'] ? $$('[data-step-copy]', dom.acts['05']) : [];
  dom.step3Subtoggle = $('#step3-subtoggle');
  dom.compareBox = $('#compare-slider-box');
  dom.compareAfter = $('#compare-after-layer');
  dom.compareHandle = $('#compare-handle');
  dom.compareRedRing = $('#compare-red-ring');
  dom.btnCompareRing = $('#btn-compare-ring');
  dom.compareUpscalePill = $('#compare-upscale-pill');

  // Act 06
  dom.ribbonCols = [$('#ribbon-col-1'), $('#ribbon-col-2'), $('#ribbon-col-3')];

  // Act 07
  dom.featureList = $('#feature-list');
  dom.featureRows = $$('.feature-row');
  dom.featureGhostBg = $('#feature-ghost-bg');
  dom.featureFloatPreview = $('#feature-float-preview');
  dom.featurePreviewImg = $('#feature-preview-img');
  dom.featurePreviewBadge = $('#feature-preview-badge');
  dom.featurePreviewCaption = $('#feature-preview-caption');

  // Act 08
  dom.specTabsWrap = $('#spec-tabs');
  dom.specTabs = $$('[data-spec-tab]');
  dom.specPanels = $$('[data-spec-panel]');
  dom.btnCliConnect = $('#btn-cli-demo-connect');
  dom.cliDemoSteps = $('#cli-demo-steps');
  dom.btnSkillHotSync = $('#btn-skill-hotsync');
  dom.skillHotSyncStatus = $('#skill-hotsync-status');
  dom.btnSkillBootstrap = $('#btn-skill-bootstrap');
  dom.skillBootstrapBar = $('#skill-bootstrap-bar');
  dom.skillBootstrapStage = $('#skill-bootstrap-stage');

  // Act 09
  dom.footerOrbAnchor = $('#footer-orb-anchor');

  // Modals
  dom.storyModal = $('#story-modal');
  dom.btnStoryClose = $('#btn-story-close');
  dom.lightboxModal = $('#lightbox-modal');
  dom.lightboxImg = $('#lightbox-img');
  dom.lightboxCaption = $('#lightbox-caption');
  dom.btnLightboxClose = $('#btn-lightbox-close');

  // Blur reveals
  dom.blurReveals = $$('[data-blur-reveal]');
}

/* ==========================================================================
   Section Layout Metrics Cache (Scroll-Independent Document Coordinates)
   ========================================================================== */

const metrics = {
  acts: {},
};

function measureLayout() {
  state.vw = window.innerWidth || 1440;
  state.vh = window.innerHeight || 900;
  state.dpr = Math.min(window.devicePixelRatio || 1, 2);
  state.desktopHover = Boolean(desktopHoverQuery && desktopHoverQuery.matches);

  const curScroll = window.scrollY || window.pageYOffset || 0;
  for (const key of Object.keys(dom.acts)) {
    const el = dom.acts[key];
    if (!el) continue;
    const rect = el.getBoundingClientRect();
    const top = rect.top + curScroll;
    const height = Math.max(1, el.offsetHeight || rect.height);
    metrics.acts[key] = {
      top,
      height,
      bottom: top + height,
      center: top + height * 0.5,
    };
  }

  resizeCanvases();
}

/* ==========================================================================
   MODULE 1: Dual-Layer 3D Chromatic Dispersion Glass Orbs Physics Engine
   ========================================================================== */

let bgCtx = null;
let fgCtx = null;
const orbSprites = [];
const orbs = [];

/**
 * Creates a 256x256 offscreen convex-lens optical glass orb sprite.
 * Strictly avoids getImageData() so both http:// and file:// run with 0 CORS errors.
 */
function renderOrbSprite(img, spriteIndex) {
  const off = document.createElement('canvas');
  off.width = SPRITE_SIZE;
  off.height = SPRITE_SIZE;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  const C = SPRITE_CENTER;
  const R = SPRITE_RADIUS;
  const isEmblem = spriteIndex === 7;

  // Pass 0: Subtle ambient outer optical chromatic halo
  const outerHalo = ctx.createRadialGradient(C, C, R * 0.85, C, C, R + 14);
  outerHalo.addColorStop(0, 'rgba(56, 189, 248, 0.09)');
  outerHalo.addColorStop(0.55, 'rgba(168, 85, 247, 0.06)');
  outerHalo.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = outerHalo;
  ctx.beginPath();
  ctx.arc(C, C, R + 14, 0, Math.PI * 2);
  ctx.fill();

  // Pass 1: Spherical clip + base dark glass & magnified image crop
  ctx.save();
  ctx.beginPath();
  ctx.arc(C, C, R, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  // Rich dark obsidian glass substrate (crucial for fallback & transparent emblem PNG)
  const baseGrad = ctx.createRadialGradient(
    C - R * 0.28,
    C - R * 0.3,
    R * 0.06,
    C,
    C,
    R * 1.05
  );
  if (isEmblem) {
    baseGrad.addColorStop(0, '#1f2336');
    baseGrad.addColorStop(0.55, '#11121a');
    baseGrad.addColorStop(1, '#08080c');
  } else {
    baseGrad.addColorStop(0, '#272936');
    baseGrad.addColorStop(0.6, '#14151c');
    baseGrad.addColorStop(1, '#0a0a0e');
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(C - R, C - R, R * 2, R * 2);

  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    if (isEmblem) {
      // Fit holographic emblem cleanly inside crystal glass core
      const fitScale = (R * 1.44) / Math.max(iw, ih);
      const dw = iw * fitScale;
      const dh = ih * fitScale;
      ctx.drawImage(img, C - dw * 0.5, C - dh * 0.5, dw, dh);
    } else {
      // Convex lens cover crop with subtle 1.18x optical magnification
      const coverScale = (R * 2 * 1.18) / Math.min(iw, ih);
      const dw = iw * coverScale;
      const dh = ih * coverScale;
      // Slightly favor upper-center framing for portraits (indices 0, 2, 3, 4)
      const yBias = spriteIndex === 0 || spriteIndex === 2 || spriteIndex === 3 ? -R * 0.08 : 0;
      ctx.drawImage(img, C - dw * 0.5, C - dh * 0.5 + yBias, dw, dh);
    }
  } else {
    // Procedural iridescent fallback gradient while image loads
    const hueShift = (spriteIndex * 43) % 360;
    const fb = ctx.createLinearGradient(C - R, C - R, C + R, C + R);
    fb.addColorStop(0, `hsla(${(200 + hueShift) % 360}, 62%, 34%, 0.65)`);
    fb.addColorStop(0.5, 'rgba(24, 24, 32, 0.55)');
    fb.addColorStop(1, `hsla(${(275 + hueShift) % 360}, 68%, 36%, 0.65)`);
    ctx.fillStyle = fb;
    ctx.fillRect(C - R, C - R, R * 2, R * 2);
  }

  // Pass 2: Deep 3D Spherical Volume Shading & Limb Darkening
  const volGrad = ctx.createRadialGradient(
    C - R * 0.25,
    C - R * 0.28,
    R * 0.08,
    C,
    C,
    R
  );
  volGrad.addColorStop(0, 'rgba(255, 255, 255, 0.08)');
  volGrad.addColorStop(0.52, 'rgba(0, 0, 0, 0.00)');
  volGrad.addColorStop(0.84, 'rgba(5, 5, 12, 0.36)');
  volGrad.addColorStop(1, 'rgba(2, 2, 8, 0.72)');
  ctx.fillStyle = volGrad;
  ctx.fillRect(C - R, C - R, R * 2, R * 2);

  // Subtle internal chromatic edge refraction band (screen composite, 0 getImageData)
  ctx.save();
  ctx.globalCompositeOperation = 'screen';
  const prismRim = ctx.createLinearGradient(C - R, C - R, C + R, C + R);
  prismRim.addColorStop(0, 'rgba(56, 189, 248, 0.28)');
  prismRim.addColorStop(0.32, 'rgba(56, 189, 248, 0.0)');
  prismRim.addColorStop(0.68, 'rgba(168, 85, 247, 0.0)');
  prismRim.addColorStop(1, 'rgba(168, 85, 247, 0.30)');
  ctx.strokeStyle = prismRim;
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(C, C, R - 4, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Pass 3: Top Fresnel Specular Crescent & Soft Glass Reflection Arcs
  ctx.save();
  ctx.translate(C - R * 0.26, C - R * 0.42);
  ctx.rotate(-0.42);
  ctx.scale(1, 0.46);
  const specGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, R * 0.56);
  specGrad.addColorStop(0, 'rgba(255, 255, 255, 0.64)');
  specGrad.addColorStop(0.45, 'rgba(224, 244, 255, 0.22)');
  specGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = specGrad;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.56, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Crisp upper-left inner glass reflection arc
  const upperArcGrad = ctx.createLinearGradient(
    C - R * 0.85,
    C - R * 0.85,
    C + R * 0.2,
    C - R * 0.1
  );
  upperArcGrad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
  upperArcGrad.addColorStop(0.45, 'rgba(255, 255, 255, 0.68)');
  upperArcGrad.addColorStop(0.8, 'rgba(186, 230, 253, 0.36)');
  upperArcGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.strokeStyle = upperArcGrad;
  ctx.lineWidth = 2.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(C, C, R - 4.5, -Math.PI * 0.84, -Math.PI * 0.2);
  ctx.stroke();

  // Lower-right soft caustic reflection bounce
  const lowerArcGrad = ctx.createLinearGradient(
    C,
    C + R * 0.5,
    C + R * 0.85,
    C + R * 0.2
  );
  lowerArcGrad.addColorStop(0, 'rgba(192, 132, 252, 0)');
  lowerArcGrad.addColorStop(0.5, 'rgba(216, 180, 254, 0.34)');
  lowerArcGrad.addColorStop(1, 'rgba(168, 85, 247, 0)');
  ctx.strokeStyle = lowerArcGrad;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(C, C, R - 6.5, Math.PI * 0.1, Math.PI * 0.44);
  ctx.stroke();

  ctx.restore(); // end circular clip

  // Pass 4: RGB Chromatic Dispersion Dual Rim Strokes (#38BDF8 cyan & #A855F7 violet)
  ctx.save();
  ctx.globalCompositeOperation = 'screen';

  // Cyan upper-left shifted rim
  const cyanGrad = ctx.createLinearGradient(C - R, C - R, C + R * 0.5, C + R * 0.4);
  cyanGrad.addColorStop(0, 'rgba(56, 189, 248, 0.90)');
  cyanGrad.addColorStop(0.48, 'rgba(56, 189, 248, 0.36)');
  cyanGrad.addColorStop(1, 'rgba(56, 189, 248, 0)');
  ctx.strokeStyle = cyanGrad;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(C - 1.5, C - 1.3, R - 0.5, -Math.PI * 0.96, -Math.PI * 0.04);
  ctx.stroke();

  // Violet/Magenta lower-right shifted rim
  const violetGrad = ctx.createLinearGradient(C - R * 0.4, C - R * 0.4, C + R, C + R);
  violetGrad.addColorStop(0, 'rgba(168, 85, 247, 0)');
  violetGrad.addColorStop(0.52, 'rgba(168, 85, 247, 0.36)');
  violetGrad.addColorStop(1, 'rgba(168, 85, 247, 0.90)');
  ctx.strokeStyle = violetGrad;
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.arc(C + 1.5, C + 1.3, R - 0.5, Math.PI * 0.04, Math.PI * 0.96);
  ctx.stroke();

  ctx.restore();

  // Hairline neutral glass perimeter bind
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(C, C, R - 0.5, 0, Math.PI * 2);
  ctx.stroke();

  return off;
}

function initOrbSprites() {
  for (let i = 0; i < ORB_ASSET_PATHS.length; i++) {
    // Immediate procedural glass sprite so frame 1 is never blank
    orbSprites[i] = renderOrbSprite(null, i);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      orbSprites[i] = renderOrbSprite(img, i);
      state.spritesLoaded += 1;
      if (state.reducedMotion) {
        renderStaticOrbsFrame();
      }
    };
    img.onerror = () => {
      // Retain procedural optical glass fallback seamlessly
    };
    img.src = ORB_ASSET_PATHS[i];
  }
}

function initOrbs() {
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < ORB_COUNT; i++) {
    const t = (i + 0.5) / ORB_COUNT;
    const phi = Math.acos(1 - 2 * t);
    const theta = goldenAngle * i;
    const shellR = 0.46 + (i % 3) * 0.26; // Layered 3D cluster shell

    const heroSlot = HERO_SLOTS[i] || {
      x: 0.5 + Math.cos(theta) * 0.65,
      y: 0.5 + Math.sin(theta) * 0.65,
      z: -0.6,
      r: 36,
    };

    // Deterministic organic canvas scatter positions inside [0.12..0.88]
    const cxSeed = 0.16 + (((i * 37 + 13) % 73) / 73) * 0.68;
    const cySeed = 0.16 + (((i * 53 + 29) % 71) / 71) * 0.68;

    orbs.push({
      id: i,
      x: heroSlot.x * state.vw,
      y: heroSlot.y * state.vh,
      z: heroSlot.z,
      vx: 0,
      vy: 0,
      vz: 0,
      tx: heroSlot.x * state.vw,
      ty: heroSlot.y * state.vh,
      tz: heroSlot.z,
      radius: heroSlot.r,
      tradius: heroSlot.r,
      alpha: i < 8 ? 1 : 0,
      talpha: i < 8 ? 1 : 0,
      spriteIdx: ORB_SPRITE_MAP[i % ORB_SPRITE_MAP.length],
      phase: i * 1.17 + 0.4,
      speed: 0.34 + (i % 5) * 0.09,
      // Persistent canvas free-collision positions (relative to #whatis-orb-zone)
      freeX: cxSeed,
      freeY: cySeed,
      freeVx: Math.cos(i * 2.1) * 0.04,
      freeVy: Math.sin(i * 1.7) * 0.04,
      // Act 09 Fibonacci 3D sphere cluster coordinates
      clusterX: Math.sin(phi) * Math.cos(theta) * shellR,
      clusterY: Math.sin(phi) * Math.sin(theta) * shellR * 0.84,
      clusterZ: Math.cos(phi) * 0.85,
      clusterR: 34 + ((i * 17) % 28),
    });
  }
}

function resizeCanvases() {
  const w = state.vw;
  const h = state.vh;
  const dpr = state.dpr;
  for (const canvas of [dom.bgCanvas, dom.fgCanvas]) {
    if (!canvas) continue;
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
    }
  }
  if (dom.bgCanvas) {
    bgCtx = dom.bgCanvas.getContext('2d');
    if (bgCtx) bgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (dom.fgCanvas) {
    fgCtx = dom.fgCanvas.getContext('2d');
    if (fgCtx) fgCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  state.fgDirty = true;
}

/**
 * Determine which Act currently dominates viewport center & smooth transitions.
 */
function determineActiveAct(scrollY) {
  const probe = scrollY + state.vh * 0.48;
  const keys = ['01', '02', '03', '04', '05', '06', '07', '08', '09'];
  let best = '01';
  for (const k of keys) {
    const m = metrics.acts[k];
    if (!m) continue;
    if (probe >= m.top) {
      best = k;
    }
  }
  return best;
}

/**
 * Compute target coordinates (tx, ty, tz, tradius, talpha) for all 18 orbs
 * according to the active act & smooth scroll progress.
 */
function updateOrbChoreography(dt, time) {
  const vw = state.vw;
  const vh = state.vh;
  const isMobile = vw <= 900;
  const vpScale = clamp(Math.min(vw / 1440, vh / 900), isMobile ? 0.56 : 0.68, 1.15);
  const act = state.activeAct;

  // Smooth foreground canvas visibility: visible on Acts 01/02/03/04/09, faded on Acts 05-08
  const wantsFg = act === '01' || act === '02' || act === '03' || act === '04' || act === '09';
  const fgTarget = wantsFg ? 1 : 0;
  state.fgMix = lerp(state.fgMix, fgTarget, state.reducedMotion ? 1 : 1 - Math.exp(-7.5 * dt));

  // Smooth coreMode morph factor (0 = vault grid, 1 = canvas free DAG)
  const targetMorph = state.coreMode === 'canvas' ? 1 : 0;
  state.coreMorph = lerp(
    state.coreMorph,
    targetMorph,
    state.reducedMotion ? 1 : 1 - Math.exp(-7 * dt)
  );

  // Pointer normalized offset [-1, 1]
  const pnx = state.pointerActive ? (state.pointerX / vw) * 2 - 1 : 0;
  const pny = state.pointerActive ? (state.pointerY / vh) * 2 - 1 : 0;

  // Anchor rects (live viewport coordinates so fixed canvases lock onto scrolling DOM)
  let act02Zone = null;
  if (act === '02' && dom.whatisOrbZone) {
    const r = dom.whatisOrbZone.getBoundingClientRect();
    if (r.width > 40 && r.height > 40) {
      act02Zone = r;
    }
  }

  let singCenter = { x: vw * 0.5, y: vh * 0.5 };
  if (act === '04' && dom.singularityCore) {
    const r = dom.singularityCore.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      singCenter = { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    }
  }

  let footerCenter = { x: vw * 0.5, y: vh * 0.5 };
  if (act === '09') {
    if (dom.footerOrbAnchor) {
      const r = dom.footerOrbAnchor.getBoundingClientRect();
      footerCenter = {
        x: r.left + r.width * 0.5,
        y: clamp(r.top + r.height * 0.5, vh * 0.22, vh * 0.78),
      };
    } else if (dom.acts['09']) {
      const r = dom.acts['09'].getBoundingClientRect();
      footerCenter = {
        x: vw * 0.5,
        y: clamp(r.top + r.height * 0.46, vh * 0.25, vh * 0.75),
      };
    }
  }

  // Update organic Act 02 canvas-mode free physics when in Act 02
  if (act === '02' && state.coreMorph > 0.04 && !state.reducedMotion) {
    const activeCount = 10;
    for (let i = 0; i < activeCount; i++) {
      const o = orbs[i];
      // Gentle orbital buoyancy
      o.freeVx += Math.cos(time * 0.8 + o.phase) * 0.045 * dt;
      o.freeVy += Math.sin(time * 0.72 + o.phase * 1.3) * 0.045 * dt;
      // Soft damping
      const damp = Math.pow(0.96, dt * 60);
      o.freeVx *= damp;
      o.freeVy *= damp;
      o.freeX += o.freeVx * dt;
      o.freeY += o.freeVy * dt;
      // Elastic box containment
      if (o.freeX < 0.12) { o.freeX = 0.12; o.freeVx = Math.abs(o.freeVx) * 0.8 + 0.02; }
      if (o.freeX > 0.88) { o.freeX = 0.88; o.freeVx = -Math.abs(o.freeVx) * 0.8 - 0.02; }
      if (o.freeY < 0.14) { o.freeY = 0.14; o.freeVy = Math.abs(o.freeVy) * 0.8 + 0.02; }
      if (o.freeY > 0.86) { o.freeY = 0.86; o.freeVy = -Math.abs(o.freeVy) * 0.8 - 0.02; }
    }
    // Pairwise elastic collision in normalized zone space
    const minDist = 0.23;
    for (let i = 0; i < activeCount; i++) {
      for (let j = i + 1; j < activeCount; j++) {
        const a = orbs[i];
        const b = orbs[j];
        const dx = b.freeX - a.freeX;
        const dy = b.freeY - a.freeY;
        const dist = Math.hypot(dx, dy) || 0.001;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.5;
          const nx = dx / dist;
          const ny = dy / dist;
          a.freeX -= nx * push;
          a.freeY -= ny * push;
          b.freeX += nx * push;
          b.freeY += ny * push;
          a.freeVx -= nx * push * 1.6;
          a.freeVy -= ny * push * 1.6;
          b.freeVx += nx * push * 1.6;
          b.freeVy += ny * push * 1.6;
        }
      }
    }
  }

  // Compute Act 03 scroll progress inside #act-03
  let act03Prog = 0;
  if (act === '03' && metrics.acts['03']) {
    const m3 = metrics.acts['03'];
    act03Prog = clamp((state.smoothY - (m3.top - vh * 0.5)) / (m3.height + vh * 0.5), 0, 1);
  }

  // Assign targets for each orb
  for (let i = 0; i < ORB_COUNT; i++) {
    const orb = orbs[i];
    const driftX = state.reducedMotion ? 0 : Math.cos(time * orb.speed + orb.phase) * 14 * vpScale;
    const driftY = state.reducedMotion ? 0 : Math.sin(time * orb.speed * 0.85 + orb.phase) * 16 * vpScale;

    if (act === '01') {
      // Act 01 Hero: 8 primary orbs orbiting outer perimeter around 3D stage
      if (i < 8) {
        const slot = HERO_SLOTS[i];
        let baseX = slot.x * vw;
        let baseY = slot.y * vh;
        // On mobile, pull orbs slightly closer to top/bottom margins so they frame cleanly
        if (isMobile) {
          baseX = slot.x < 0.5 ? slot.x * vw * 0.65 + 14 : vw - (1 - slot.x) * vw * 0.65 - 14;
        }
        const parX = pnx * (18 + slot.z * 26);
        const parY = pny * (14 + slot.z * 22);
        orb.tx = baseX + driftX + parX;
        orb.ty = baseY + driftY + parY - Math.min(state.smoothY * (0.14 + slot.z * 0.08), vh * 0.4);
        orb.tz = slot.z;
        orb.tradius = slot.r * vpScale;
        orb.talpha = isMobile && i >= 6 ? 0.55 : 0.96;
      } else {
        // Remaining 10 orbs quietly staged outside viewport periphery
        const angle = (i / ORB_COUNT) * Math.PI * 2;
        orb.tx = vw * 0.5 + Math.cos(angle) * vw * 0.72;
        orb.ty = vh * 0.5 + Math.sin(angle) * vh * 0.72;
        orb.tz = -0.8;
        orb.tradius = 32 * vpScale;
        orb.talpha = 0;
      }
    } else if (act === '02') {
      // Act 02 Dual-Core: 10 orbs gathered in #whatis-orb-zone (Vault Matrix <-> Canvas Free DAG)
      if (i < 10) {
        const zx = act02Zone ? act02Zone.left : (isMobile ? vw * 0.06 : vw * 0.52);
        const zy = act02Zone ? act02Zone.top : (isMobile ? vh * 0.54 : vh * 0.18);
        const zw = act02Zone ? act02Zone.width : (isMobile ? vw * 0.88 : vw * 0.42);
        const zh = act02Zone ? act02Zone.height : (isMobile ? vh * 0.36 : vh * 0.64);

        // Vault Mode: symmetric 3-4-3 archival matrix shelf
        let row, col, colsInRow;
        if (i < 3) { row = 0; col = i; colsInRow = 3; }
        else if (i < 7) { row = 1; col = i - 3; colsInRow = 4; }
        else { row = 2; col = i - 7; colsInRow = 3; }

        const padX = Math.min(zw * 0.14, 68);
        const padY = Math.min(zh * 0.14, 52);
        const usableW = Math.max(120, zw - padX * 2);
        const usableH = Math.max(110, zh - padY * 2 - 48);
        const stepX = colsInRow > 1 ? usableW / (colsInRow - 1) : 0;
        // Center the 3-orb rows neatly relative to the 4-orb middle row
        const rowInset = colsInRow === 3 ? usableW * 0.12 : 0;
        const vaultX = zx + padX + rowInset + (colsInRow === 3 ? (col / 2) * (usableW - rowInset * 2) : col * stepX);
        const vaultY = zy + padY + (row / 2) * usableH + (state.reducedMotion ? 0 : Math.sin(time * 1.4 + row * 0.9 + col * 0.5) * 4);
        const vaultZ = (row - 1) * 0.24;

        // Canvas Mode: free-floating collision coordinates inside zone
        const canvasX = zx + orb.freeX * zw;
        const canvasY = zy + orb.freeY * zh;
        const canvasZ = Math.sin(orb.phase + time * 0.5) * 0.45;

        const m = state.coreMorph;
        orb.tx = lerp(vaultX, canvasX, m) + pnx * 10 * (0.4 + m * 0.6);
        orb.ty = lerp(vaultY, canvasY, m) + pny * 10 * (0.4 + m * 0.6);
        orb.tz = lerp(vaultZ, canvasZ, m);

        const maxGridR = Math.min(usableW / 7.2, usableH / 5.4, 48);
        orb.tradius = clamp(maxGridR * lerp(0.95, 1.06, m), 24, 48);
        orb.talpha = 0.96;
      } else {
        const angle = (i / ORB_COUNT) * Math.PI * 2;
        orb.tx = vw * 0.78 + Math.cos(angle) * vw * 0.55;
        orb.ty = vh * 0.5 + Math.sin(angle) * vh * 0.65;
        orb.tz = -0.85;
        orb.tradius = 28 * vpScale;
        orb.talpha = 0;
      }
    } else if (act === '03') {
      // Act 03 Manifesto: 10 orbs split front/back weaving through 7vw manifesto lines
      if (i < 10) {
        const slot = MANIFESTO_SLOTS[i];
        const rise = (act03Prog - 0.5) * vh * slot.speed * 0.75;
        const spread = (act03Prog - 0.5) * (slot.x < 0.5 ? -56 : 56);
        orb.tx = slot.x * vw + spread + driftX + pnx * (16 + slot.z * 28);
        orb.ty = slot.y * vh - rise + driftY + pny * (12 + slot.z * 22);
        orb.tz = slot.z;
        orb.tradius = slot.r * vpScale;
        orb.talpha = 0.94;
      } else {
        const angle = (i / ORB_COUNT) * Math.PI * 2;
        orb.tx = vw * 0.5 + Math.cos(angle) * vw * 0.72;
        orb.ty = vh * 0.5 + Math.sin(angle) * vh * 0.72;
        orb.tz = -0.8;
        orb.tradius = 30 * vpScale;
        orb.talpha = 0;
      }
    } else if (act === '04') {
      // Act 04 Singularity: 7 core orbs spiral into #singularity-core over p in [0..0.60]
      const p = state.singularityP;
      if (i < 7) {
        const spiralT = easeInOutCubic(clamp(p / 0.6, 0, 1));
        const maxOrbitR = Math.min(vw * 0.4, vh * 0.42, 420);
        const baseAngle = (i / 7) * Math.PI * 2 - Math.PI * 0.5;
        const idleSpin = state.reducedMotion ? 0 : time * 0.22;
        const angle = baseAngle + idleSpin + spiralT * Math.PI * 2.65;
        const dist = maxOrbitR * Math.pow(1 - spiralT, 1.28);

        orb.tx = singCenter.x + Math.cos(angle) * dist;
        orb.ty = singCenter.y + Math.sin(angle) * dist * 0.86;
        orb.tz = Math.sin(angle) * 0.45 * (1 - spiralT) + 0.15 * spiralT;
        orb.tradius = lerp(52 * vpScale, 14 * vpScale, spiralT);
        // Dissolve cleanly into core right as shockwave fires (~0.56 -> 0.64)
        orb.talpha = 1 - smoothstep(0.52, 0.63, p);
      } else {
        orb.tx = singCenter.x + Math.cos(i * 1.4) * vw * 0.68;
        orb.ty = singCenter.y + Math.sin(i * 1.4) * vh * 0.68;
        orb.tz = -0.85;
        orb.tradius = 26 * vpScale;
        orb.talpha = 0;
      }
    } else if (act === '09') {
      // Act 09 Footer: ALL 18 orbs converge into iconic Elva centered 3D glass sphere cluster!
      const clusterRadius = isMobile
        ? Math.min(vw * 0.36, 152)
        : Math.min(vw * 0.22, vh * 0.32, 238);
      const rotSpeed = state.reducedMotion ? 0 : time * 0.16;
      const cosR = Math.cos(rotSpeed);
      const sinR = Math.sin(rotSpeed);

      // Gentle 3D Y-axis rotation of the Fibonacci cloud
      const rx = orb.clusterX * cosR - orb.clusterZ * sinR * 0.45;
      const rz = orb.clusterX * sinR * 0.45 + orb.clusterZ * cosR;
      const ry = orb.clusterY;

      // Subtle tilt response to mouse
      const mouseTiltX = pnx * (20 + rz * 28);
      const mouseTiltY = pny * (16 + rz * 22);

      orb.tx = footerCenter.x + rx * clusterRadius + driftX * 0.42 + mouseTiltX;
      orb.ty = footerCenter.y + ry * clusterRadius + driftY * 0.42 + mouseTiltY;
      orb.tz = clamp(rz, -0.85, 0.85);
      orb.tradius = orb.clusterR * (isMobile ? 0.62 : vpScale * 0.94);
      orb.talpha = 0.96;
    } else {
      // Acts 05–08: Quiet deep peripheral ambient depth only
      if (i < AMBIENT_SLOTS.length) {
        const slot = AMBIENT_SLOTS[i];
        orb.tx = slot.x * vw + driftX * 0.7;
        orb.ty = slot.y * vh + driftY * 0.7;
        orb.tz = slot.z;
        orb.tradius = slot.r * vpScale;
        orb.talpha = isMobile ? 0.12 : 0.18;
      } else {
        const angle = (i / ORB_COUNT) * Math.PI * 2;
        orb.tx = vw * 0.5 + Math.cos(angle) * vw * 0.75;
        orb.ty = vh * 0.5 + Math.sin(angle) * vh * 0.75;
        orb.tz = -0.95;
        orb.tradius = 26 * vpScale;
        orb.talpha = 0;
      }
    }
  }

  // Integrate springs & micro-repulsion
  const dt60 = Math.min(dt * 60, 2.5);
  const stiffness = act === '04' ? 0.16 : 0.088;
  const damping = act === '04' ? 0.74 : 0.80;

  for (let i = 0; i < ORB_COUNT; i++) {
    const orb = orbs[i];
    if (state.reducedMotion) {
      orb.x = orb.tx;
      orb.y = orb.ty;
      orb.z = orb.tz;
      orb.radius = orb.tradius;
      orb.alpha = orb.talpha;
      orb.vx = orb.vy = orb.vz = 0;
      continue;
    }

    // Spring towards target
    orb.vx = (orb.vx + (orb.tx - orb.x) * stiffness * dt60) * Math.pow(damping, dt60);
    orb.vy = (orb.vy + (orb.ty - orb.y) * stiffness * dt60) * Math.pow(damping, dt60);
    orb.vz = (orb.vz + (orb.tz - orb.z) * stiffness * dt60) * Math.pow(damping, dt60);

    // Cursor micro-repulsion in Hero, Act 02 Canvas, Act 03 & Act 09 Footer cluster
    if (
      state.pointerActive &&
      orb.alpha > 0.25 &&
      (act === '01' || (act === '02' && state.coreMorph > 0.35) || act === '03' || act === '09')
    ) {
      const dx = orb.x - state.pointerX;
      const dy = orb.y - state.pointerY;
      const dist = Math.hypot(dx, dy) || 1;
      const repelRadius = act === '09' ? 195 : 175;
      if (dist < repelRadius) {
        const strength = Math.pow(1 - dist / repelRadius, 2) * (act === '09' ? 5.2 : 3.6);
        orb.vx += (dx / dist) * strength * dt60;
        orb.vy += (dy / dist) * strength * dt60;
      }
    }

    orb.x += orb.vx * dt60;
    orb.y += orb.vy * dt60;
    orb.z += orb.vz * dt60;
    orb.radius = lerp(orb.radius, orb.tradius, 1 - Math.exp(-8 * dt));
    orb.alpha = lerp(orb.alpha, orb.talpha, 1 - Math.exp(-7 * dt));
  }

  // Soft pairwise collision separation in Act 09 cluster so all 18 spheres read crisply
  if (act === '09' && !state.reducedMotion) {
    for (let i = 0; i < ORB_COUNT; i++) {
      for (let j = i + 1; j < ORB_COUNT; j++) {
        const a = orbs[i];
        const b = orbs[j];
        // Only softly repel spheres on similar depth planes so front/back layering still feels 3D
        if (Math.abs(a.z - b.z) > 0.45) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        const minSep = (a.radius + b.radius) * 0.78;
        if (dist < minSep) {
          const push = ((minSep - dist) / minSep) * 2.1 * dt60;
          const nx = dx / dist;
          const ny = dy / dist;
          a.x -= nx * push;
          a.y -= ny * push;
          b.x += nx * push;
          b.y += ny * push;
        }
      }
    }
  }

  // Advance Act 04 singularity shockwaves
  if (state.singularityShockwaves.length > 0) {
    for (let i = state.singularityShockwaves.length - 1; i >= 0; i--) {
      const sw = state.singularityShockwaves[i];
      sw.age += dt;
      if (sw.age >= sw.duration) {
        state.singularityShockwaves.splice(i, 1);
      }
    }
  }
}

/**
 * Render subtle architectural vault shelf ticks OR glowing Bezier DAG wires in Act 02.
 */
function drawAct02FieldEffects(ctx, time) {
  if (state.activeAct !== '02' || !ctx) return;

  // Vault architectural reference ticks (visible when coreMorph < 0.85)
  const vaultAlpha = (1 - state.coreMorph) * 0.22;
  if (vaultAlpha > 0.01) {
    ctx.save();
    ctx.strokeStyle = `rgba(245, 245, 247, ${vaultAlpha.toFixed(3)})`;
    ctx.lineWidth = 1;
    const arm = 7;
    for (let i = 0; i < 10; i++) {
      const o = orbs[i];
      if (o.alpha < 0.2) continue;
      const bx = o.x;
      const by = o.y;
      const off = o.radius + 11;
      // Minimal corner reticle ticks framing each archived sphere
      ctx.beginPath();
      ctx.moveTo(bx - off, by - off + arm);
      ctx.lineTo(bx - off, by - off);
      ctx.lineTo(bx - off + arm, by - off);
      ctx.moveTo(bx + off - arm, by + off);
      ctx.lineTo(bx + off, by + off);
      ctx.lineTo(bx + off, by + off - arm);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Canvas Mode glowing cyan-to-violet Bezier DAG node wires + traveling light pulses
  const wireAlpha = state.coreMorph;
  if (wireAlpha > 0.02) {
    ctx.save();
    ctx.lineCap = 'round';
    for (let eIdx = 0; eIdx < CANVAS_DAG_EDGES.length; eIdx++) {
      const [ai, bi] = CANVAS_DAG_EDGES[eIdx];
      const a = orbs[ai];
      const b = orbs[bi];
      if (!a || !b || a.alpha < 0.2 || b.alpha < 0.2) continue;

      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const curveSign = eIdx % 2 === 0 ? 1 : -1;
      const cpx = mx - dy * 0.16 * curveSign;
      const cpy = my + dx * 0.16 * curveSign;

      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      grad.addColorStop(0, `rgba(9, 137, 216, ${(0.52 * wireAlpha).toFixed(3)})`);
      grad.addColorStop(0.5, `rgba(94, 70, 246, ${(0.44 * wireAlpha).toFixed(3)})`);
      grad.addColorStop(1, `rgba(133, 13, 238, ${(0.56 * wireAlpha).toFixed(3)})`);

      // Soft outer glow stroke
      ctx.strokeStyle = grad;
      ctx.lineWidth = 3.5;
      ctx.globalAlpha = 0.26 * wireAlpha;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
      ctx.stroke();

      // Crisp inner data wire
      ctx.lineWidth = 1.25;
      ctx.globalAlpha = 0.85 * wireAlpha;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
      ctx.stroke();

      // Traveling optical pulse bead along quadratic Bezier
      if (!state.reducedMotion) {
        const pt = (time * 0.42 + eIdx * 0.19) % 1;
        const inv = 1 - pt;
        const px = inv * inv * a.x + 2 * inv * pt * cpx + pt * pt * b.x;
        const py = inv * inv * a.y + 2 * inv * pt * cpy + pt * pt * b.y;
        const beadGrad = ctx.createRadialGradient(px, py, 0, px, py, 9);
        beadGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.95 * wireAlpha).toFixed(3)})`);
        beadGrad.addColorStop(0.38, `rgba(56, 189, 248, ${(0.65 * wireAlpha).toFixed(3)})`);
        beadGrad.addColorStop(1, 'rgba(133, 13, 238, 0)');
        ctx.globalAlpha = 1;
        ctx.fillStyle = beadGrad;
        ctx.beginPath();
        ctx.arc(px, py, 9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

/**
 * Render Act 04 spiral accretion energy filaments and chromatic dispersion shockwave rings.
 */
function drawSingularityEffects(bg, fg) {
  if (state.activeAct !== '04' && state.singularityShockwaves.length === 0) return;

  let cx = state.vw * 0.5;
  let cy = state.vh * 0.5;
  if (dom.singularityCore) {
    const r = dom.singularityCore.getBoundingClientRect();
    if (r.width > 0 || r.height > 0) {
      cx = r.left + r.width * 0.5;
      cy = r.top + r.height * 0.5;
    }
  }

  // Subtle converging accretion filaments while 7 orbs pull inward (p in 0.04..0.60)
  const p = state.singularityP;
  if (bg && state.activeAct === '04' && p > 0.03 && p < 0.62) {
    const filamentAlpha = smoothstep(0.03, 0.16, p) * (1 - smoothstep(0.50, 0.62, p)) * 0.42;
    if (filamentAlpha > 0.01) {
      bg.save();
      bg.lineWidth = 1.2;
      for (let i = 0; i < 7; i++) {
        const o = orbs[i];
        const grad = bg.createLinearGradient(o.x, o.y, cx, cy);
        grad.addColorStop(0, `rgba(56, 189, 248, ${(filamentAlpha * 0.3).toFixed(3)})`);
        grad.addColorStop(1, `rgba(168, 85, 247, ${filamentAlpha.toFixed(3)})`);
        bg.strokeStyle = grad;
        bg.beginPath();
        bg.moveTo(o.x, o.y);
        bg.quadraticCurveTo(
          (o.x + cx) * 0.5 - (o.y - cy) * 0.18,
          (o.y + cy) * 0.5 + (o.x - cx) * 0.18,
          cx,
          cy
        );
        bg.stroke();
      }
      bg.restore();
    }
  }

  // Expanding RGB chromatic dispersion shockwave rings on #fg-orbs-canvas
  if (fg && state.singularityShockwaves.length > 0) {
    const maxR = Math.min(state.vw, state.vh) * 0.62;
    fg.save();
    fg.globalCompositeOperation = 'screen';
    for (const sw of state.singularityShockwaves) {
      const t = clamp(sw.age / sw.duration, 0, 1);
      const eased = easeOutExpo(t);
      const radius = 44 + eased * maxR;
      const alpha = (1 - t) * (1 - t) * 0.82;
      if (alpha <= 0.01) continue;

      // Leading Cyan ring (#38BDF8)
      fg.strokeStyle = `rgba(56, 189, 248, ${alpha.toFixed(3)})`;
      fg.lineWidth = lerp(4.2, 1.0, eased);
      fg.beginPath();
      fg.arc(cx, cy, radius + 3.5, 0, Math.PI * 2);
      fg.stroke();

      // Core specular white ring
      fg.strokeStyle = `rgba(255, 255, 255, ${(alpha * 0.55).toFixed(3)})`;
      fg.lineWidth = lerp(2.2, 0.7, eased);
      fg.beginPath();
      ctxArc(fg, cx, cy, radius);
      fg.stroke();

      // Trailing Violet ring (#A855F7)
      fg.strokeStyle = `rgba(168, 85, 247, ${alpha.toFixed(3)})`;
      fg.lineWidth = lerp(4.6, 1.2, eased);
      fg.beginPath();
      fg.arc(cx, cy, Math.max(8, radius - 4.5), 0, Math.PI * 2);
      fg.stroke();
    }
    fg.restore();
    state.fgDirty = true;
  }
}

function ctxArc(ctx, x, y, r) {
  ctx.arc(x, y, r, 0, Math.PI * 2);
}

const sortedOrbIndices = Array.from({ length: ORB_COUNT }, (_, i) => i);

function renderOrbs(time) {
  if (!bgCtx && !fgCtx) return;

  const vw = state.vw;
  const vh = state.vh;

  if (bgCtx) {
    bgCtx.clearRect(0, 0, vw, vh);
  }
  if (fgCtx && state.fgDirty) {
    fgCtx.clearRect(0, 0, vw, vh);
    state.fgDirty = false;
  }

  // Draw Act 02 field grid / Bezier DAG wires behind spheres on bg canvas
  drawAct02FieldEffects(bgCtx, time);

  // Draw Act 04 accretion filaments behind spheres
  drawSingularityEffects(bgCtx, null);

  // Back-to-front painter's sort by z
  sortedOrbIndices.sort((ia, ib) => orbs[ia].z - orbs[ib].z);

  let drewFg = false;

  for (let k = 0; k < ORB_COUNT; k++) {
    const orb = orbs[sortedOrbIndices[k]];
    if (orb.alpha < 0.012 || orb.radius < 2) continue;

    const isFront = orb.z >= 0;
    const effectiveAlpha = isFront ? orb.alpha * state.fgMix : orb.alpha;
    if (effectiveAlpha < 0.012) continue;

    const targetCtx = isFront ? fgCtx : bgCtx;
    if (!targetCtx) continue;

    const persp = clamp(1 + orb.z * 0.24, 0.56, 1.38);
    const visualR = orb.radius * persp;
    const drawSize = visualR * 2 * SPRITE_DRAW_RATIO;
    const half = drawSize * 0.5;

    // Frustum culling with generous margin
    if (
      orb.x + half < -20 ||
      orb.x - half > vw + 20 ||
      orb.y + half < -20 ||
      orb.y - half > vh + 20
    ) {
      continue;
    }

    const sprite = orbSprites[orb.spriteIdx];
    if (!sprite) continue;

    // Subtle atmospheric depth attenuation for far background spheres
    const depthFade = orb.z < -0.45 ? lerp(0.76, 1, (orb.z + 1) / 0.55) : 1;
    targetCtx.globalAlpha = clamp(effectiveAlpha * depthFade, 0, 1);
    targetCtx.drawImage(sprite, orb.x - half, orb.y - half, drawSize, drawSize);

    if (isFront) drewFg = true;
  }

  if (bgCtx) bgCtx.globalAlpha = 1;
  if (fgCtx) fgCtx.globalAlpha = 1;

  // Draw Act 04 shockwave rings on foreground canvas
  if (state.singularityShockwaves.length > 0 && fgCtx) {
    drawSingularityEffects(null, fgCtx);
    drewFg = true;
  }

  if (drewFg) {
    state.fgDirty = true;
  }
}

function renderStaticOrbsFrame() {
  state.scrollY = window.scrollY || window.pageYOffset || 0;
  state.smoothY = state.scrollY;
  state.activeAct = determineActiveAct(state.smoothY);
  updateOrbChoreography(0.016, state.elapsed);
  renderOrbs(state.elapsed);
}

/* ==========================================================================
   MODULE 2: Preloader Fast Opening (Act 00)
   ========================================================================== */

let preloaderRaf = 0;
let preloaderLeaveTimer = 0;

function dispatchReady(skipped) {
  if (state.ready) return;
  state.ready = true;
  window.dispatchEvent(new CustomEvent('anvel:ready', { detail: { skipped: Boolean(skipped) } }));
  revealVisibleElements();
}

function skipPreloader() {
  if (preloaderRaf) {
    cancelAnimationFrame(preloaderRaf);
    preloaderRaf = 0;
  }
  if (preloaderLeaveTimer) {
    clearTimeout(preloaderLeaveTimer);
    preloaderLeaveTimer = 0;
  }
  if (dom.preloaderPercent) {
    dom.preloaderPercent.textContent = '100%';
  }
  if (dom.preloader) {
    dom.preloader.classList.add('is-leaving', 'is-done');
    dom.preloader.setAttribute('aria-hidden', 'true');
  }
  dispatchReady(true);
}

function initPreloader() {
  if (!dom.preloader) {
    dispatchReady(true);
    return;
  }

  if (dom.preloaderSkip) {
    dom.preloaderSkip.addEventListener('click', skipPreloader);
  }

  if (state.reducedMotion) {
    skipPreloader();
    return;
  }

  const duration = 850;
  const startTime = performance.now();

  const tickPreloader = (now) => {
    if (state.ready) return;
    const t = clamp((now - startTime) / duration, 0, 1);
    const val = easeOutExpo(t) * 100;
    const intVal = Math.min(100, Math.round(val));

    if (dom.preloaderPercent) {
      dom.preloaderPercent.textContent = `${String(intVal).padStart(3, '0')}%`;
    }
    if (dom.preloaderEmblem) {
      const deg = (val * 1.44).toFixed(1);
      const sc = (0.9 + (val / 100) * 0.1).toFixed(3);
      dom.preloaderEmblem.style.transform = `rotate(${deg}deg) scale(${sc})`;
    }

    if (t < 1) {
      preloaderRaf = requestAnimationFrame(tickPreloader);
    } else {
      preloaderRaf = 0;
      if (dom.preloader) {
        dom.preloader.classList.add('is-leaving');
      }
      preloaderLeaveTimer = window.setTimeout(() => {
        preloaderLeaveTimer = 0;
        if (dom.preloader) {
          dom.preloader.classList.add('is-done');
          dom.preloader.setAttribute('aria-hidden', 'true');
        }
        dispatchReady(false);
      }, 420);
    }
  };

  preloaderRaf = requestAnimationFrame(tickPreloader);
}

/* ==========================================================================
   MODULE 3: Blur Reveal, Hero 3D Tilt & Multi-Act Scroll Parallax
   ========================================================================== */

let revealObserver = null;

function triggerRevealEl(el) {
  if (!el || el.classList.contains('is-revealed')) return;
  const delay = state.reducedMotion ? 0 : clamp(Number(el.dataset.revealDelay || 0), 0, 600);
  if (delay <= 0) {
    el.classList.add('is-revealed');
  } else {
    window.setTimeout(() => {
      el.classList.add('is-revealed');
    }, delay);
  }
}

function revealVisibleElements() {
  const vh = state.vh;
  for (const el of dom.blurReveals) {
    if (el.classList.contains('is-revealed')) continue;
    const rect = el.getBoundingClientRect();
    if (rect.top < vh * 1.04) {
      triggerRevealEl(el);
    }
  }
}

function initBlurReveals() {
  if (dom.blurReveals.length === 0) return;

  if (state.reducedMotion || !('IntersectionObserver' in window)) {
    for (const el of dom.blurReveals) {
      el.classList.add('is-revealed');
    }
    return;
  }

  revealObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting || entry.boundingClientRect.top < state.vh * 0.96) {
          triggerRevealEl(entry.target);
          revealObserver.unobserve(entry.target);
        }
      }
    },
    {
      threshold: [0, 0.08, 0.2],
      rootMargin: '0px 0px -4% 0px',
    }
  );

  for (const el of dom.blurReveals) {
    revealObserver.observe(el);
  }

  // Immediate first-screen safeguard so Hero is never stuck blurred
  revealVisibleElements();
  window.setTimeout(revealVisibleElements, 180);
}

function initHero3DTilt() {
  const hero = dom.acts['01'];
  const stage = dom.heroStage3d;
  if (!hero || !stage) return;

  hero.addEventListener(
    'pointermove',
    (e) => {
      if (state.reducedMotion || !state.desktopHover) return;
      const rect = stage.getBoundingClientRect();
      const cx = rect.left + rect.width * 0.5;
      const cy = rect.top + rect.height * 0.5;
      const nx = clamp((e.clientX - cx) / Math.max(rect.width * 0.65, 240), -1, 1);
      const ny = clamp((e.clientY - cy) / Math.max(rect.height * 0.65, 200), -1, 1);
      state.heroTargetTiltX = -ny * 6.5;
      state.heroTargetTiltY = nx * 8.2;
      state.heroTargetGlareX = 50 + nx * 38;
      state.heroTargetGlareY = 50 + ny * 38;
    },
    { passive: true }
  );

  hero.addEventListener(
    'pointerleave',
    () => {
      state.heroTargetTiltX = 0;
      state.heroTargetTiltY = 0;
      state.heroTargetGlareX = 50;
      state.heroTargetGlareY = 50;
    },
    { passive: true }
  );
}

function updateHero3DStage(dt) {
  const stage = dom.heroStage3d;
  if (!stage) return;
  if (state.reducedMotion) {
    stage.style.setProperty('--tilt-x', '0deg');
    stage.style.setProperty('--tilt-y', '0deg');
    stage.style.setProperty('--glare-x', '50%');
    stage.style.setProperty('--glare-y', '50%');
    return;
  }
  const f = 1 - Math.exp(-8.5 * dt);
  state.heroTiltX = lerp(state.heroTiltX, state.heroTargetTiltX, f);
  state.heroTiltY = lerp(state.heroTiltY, state.heroTargetTiltY, f);
  state.heroGlareX = lerp(state.heroGlareX, state.heroTargetGlareX, f);
  state.heroGlareY = lerp(state.heroGlareY, state.heroTargetGlareY, f);

  stage.style.setProperty('--tilt-x', `${state.heroTiltX.toFixed(2)}deg`);
  stage.style.setProperty('--tilt-y', `${state.heroTiltY.toFixed(2)}deg`);
  stage.style.setProperty('--glare-x', `${state.heroGlareX.toFixed(1)}%`);
  stage.style.setProperty('--glare-y', `${state.heroGlareY.toFixed(1)}%`);
}

function updateAct03ManifestoClarity() {
  if (dom.manifestoLines.length === 0) return;
  const vh = state.vh;
  const focusY = vh * 0.48;
  const span = Math.max(vh * 0.46, 220);

  for (const line of dom.manifestoLines) {
    if (state.reducedMotion) {
      line.style.setProperty('--line-clarity', '1');
      continue;
    }
    const r = line.getBoundingClientRect();
    const center = r.top + r.height * 0.5;
    const dist = Math.abs(center - focusY) / span;
    const clarity = clamp(1 - Math.max(0, dist - 0.14) * 1.15, 0.22, 1);
    line.style.setProperty('--line-clarity', clarity.toFixed(3));
  }
}

function updateAct04Singularity() {
  const act04 = dom.acts['04'];
  const m4 = metrics.acts['04'];
  if (!act04 || !m4) return;

  const travel = Math.max(1, m4.height - state.vh);
  const p = clamp((state.smoothY - m4.top) / travel, 0, 1);
  const prevP = state.singularityP;
  state.singularityP = p;

  const pStr = p.toFixed(4);
  act04.style.setProperty('--singularity-p', pStr);
  if (dom.singularityCore) {
    dom.singularityCore.style.setProperty('--singularity-p', pStr);
  }

  const isPulsing = p >= 0.56;
  const isResolved = p >= 0.56;

  // Trigger canvas chromatic shockwave cleanly upon crossing 0.58
  if (isPulsing && !state.singularityPulsed && prevP < 0.58) {
    state.singularityPulsed = true;
    if (!state.reducedMotion) {
      state.singularityShockwaves.push({ age: 0, duration: 1.05 });
    }
  } else if (p < 0.50) {
    state.singularityPulsed = false;
  }

  act04.classList.toggle('is-pulsing', isPulsing);
  act04.classList.toggle('is-resolved', isResolved);
  if (dom.singularityCore) {
    dom.singularityCore.classList.toggle('is-pulsing', isPulsing);
    dom.singularityCore.classList.toggle('is-resolved', isResolved);
  }
  if (dom.singularityPulse) {
    dom.singularityPulse.classList.toggle('is-pulsing', isPulsing);
  }
  if (dom.singularityCaption) {
    dom.singularityCaption.classList.toggle('is-resolved', isResolved);
  }
}

function updateAct06RibbonParallax() {
  const m6 = metrics.acts['06'];
  if (!m6) return;

  const vh = state.vh;
  const prog = clamp(
    (state.smoothY + vh * 0.5 - m6.center) / ((m6.height + vh) * 0.5),
    -1.2,
    1.2
  );
  const scale = state.reducedMotion ? 0 : state.vw <= 900 ? 0.32 : 1;
  const speeds = [-112, 95, -128];

  for (let i = 0; i < 3; i++) {
    const col = dom.ribbonCols[i];
    if (!col) continue;
    const offset = prog * speeds[i] * scale;
    col.style.setProperty('--ribbon-y', `${offset.toFixed(1)}px`);
  }
}

/* ==========================================================================
   MODULE 3B: Act 02 Dual-Core Mode Toggle
   ========================================================================== */

function setCoreMode(mode) {
  const normalized = mode === 'canvas' ? 'canvas' : 'vault';
  state.coreMode = normalized;

  if (dom.acts['02']) {
    dom.acts['02'].setAttribute('data-active-core', normalized);
  }

  for (const btn of dom.coreModeBtns) {
    const match = btn.dataset.coreMode === normalized;
    btn.classList.toggle('is-active', match);
    if (btn.getAttribute('role') === 'tab') {
      btn.setAttribute('aria-selected', String(match));
    } else {
      btn.setAttribute('aria-pressed', String(match));
    }
  }

  // Optional paired description panels / pillars if present
  if (dom.acts['02']) {
    for (const p of $$('[data-pillar], [data-core-panel], [data-core-desc]', dom.acts['02'])) {
      const target = p.dataset.pillar || p.dataset.corePanel || p.dataset.coreDesc;
      p.classList.toggle('is-active', target === normalized);
    }
  }

  if (state.reducedMotion) {
    state.coreMorph = normalized === 'canvas' ? 1 : 0;
    renderStaticOrbsFrame();
  }
}

function initAct02CoreToggle() {
  if (dom.coreModeBtns.length === 0) return;
  for (const btn of dom.coreModeBtns) {
    btn.addEventListener('click', () => {
      setCoreMode(btn.dataset.coreMode);
    });
  }
  const initial = dom.acts['02']?.getAttribute('data-active-core') || 'vault';
  setCoreMode(initial);
}

/* ==========================================================================
   MODULE 4: Act 05 4-Step Sticky Workflow Stage + SVG Progress Ring + Live Controls
   ========================================================================== */

function applyActiveStep(step) {
  const n = clamp(Math.round(Number(step) || 1), 1, 4);
  const changed = state.activeStep !== n;
  state.activeStep = n;

  if (dom.acts['05']) {
    dom.acts['05'].setAttribute('data-active-step', String(n));
  }
  if (dom.stepRingCounter) {
    dom.stepRingCounter.textContent = `${n}/4`;
  }
  for (const btn of dom.stepNavBtns) {
    const match = Number(btn.dataset.stepNav) === n;
    btn.classList.toggle('is-active', match);
    btn.setAttribute('aria-pressed', String(match));
  }
  for (const dot of dom.stepJumpBtns) {
    const match = Number(dot.dataset.jumpStep) === n;
    dot.classList.toggle('is-active', match);
    if (match) {
      dot.setAttribute('aria-current', 'step');
    } else {
      dot.removeAttribute('aria-current');
    }
  }
  for (const el of dom.act05StepScoped) {
    const match = Number(el.dataset.step) === n;
    el.classList.toggle('is-active', match);
  }
  for (const copy of dom.act05StepCopies) {
    const match = Number(copy.dataset.stepCopy) === n;
    copy.classList.toggle('is-active', match);
  }
  return changed;
}

function jumpToStep(step) {
  const n = clamp(Math.round(Number(step) || 1), 1, 4);
  applyActiveStep(n);

  const act05 = dom.acts['05'];
  const m5 = metrics.acts['05'];
  if (!act05 || !m5) return;

  if (state.vw > 900 && m5.height > state.vh * 1.4) {
    const travel = Math.max(1, m5.height - state.vh);
    const ratios = [0.06, 0.33, 0.60, 0.88];
    const targetTop = m5.top + travel * ratios[n - 1];
    window.scrollTo({
      top: Math.round(targetTop),
      behavior: state.reducedMotion ? 'auto' : 'smooth',
    });
  } else {
    const targetPanel = dom.workflowPanels.find((p) => Number(p.dataset.step) === n);
    if (targetPanel) {
      targetPanel.scrollIntoView({
        behavior: state.reducedMotion ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }
}

function updateAct05Scroll() {
  const m5 = metrics.acts['05'];
  if (!m5) return;

  const isDesktopSticky = state.vw > 900 && m5.height > state.vh * 1.4;
  if (!isDesktopSticky) {
    if (dom.stepHud) {
      dom.stepHud.classList.remove('is-visible');
    }
    return;
  }

  const travel = Math.max(1, m5.height - state.vh);
  const rawP = (state.smoothY - m5.top) / travel;
  const inAct05 =
    state.smoothY >= m5.top - state.vh * 0.22 &&
    state.smoothY <= m5.top + travel + state.vh * 0.22;

  if (dom.stepHud) {
    dom.stepHud.classList.toggle('is-visible', inAct05);
  }

  const p = clamp(rawP, 0, 1);
  const step = p < 0.25 ? 1 : p < 0.5 ? 2 : p < 0.75 ? 3 : 4;
  if (step !== state.activeStep) {
    applyActiveStep(step);
  }

  if (dom.stepRingArc) {
    const ringFill = clamp(0.25 + p * 0.75, 0.25, 1);
    const dashOffset = RING_CIRCUMFERENCE * (1 - ringFill);
    dom.stepRingArc.style.strokeDashoffset = dashOffset.toFixed(2);
  }
}

function setStep3Mode(mode) {
  const normalized = mode === 'lock' ? 'lock' : 'mix';
  state.step3Mode = normalized;

  if (dom.step3Subtoggle) {
    dom.step3Subtoggle.setAttribute('data-step3-active', normalized);
    for (const btn of $$('[data-step3-mode]', dom.step3Subtoggle)) {
      const match = btn.dataset.step3Mode === normalized;
      btn.classList.toggle('is-active', match);
      btn.setAttribute('aria-pressed', String(match));
    }
  }

  const panel3 = dom.workflowPanels.find((p) => Number(p.dataset.step) === 3);
  if (panel3) {
    panel3.setAttribute('data-step3-active', normalized);
    panel3.setAttribute('data-active-submode', normalized);
    panel3.classList.toggle('is-mix-mode', normalized === 'mix');
    panel3.classList.toggle('is-lock-mode', normalized === 'lock');

    for (const view of $$(
      '[data-step3-view], [data-step3-panel], [data-step3-stage], .step3-view[data-mode]',
      panel3
    )) {
      const key =
        view.dataset.step3View ||
        view.dataset.step3Panel ||
        view.dataset.step3Stage ||
        view.dataset.mode;
      const match = key === normalized;
      view.classList.toggle('is-active', match);
      view.setAttribute('aria-hidden', String(!match));
    }
  }
}

function setCompareSplit(pct) {
  const val = clamp(Number(pct), 5, 95);
  state.compareSplit = val;
  if (dom.compareBox) {
    dom.compareBox.style.setProperty('--split', `${val.toFixed(1)}%`);
    if (dom.compareBox.getAttribute('role') === 'slider') {
      dom.compareBox.setAttribute('aria-valuenow', String(Math.round(val)));
    }
  }
  if (dom.compareHandle) {
    dom.compareHandle.setAttribute('aria-valuenow', String(Math.round(val)));
  }
}

function setElementLabelSafely(el, text) {
  if (!el) return;
  const labelTarget =
    $(
      '.ring-btn-text, .upscale-btn-text, .pill-label, .pill-text, [data-pill-label], [data-upscale-label]',
      el
    ) || null;
  if (labelTarget) {
    labelTarget.textContent = text;
    return;
  }
  // Preserve leading decorative dot spans when button wraps text inside a sibling <span>
  const spans = Array.from(el.children).filter((c) => c.tagName === 'SPAN');
  const textSpan = spans.findLast
    ? spans.findLast((s) => s.textContent.trim().length > 0 && s.getAttribute('aria-hidden') !== 'true')
    : spans.reverse().find((s) => s.textContent.trim().length > 0 && s.getAttribute('aria-hidden') !== 'true');
  if (textSpan) {
    textSpan.textContent = text;
    return;
  }
  // If element contains a decorative dot span + direct text node, preserve decorative span
  const textNodes = Array.from(el.childNodes).filter(
    (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0
  );
  if (el.children.length > 0 && textNodes.length > 0) {
    textNodes[textNodes.length - 1].textContent = ` ${text}`;
    return;
  }
  el.textContent = text;
}

function initAct05Controls() {
  for (const btn of dom.stepNavBtns) {
    btn.addEventListener('click', () => jumpToStep(btn.dataset.stepNav));
  }
  for (const dot of dom.stepJumpBtns) {
    dot.addEventListener('click', () => jumpToStep(dot.dataset.jumpStep));
  }

  // Step 3 Mix / Lock sub-toggle
  if (dom.step3Subtoggle) {
    for (const btn of $$('[data-step3-mode]', dom.step3Subtoggle)) {
      btn.addEventListener('click', () => setStep3Mode(btn.dataset.step3Mode));
    }
    setStep3Mode('mix');
  }

  // Step 4 Interactive Compare Slider
  if (dom.compareBox) {
    const initVal = Number(
      dom.compareHandle?.getAttribute('aria-valuenow') ||
        dom.compareBox.getAttribute('aria-valuenow') ||
        58
    );
    setCompareSplit(Number.isFinite(initVal) ? initVal : 58);

    const updateFromClientX = (clientX) => {
      const rect = dom.compareBox.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setCompareSplit(pct);
    };

    dom.compareBox.addEventListener('pointerdown', (e) => {
      // Ignore clicks on inner overlay buttons if placed inside compareBox
      if (e.target.closest('button:not(#compare-handle)')) return;
      state.compareUserControlled = true;
      state.compareDragging = true;
      dom.compareBox.classList.add('is-dragging');
      if (dom.compareBox.setPointerCapture) {
        try {
          dom.compareBox.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events
        }
      }
      updateFromClientX(e.clientX);
    });

    dom.compareBox.addEventListener('pointermove', (e) => {
      if (!state.compareDragging) return;
      updateFromClientX(e.clientX);
    });

    const endDrag = (e) => {
      if (!state.compareDragging) return;
      state.compareDragging = false;
      dom.compareBox.classList.remove('is-dragging');
      if (e && dom.compareBox.releasePointerCapture) {
        try {
          dom.compareBox.releasePointerCapture(e.pointerId);
        } catch {
          // Ignore
        }
      }
    };

    dom.compareBox.addEventListener('pointerup', endDrag);
    dom.compareBox.addEventListener('pointercancel', endDrag);

    const keyTarget = dom.compareHandle || dom.compareBox;
    keyTarget.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 10 : 3;
      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        state.compareUserControlled = true;
        setCompareSplit(state.compareSplit - step);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        state.compareUserControlled = true;
        setCompareSplit(state.compareSplit + step);
      } else if (e.key === 'Home') {
        e.preventDefault();
        state.compareUserControlled = true;
        setCompareSplit(5);
      } else if (e.key === 'End') {
        e.preventDefault();
        state.compareUserControlled = true;
        setCompareSplit(95);
      }
    });
  }

  // Red Ring Annotation Toggle
  if (dom.btnCompareRing) {
    dom.btnCompareRing.addEventListener('click', () => {
      state.compareRingVisible = !state.compareRingVisible;
      const hidden = !state.compareRingVisible;
      if (dom.compareBox) {
        dom.compareBox.classList.toggle('is-ring-hidden', hidden);
      }
      if (dom.compareRedRing) {
        dom.compareRedRing.classList.toggle('is-ring-hidden', hidden);
      }
      dom.btnCompareRing.setAttribute('aria-pressed', String(state.compareRingVisible));
      dom.btnCompareRing.classList.toggle('is-active', state.compareRingVisible);
      setElementLabelSafely(
        dom.btnCompareRing,
        state.compareRingVisible ? '珊瑚红圈指引：显示' : '珊瑚红圈指引：隐藏'
      );
    });
  }

  // 2K / 4K Upscale Pill Cycle
  if (dom.compareUpscalePill) {
    dom.compareUpscalePill.addEventListener('click', () => {
      state.upscaleMode = state.upscaleMode === '2k' ? '4k' : '2k';
      const is4k = state.upscaleMode === '4k';
      const label = is4k ? '4K (4096px) · 4 级自愈超分' : '2K (2048px) · 离线 GPU 超分';
      setElementLabelSafely(dom.compareUpscalePill, label);
      dom.compareUpscalePill.setAttribute('data-upscale-mode', state.upscaleMode);
      dom.compareUpscalePill.classList.toggle('is-4k', is4k);
      if (dom.compareBox) {
        dom.compareBox.setAttribute('data-upscale-mode', state.upscaleMode);
        dom.compareBox.classList.toggle('is-4k', is4k);
      }
    });
  }

  applyActiveStep(1);
}

function updateCompareIdleCruise(time) {
  if (
    !dom.compareBox ||
    state.compareUserControlled ||
    state.compareDragging ||
    state.reducedMotion
  ) {
    return;
  }
  // Gently cruise between 44% and 68% when Step 4 is active (or on mobile when in Act 05)
  if (state.activeAct === '05' && (state.activeStep === 4 || state.vw <= 900)) {
    const split = 56 + Math.sin(time * 1.15) * 12;
    setCompareSplit(split);
  }
}

/* ==========================================================================
   MODULE 5: Act 07 Giant Feature List + 2D Damped Spring Floating Preview
   ========================================================================== */

const featureSpring = {
  visible: false,
  x: 0,
  y: 0,
  vx: 0,
  vy: 0,
  tx: 0,
  ty: 0,
  rot: 0,
  scale: 0.94,
  activeRow: null,
};

function computeClampedPreviewPos(clientX, clientY) {
  const el = dom.featureFloatPreview;
  const pw = (el && el.offsetWidth) || 340;
  const ph = (el && el.offsetHeight) || 236;
  const pad = 16;
  const headerGuard = 82;

  let tx = clientX + 28;
  if (tx + pw > state.vw - pad) {
    tx = clientX - pw - 28;
  }
  tx = clamp(tx, pad, Math.max(pad, state.vw - pw - pad));

  let ty = clientY - ph * 0.48;
  ty = clamp(ty, headerGuard, Math.max(headerGuard, state.vh - ph - pad));

  return { tx, ty };
}

function applyFeatureRowPreview(row) {
  if (!row) return;
  const imgSrc = row.dataset.previewImg || row.dataset.lightboxSrc || '';
  const badge = row.dataset.previewBadge || '';
  const title =
    row.dataset.previewTitle ||
    $('.feature-giant-name, .feature-title', row)?.textContent?.trim() ||
    '';
  const caption = row.dataset.previewCaption || '';

  if (dom.featureGhostBg && title) {
    dom.featureGhostBg.textContent = title;
    dom.featureGhostBg.setAttribute('data-text', title);
  }
  if (dom.featurePreviewImg && imgSrc && dom.featurePreviewImg.getAttribute('src') !== imgSrc) {
    dom.featurePreviewImg.src = imgSrc;
    if (title) dom.featurePreviewImg.alt = title;
  }
  if (dom.featurePreviewBadge) {
    dom.featurePreviewBadge.textContent = badge;
  }
  if (dom.featurePreviewCaption) {
    dom.featurePreviewCaption.textContent = caption;
  }
}

function initAct07Features() {
  if (dom.featureRows.length === 0) return;

  // Ensure floating preview uses clean top-left coordinate origin for GPU translate3d
  if (dom.featureFloatPreview) {
    dom.featureFloatPreview.style.left = '0px';
    dom.featureFloatPreview.style.top = '0px';
  }

  for (const row of dom.featureRows) {
    const trigger = $('.feature-trigger', row);

    row.addEventListener('mouseenter', (e) => {
      if (!state.desktopHover) return;
      for (const r of dom.featureRows) {
        r.classList.toggle('is-active', r === row);
      }
      applyFeatureRowPreview(row);
      const { tx, ty } = computeClampedPreviewPos(e.clientX, e.clientY);
      featureSpring.tx = tx;
      featureSpring.ty = ty;

      // Avoid flying in from (0,0) on first hover
      if (!featureSpring.visible) {
        featureSpring.x = tx;
        featureSpring.y = ty + 14;
        featureSpring.vx = 0;
        featureSpring.vy = 0;
      }
      featureSpring.visible = true;
      featureSpring.activeRow = row;
      if (dom.featureFloatPreview) {
        dom.featureFloatPreview.classList.add('is-visible');
      }
    });

    row.addEventListener(
      'mousemove',
      (e) => {
        if (!state.desktopHover) return;
        const { tx, ty } = computeClampedPreviewPos(e.clientX, e.clientY);
        featureSpring.tx = tx;
        featureSpring.ty = ty;
      },
      { passive: true }
    );

    row.addEventListener('click', (e) => {
      // Allow nested lightbox triggers inside mobile inline drawer to handle themselves
      if (e.target.closest('.feature-inline-drawer [data-lightbox-src]')) {
        return;
      }

      if (state.desktopHover) {
        // Desktop click opens fullscreen Lightbox directly
        const src = row.dataset.previewImg || row.dataset.lightboxSrc;
        const title = row.dataset.previewTitle || '';
        const cap = row.dataset.previewCaption || '';
        if (src) {
          openLightbox(src, title && cap ? `${title} · ${cap}` : title || cap);
        }
        return;
      }

      // Mobile / touch / narrow view: toggle accordion drawer
      const willExpand = !row.classList.contains('is-expanded');
      for (const r of dom.featureRows) {
        const exp = r === row ? willExpand : false;
        r.classList.toggle('is-expanded', exp);
        r.classList.toggle('is-active', exp);
        const trig = $('.feature-trigger', r);
        if (trig) trig.setAttribute('aria-expanded', String(exp));
      }
      if (willExpand) {
        applyFeatureRowPreview(row);
      }
    });

    // Keyboard accessibility for trigger button
    if (trigger) {
      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          if (!state.desktopHover) {
            e.preventDefault();
            row.click();
          }
        }
      });
    }
  }

  if (dom.featureList) {
    dom.featureList.addEventListener('mouseleave', () => {
      if (!state.desktopHover) return;
      featureSpring.visible = false;
      featureSpring.activeRow = null;
      for (const r of dom.featureRows) {
        r.classList.remove('is-active');
      }
      if (dom.featureFloatPreview) {
        dom.featureFloatPreview.classList.remove('is-visible');
      }
    });
  }
}

function updateAct07SpringPreview(dt) {
  const el = dom.featureFloatPreview;
  if (!el || !state.desktopHover) return;
  if (!featureSpring.visible && featureSpring.scale < 0.945) return;

  const dt60 = Math.min(dt * 60, 2.5);
  const stiffness = 0.14;
  const damping = 0.72;

  if (state.reducedMotion) {
    featureSpring.x = featureSpring.tx;
    featureSpring.y = featureSpring.ty;
    featureSpring.vx = 0;
    featureSpring.vy = 0;
    featureSpring.rot = 0;
    featureSpring.scale = featureSpring.visible ? 1 : 0.94;
  } else {
    featureSpring.vx =
      (featureSpring.vx + (featureSpring.tx - featureSpring.x) * stiffness * dt60) *
      Math.pow(damping, dt60);
    featureSpring.vy =
      (featureSpring.vy + (featureSpring.ty - featureSpring.y) * stiffness * dt60) *
      Math.pow(damping, dt60);
    featureSpring.x += featureSpring.vx * dt60;
    featureSpring.y += featureSpring.vy * dt60;

    const targetRot = clamp(featureSpring.vx * 0.18, -4, 4);
    featureSpring.rot = lerp(featureSpring.rot, targetRot, 1 - Math.exp(-12 * dt));
    featureSpring.scale = lerp(
      featureSpring.scale,
      featureSpring.visible ? 1 : 0.94,
      1 - Math.exp(-14 * dt)
    );
  }

  el.style.transform = `translate3d(${featureSpring.x.toFixed(1)}px, ${featureSpring.y.toFixed(1)}px, 0) rotate(${featureSpring.rot.toFixed(2)}deg) scale(${featureSpring.scale.toFixed(3)})`;
}

/* ==========================================================================
   MODULE 6: Act 08 Dark Glass 3-Tab Panel & 3 Real Interactive Micro-Demos
   ========================================================================== */

const demoTimers = {
  cli: [],
  hotsync: [],
  bootstrapRaf: 0,
};

function clearTimerList(list) {
  while (list.length > 0) {
    clearTimeout(list.pop());
  }
}

function setSpecTab(tabName) {
  const valid = ['cli', 'skills', 'trust'];
  const normalized = valid.includes(tabName) ? tabName : 'cli';
  state.specTab = normalized;

  for (const tab of dom.specTabs) {
    const match = tab.dataset.specTab === normalized;
    tab.classList.toggle('is-active', match);
    tab.setAttribute('aria-selected', String(match));
    tab.setAttribute('tabindex', match ? '0' : '-1');
  }

  for (const panel of dom.specPanels) {
    const match = panel.dataset.specPanel === normalized;
    panel.classList.toggle('is-active', match);
    panel.hidden = !match;
  }

  // Re-measure heights after tab switch since panel heights can differ
  window.requestAnimationFrame(measureLayout);
}

function initAct08SpecPanel() {
  // 1. ARIA Tablist
  for (const tab of dom.specTabs) {
    tab.addEventListener('click', () => setSpecTab(tab.dataset.specTab));
  }

  if (dom.specTabsWrap && dom.specTabs.length > 0) {
    dom.specTabsWrap.addEventListener('keydown', (e) => {
      const idx = dom.specTabs.findIndex((t) => t.dataset.specTab === state.specTab);
      if (idx < 0) return;
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % dom.specTabs.length;
      else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + dom.specTabs.length) % dom.specTabs.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = dom.specTabs.length - 1;
      if (nextIdx >= 0) {
        e.preventDefault();
        const nextTab = dom.specTabs[nextIdx];
        setSpecTab(nextTab.dataset.specTab);
        nextTab.focus();
      }
    });
  }

  const initialTab =
    dom.specTabs.find((t) => t.classList.contains('is-active') || t.getAttribute('aria-selected') === 'true')
      ?.dataset.specTab || 'cli';
  setSpecTab(initialTab);

  // 2. Interactive Demo A: One-Click CLI Connect 3-Step Pipeline
  if (dom.btnCliConnect && dom.cliDemoSteps) {
    const stepItems = $$(
      '[data-demo-step], [data-cli-step], li, .cli-step, .cli-demo-step',
      dom.cliDemoSteps
    );
    const items = stepItems.length > 0 ? stepItems : Array.from(dom.cliDemoSteps.children);

    dom.btnCliConnect.addEventListener('click', () => {
      clearTimerList(demoTimers.cli);
      const btn = dom.btnCliConnect;
      if (!btn.dataset.origLabel) {
        btn.dataset.origLabel = btn.textContent.trim();
      }

      btn.classList.remove('is-done');
      btn.classList.add('is-running');
      dom.cliDemoSteps.classList.remove('is-done');
      dom.cliDemoSteps.classList.add('is-running');
      setElementLabelSafely(btn, '正在执行一键接入演练…');

      for (const item of items) {
        item.classList.remove('is-active', 'is-running', 'is-done');
      }

      const schedule = state.reducedMotion ? [0, 80, 160, 240] : [40, 720, 1520, 2240];

      // Stage 1: PATH repair & local probe
      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[0]) items[0].classList.add('is-active', 'is-running');
        }, schedule[0])
      );

      // Stage 2: Doubao zero-Node embedded QR auth / browser OAuth
      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[0]) {
            items[0].classList.remove('is-running');
            items[0].classList.add('is-done');
          }
          if (items[1]) items[1].classList.add('is-active', 'is-running');
        }, schedule[1])
      );

      // Stage 3: 3-role auto routing ready
      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[1]) {
            items[1].classList.remove('is-running');
            items[1].classList.add('is-done');
          }
          if (items[2]) items[2].classList.add('is-active', 'is-running');
        }, schedule[2])
      );

      // Complete
      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[2]) {
            items[2].classList.remove('is-running');
            items[2].classList.add('is-done');
          }
          btn.classList.remove('is-running');
          btn.classList.add('is-done');
          dom.cliDemoSteps.classList.remove('is-running');
          dom.cliDemoSteps.classList.add('is-done');
          setElementLabelSafely(btn, '✓ 已完成一键接入 · 点击重播');
        }, schedule[3])
      );
    });
  }

  // 3. Interactive Demo B: Cloud Hot-Sync + AUDITED_LOCAL_SCRIPT_IDS Whitelist Verification
  if (dom.btnSkillHotSync && dom.skillHotSyncStatus) {
    dom.btnSkillHotSync.addEventListener('click', () => {
      clearTimerList(demoTimers.hotsync);
      const btn = dom.btnSkillHotSync;
      const status = dom.skillHotSyncStatus;

      btn.classList.remove('is-done');
      btn.classList.add('is-running');
      status.classList.remove('is-done');
      status.classList.add('is-running');
      status.textContent = '正在拉取云端声明式 Skill 清单（免升级客户端）…';

      const t1 = state.reducedMotion ? 80 : 540;
      const t2 = state.reducedMotion ? 160 : 1220;

      demoTimers.hotsync.push(
        window.setTimeout(() => {
          status.textContent = '正在校验 AUDITED_LOCAL_SCRIPT_IDS 白名单与哈希指纹…';
        }, t1)
      );

      demoTimers.hotsync.push(
        window.setTimeout(() => {
          btn.classList.remove('is-running');
          btn.classList.add('is-done');
          status.classList.remove('is-running');
          status.classList.add('is-done');
          status.textContent = '✓ 白名单校验通过 · 已热同步最新云端 Skill 清单（零客户端更新）';
        }, t2)
      );
    });
  }

  // 4. Interactive Demo C: On-Demand Heavy Dependency Auto-Bootstrap + SHA-256 + GPU Cache
  if (dom.btnSkillBootstrap && dom.skillBootstrapBar && dom.skillBootstrapStage) {
    dom.btnSkillBootstrap.addEventListener('click', () => {
      if (demoTimers.bootstrapRaf) {
        cancelAnimationFrame(demoTimers.bootstrapRaf);
        demoTimers.bootstrapRaf = 0;
      }

      const btn = dom.btnSkillBootstrap;
      const bar = dom.skillBootstrapBar;
      const stage = dom.skillBootstrapStage;

      btn.classList.remove('is-done');
      btn.classList.add('is-running');
      bar.classList.remove('is-done');
      bar.classList.add('is-running');
      stage.classList.remove('is-done');
      stage.classList.add('is-running');

      const duration = state.reducedMotion ? 180 : 2150;
      const start = performance.now();

      const stepProgress = (now) => {
        const t = clamp((now - start) / duration, 0, 1);
        const pct = Math.round(easeInOutCubic(t) * 100);
        bar.style.width = `${pct}%`;
        bar.style.setProperty('--progress', `${pct}%`);
        if (bar.getAttribute('role') === 'progressbar') {
          bar.setAttribute('aria-valuenow', String(pct));
        }

        if (pct < 44) {
          stage.textContent = `按需拉取本地 4K 超分离线运行时 (~46MB)… ${pct}%`;
        } else if (pct < 82) {
          stage.textContent = `执行 SHA-256 完整性校验与模型权重解包… ${pct}%`;
        } else if (pct < 100) {
          stage.textContent = `初始化 Metal / Vulkan GPU 加速缓存… ${pct}%`;
        } else {
          stage.textContent = '✓ GPU 离线缓存就绪（4 级自愈已武装 · 后续永久离线）';
        }

        if (t < 1) {
          demoTimers.bootstrapRaf = requestAnimationFrame(stepProgress);
        } else {
          demoTimers.bootstrapRaf = 0;
          btn.classList.remove('is-running');
          btn.classList.add('is-done');
          bar.classList.remove('is-running');
          bar.classList.add('is-done');
          stage.classList.remove('is-running');
          stage.classList.add('is-done');
        }
      };

      demoTimers.bootstrapRaf = requestAnimationFrame(stepProgress);
    });
  }
}

/* ==========================================================================
   MODULE 7: Header Menu, Back-to-Top, Story Modal & Fullscreen Lightbox Modal
   ========================================================================== */

let lastFocusedBeforeModal = null;
const modalCloseTimers = new WeakMap();

function setMenuOpen(open) {
  state.menuOpen = Boolean(open);
  if (dom.menuToggle) {
    dom.menuToggle.classList.toggle('is-open', state.menuOpen);
    dom.menuToggle.setAttribute('aria-expanded', String(state.menuOpen));
  }
  if (dom.menuDropdown) {
    dom.menuDropdown.classList.toggle('is-open', state.menuOpen);
    if (state.menuOpen) {
      dom.menuDropdown.hidden = false;
    } else if (dom.menuDropdown.hasAttribute('data-use-hidden')) {
      dom.menuDropdown.hidden = true;
    }
  }
}

function openModalElement(modal, closeBtn) {
  if (!modal) return;
  const pending = modalCloseTimers.get(modal);
  if (pending) {
    clearTimeout(pending);
    modalCloseTimers.delete(modal);
  }
  lastFocusedBeforeModal = document.activeElement;
  modal.hidden = false;
  modal.setAttribute('aria-hidden', 'false');
  // Trigger reflow so CSS transitions animate cleanly from hidden
  void modal.offsetWidth;
  modal.classList.add('is-open');
  document.documentElement.classList.add('is-modal-open');

  if (closeBtn && typeof closeBtn.focus === 'function') {
    window.requestAnimationFrame(() => closeBtn.focus());
  }
}

function closeModalElement(modal) {
  if (!modal) return;
  modal.classList.remove('is-open');
  modal.setAttribute('aria-hidden', 'true');

  const finalize = () => {
    if (!modal.classList.contains('is-open')) {
      modal.hidden = true;
    }
    if (!state.storyOpen && !state.lightboxOpen) {
      document.documentElement.classList.remove('is-modal-open');
      if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
        try {
          lastFocusedBeforeModal.focus();
        } catch {
          // Ignore detached elements
        }
        lastFocusedBeforeModal = null;
      }
    }
  };

  if (state.reducedMotion) {
    finalize();
  } else {
    const tid = window.setTimeout(finalize, 260);
    modalCloseTimers.set(modal, tid);
  }
}

function openStory() {
  setMenuOpen(false);
  if (state.lightboxOpen) closeLightbox();
  state.storyOpen = true;
  openModalElement(dom.storyModal, dom.btnStoryClose);
}

function closeStory() {
  if (!state.storyOpen && (!dom.storyModal || dom.storyModal.hidden)) return;
  state.storyOpen = false;
  closeModalElement(dom.storyModal);
}

function openLightbox(src, caption = '') {
  if (!src || typeof src !== 'string') return;
  setMenuOpen(false);
  if (state.storyOpen) closeStory();

  if (dom.lightboxImg) {
    dom.lightboxImg.src = src;
    dom.lightboxImg.alt = caption || 'Anvel 产品实机大图预览';
  }
  if (dom.lightboxCaption) {
    dom.lightboxCaption.textContent = caption || '';
  }

  state.lightboxOpen = true;
  openModalElement(dom.lightboxModal, dom.btnLightboxClose);
}

function closeLightbox() {
  if (!state.lightboxOpen && (!dom.lightboxModal || dom.lightboxModal.hidden)) return;
  state.lightboxOpen = false;
  closeModalElement(dom.lightboxModal);
}

function closeModals() {
  closeStory();
  closeLightbox();
}

function initChromeAndModals() {
  // Menu toggle
  if (dom.menuToggle) {
    dom.menuToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      setMenuOpen(!state.menuOpen);
    });
  }

  // Close menu when clicking outside or clicking menu links
  document.addEventListener('click', (e) => {
    if (state.menuOpen) {
      const insideMenu =
        (dom.menuDropdown && dom.menuDropdown.contains(e.target)) ||
        (dom.menuToggle && dom.menuToggle.contains(e.target));
      if (!insideMenu) {
        setMenuOpen(false);
      }
    }

    // Delegated story triggers
    const storyTrigger = e.target.closest('[data-open-story]');
    if (storyTrigger) {
      e.preventDefault();
      openStory();
      return;
    }

    // Delegated lightbox triggers (Act 05, Act 06, Act 07 drawer, Act 08)
    const lbTrigger = e.target.closest('[data-lightbox-src]');
    if (lbTrigger && !lbTrigger.classList.contains('feature-row')) {
      const src = lbTrigger.dataset.lightboxSrc;
      const cap =
        lbTrigger.dataset.lightboxCaption ||
        lbTrigger.dataset.caption ||
        lbTrigger.getAttribute('aria-label') ||
        $('img', lbTrigger)?.getAttribute('alt') ||
        '';
      if (src) {
        e.preventDefault();
        openLightbox(src, cap);
      }
    }
  });

  // Smooth anchor scrolling inside nav menu & brand home link
  if (dom.menuDropdown) {
    for (const link of $$('a[href^="#"]', dom.menuDropdown)) {
      link.addEventListener('click', (e) => {
        const hash = link.getAttribute('href');
        const target = hash && hash.length > 1 ? $(hash) : null;
        setMenuOpen(false);
        if (target) {
          e.preventDefault();
          target.scrollIntoView({ behavior: state.reducedMotion ? 'auto' : 'smooth' });
        }
      });
    }
  }

  if (dom.brandHomeLink) {
    dom.brandHomeLink.addEventListener('click', (e) => {
      const href = dom.brandHomeLink.getAttribute('href');
      if (!href || href === '#' || href === '#act-01' || href === '#top') {
        e.preventDefault();
        window.scrollTo({ top: 0, behavior: state.reducedMotion ? 'auto' : 'smooth' });
      }
    });
  }

  // Back to top button
  if (dom.backTop) {
    dom.backTop.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: state.reducedMotion ? 'auto' : 'smooth' });
    });
  }

  // Modal close buttons & backdrop click
  if (dom.btnStoryClose) {
    dom.btnStoryClose.addEventListener('click', closeStory);
  }
  if (dom.storyModal) {
    dom.storyModal.addEventListener('click', (e) => {
      if (e.target === dom.storyModal || e.target.hasAttribute('data-modal-backdrop')) {
        closeStory();
      }
    });
  }

  if (dom.btnLightboxClose) {
    dom.btnLightboxClose.addEventListener('click', closeLightbox);
  }
  if (dom.lightboxModal) {
    dom.lightboxModal.addEventListener('click', (e) => {
      if (e.target === dom.lightboxModal || e.target.hasAttribute('data-modal-backdrop')) {
        closeLightbox();
      }
    });
  }

  // Global Escape handler
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (state.lightboxOpen) {
      closeLightbox();
    } else if (state.storyOpen) {
      closeStory();
    } else if (state.menuOpen) {
      setMenuOpen(false);
      if (dom.menuToggle) dom.menuToggle.focus();
    }
  });
}

/* ==========================================================================
   Unified Single-RAF Main Loop & Event Wiring
   ========================================================================== */

function updateScrollChrome() {
  const sy = state.scrollY;
  if (dom.header) {
    dom.header.classList.toggle('is-scrolled', sy > 36);
  }
  if (dom.backTop) {
    dom.backTop.classList.toggle('is-visible', sy > state.vh * 0.6);
  }
}

function tick(now) {
  if (document.hidden) {
    state.rafId = 0;
    return;
  }

  const dt = state.lastTime ? clamp((now - state.lastTime) / 1000, 0.001, 0.05) : 0.016;
  state.lastTime = now;
  state.elapsed += dt;

  // Native scroll spring damping (zero wheel hijack)
  state.scrollY = window.scrollY || window.pageYOffset || 0;
  if (state.reducedMotion || Math.abs(state.scrollY - state.smoothY) < 0.25) {
    state.smoothY = state.scrollY;
  } else {
    state.smoothY = lerp(state.smoothY, state.scrollY, 1 - Math.exp(-12.5 * dt));
  }

  state.activeAct = determineActiveAct(state.smoothY);

  // Sync chrome & all scroll-driven modules
  updateScrollChrome();
  updateHero3DStage(dt);
  updateAct03ManifestoClarity();
  updateAct04Singularity();
  updateAct05Scroll();
  updateCompareIdleCruise(state.elapsed);
  updateAct06RibbonParallax();
  updateAct07SpringPreview(dt);

  // Update & draw Dual-Layer 3D Glass Orbs
  updateOrbChoreography(dt, state.elapsed);
  renderOrbs(state.elapsed);

  state.rafId = requestAnimationFrame(tick);
}

function startLoop() {
  if (state.rafId || document.hidden) return;
  if (state.reducedMotion) {
    // Under prefers-reduced-motion, render one clean static frame (updates reactively on scroll/resize)
    runReducedMotionSync();
    return;
  }
  state.lastTime = performance.now();
  state.rafId = requestAnimationFrame(tick);
}

function stopLoop() {
  if (state.rafId) {
    cancelAnimationFrame(state.rafId);
    state.rafId = 0;
  }
}

function runReducedMotionSync() {
  state.scrollY = window.scrollY || window.pageYOffset || 0;
  state.smoothY = state.scrollY;
  state.activeAct = determineActiveAct(state.smoothY);
  updateScrollChrome();
  updateHero3DStage(0.016);
  updateAct03ManifestoClarity();
  updateAct04Singularity();
  updateAct05Scroll();
  updateAct06RibbonParallax();
  renderStaticOrbsFrame();
}

function initGlobalListeners() {
  let scrollRevealTick = false;
  window.addEventListener(
    'scroll',
    () => {
      state.scrollY = window.scrollY || window.pageYOffset || 0;
      if (!scrollRevealTick) {
        scrollRevealTick = true;
        window.requestAnimationFrame(() => {
          scrollRevealTick = false;
          revealVisibleElements();
          if (state.reducedMotion) {
            runReducedMotionSync();
          }
        });
      }
    },
    { passive: true }
  );

  window.addEventListener(
    'pointermove',
    (e) => {
      state.pointerX = e.clientX;
      state.pointerY = e.clientY;
      state.pointerActive = true;
    },
    { passive: true }
  );

  window.addEventListener(
    'pointerleave',
    () => {
      state.pointerActive = false;
    },
    { passive: true }
  );

  let resizeRaf = 0;
  const scheduleResize = () => {
    if (resizeRaf) return;
    resizeRaf = window.requestAnimationFrame(() => {
      resizeRaf = 0;
      measureLayout();
      if (state.reducedMotion) {
        runReducedMotionSync();
      }
    });
  };

  window.addEventListener('resize', scheduleResize, { passive: true });
  window.addEventListener('load', scheduleResize, { once: true });

  if ('ResizeObserver' in window && document.body) {
    const ro = new ResizeObserver(scheduleResize);
    ro.observe(document.body);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopLoop();
    } else {
      startLoop();
    }
  });

  if (reducedMotionQuery && reducedMotionQuery.addEventListener) {
    reducedMotionQuery.addEventListener('change', (e) => {
      state.reducedMotion = e.matches;
      if (state.reducedMotion) {
        stopLoop();
        skipPreloader();
        runReducedMotionSync();
      } else {
        startLoop();
      }
    });
  }

  if (desktopHoverQuery && desktopHoverQuery.addEventListener) {
    desktopHoverQuery.addEventListener('change', (e) => {
      state.desktopHover = e.matches;
      if (!state.desktopHover && dom.featureFloatPreview) {
        featureSpring.visible = false;
        dom.featureFloatPreview.classList.remove('is-visible');
      }
    });
  }
}

/* ==========================================================================
   MODULE 8: Verification & Automation Hook (window.ANVEL_ENGINE)
   ========================================================================== */

function exposeEngineAPI() {
  window.ANVEL_ENGINE = {
    getState() {
      return {
        ready: state.ready,
        reducedMotion: state.reducedMotion,
        activeAct: state.activeAct,
        scrollY: Math.round(state.scrollY),
        smoothY: Math.round(state.smoothY),
        coreMode: state.coreMode,
        activeStep: state.activeStep,
        step3Mode: state.step3Mode,
        compareSplit: Number(state.compareSplit.toFixed(1)),
        compareRingVisible: state.compareRingVisible,
        upscaleMode: state.upscaleMode,
        singularityP: Number(state.singularityP.toFixed(3)),
        specTab: state.specTab,
        menuOpen: state.menuOpen,
        storyOpen: state.storyOpen,
        lightboxOpen: state.lightboxOpen,
        orbsCount: orbs.length,
        spritesLoaded: state.spritesLoaded,
        spritesTotal: ORB_ASSET_PATHS.length,
      };
    },
    skipPreloader,
    jumpToStep,
    setCoreMode,
    setSpecTab,
    openStory,
    openLightbox,
    closeModals,
    setStep3Mode,
    setCompareSplit,
  };
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */

function boot() {
  collectDOM();
  measureLayout();
  initOrbSprites();
  initOrbs();
  initPreloader();
  initBlurReveals();
  initHero3DTilt();
  initAct02CoreToggle();
  initAct05Controls();
  initAct07Features();
  initAct08SpecPanel();
  initChromeAndModals();
  initGlobalListeners();
  exposeEngineAPI();
  startLoop();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true });
} else {
  boot();
}
