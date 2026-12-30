/**
 * Anvel Independent Official Website (V4) — Light & Dark Stage Optical Engine
 * Pure native ES Module · Zero external dependencies · HTTP & file:// safe (0 CORS)
 *
 * Aesthetic & Architecture:
 *  - Angel x Devil stage atmosphere (zero neon cyan/purple)
 *  - Single low-overhead background canvas (#orbs-canvas, z-index: 4, always behind text)
 *  - Restrained blown-crystal orbs appearing ONLY twice across the 8 acts:
 *      1) Act 02 (#whatis-orb-zone): 7 calm crystal orbs (orderly vault <-> warm-white silk links)
 *      2) Act 08 (#footer-orb-anchor): 12 serene crystal orbs + warm golden halo
 *    Everywhere else (Act 01 Hero, Act 03–07) cleanly fades to alpha = 0 & idles canvas work.
 *  - Full 8-act orchestration: Preloader, Dual-Wing Stage Hero Parallax + Glass Canvas Glare,
 *    Dual-Core Morph, Manifesto Blur-Resolve, Sticky 4-Step Workflow Stage + Compare Slider,
 *    3-Column Gallery, 2D Spring Feature Preview / Mobile Accordion, 3-Tab Demos, Modals & Hooks.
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
   Configuration & Constants (Warm Humanist Palette Only)
   ========================================================================== */

const ORB_ASSET_PATHS = [
  './assets/stage-angel-violin.jpg',      // 0: White lace & crystal violin (portrait)
  './assets/stage-devil-rose.jpg',        // 1: Black velvet & crimson rose (portrait)
  './assets/stage-chess-duet.jpg',        // 2: Chess table duality (portrait duet)
  './assets/stage-heaven-stair.jpg',      // 3: Warm glowing stairway & feathers (scene)
  './assets/stage-piano-feather.jpg',     // 4: Crimson rose & white feather on piano (still life)
  './assets/stage-duet-silhouette.jpg',   // 5: Back-to-back misty silhouette duet (portrait duet)
  './assets/stage-crimson-mirror.jpg',    // 6: Backstage warm-lit mirror suit & feather (scene)
  './assets/stage-angel-wing-back.jpg',   // 7: White-winged boy glancing back in backlight (portrait)
  './assets/stage-devil-shadow-hand.jpg', // 8: Black sleeve silver ring holding white chess knight (still life)
  './assets/stage-crystal-bow.jpg',       // 9: Transparent crystal violin & white lace refraction (still life)
  './assets/stage-ivory-curtain.jpg',     // 10: Warm golden beam & flowing white theater curtain (scene)
  './assets/stage-candle-score.jpg',      // 11: Carved stand, handwritten score, rose petals & feather (still life)
];

const ORB_POOL_COUNT = 12; // 7 used in Act 02, all 12 in Act 08 Footer
const SPRITE_SIZE = 256;
const SPRITE_CENTER = SPRITE_SIZE / 2;
const SPRITE_RADIUS = 108; // Leaves 20px margin for soft natural shadow & warm glow
const SPRITE_DRAW_RATIO = SPRITE_SIZE / (SPRITE_RADIUS * 2);

const RING_CIRCUMFERENCE = 125.66;

// Minimal, graceful silk-filament pairs for Act 02 Canvas mode (7 orbs: 0..6)
const ACT02_CANVAS_EDGES = [
  [0, 2],
  [1, 3],
  [2, 4],
  [3, 4],
  [4, 5],
  [4, 6],
];

// Poised, serene asymmetric positions (normalized inside #whatis-orb-zone) for Act 02 Canvas mode
const ACT02_CANVAS_ANCHORS = [
  { x: 0.24, y: 0.24, z: 0.12, r: 42 },
  { x: 0.72, y: 0.20, z: -0.15, r: 38 },
  { x: 0.18, y: 0.56, z: -0.10, r: 40 },
  { x: 0.56, y: 0.44, z: 0.22, r: 46 },
  { x: 0.48, y: 0.68, z: 0.08, r: 44 },
  { x: 0.80, y: 0.56, z: -0.18, r: 36 },
  { x: 0.72, y: 0.82, z: 0.14, r: 38 },
];

// Airy 12-orb golden-balanced constellation for right-column #footer-orb-anchor (1 + 4 + 7, 14px+ gap)
const FOOTER_CLUSTER_SLOTS = [
  // Center focal orb (1)
  { x: 0.000,  y: 0.000,  z: 0.22,  r: 44 },
  // Inner staggered ring (4)
  { x: 0.450,  y: 0.219,  z: 0.12,  r: 39 },
  { x: -0.219, y: 0.450,  z: -0.10, r: 38 },
  { x: -0.450, y: -0.219, z: 0.14,  r: 40 },
  { x: 0.219,  y: -0.450, z: -0.08, r: 37 },
  // Outer airy halo (7)
  { x: 0.965,  y: -0.195, z: 0.08,  r: 36 },
  { x: 0.720,  y: 0.680,  z: -0.16, r: 38 },
  { x: 0.040,  y: 0.985,  z: 0.06,  r: 35 },
  { x: -0.715, y: 0.685,  z: -0.18, r: 37 },
  { x: -0.975, y: -0.060, z: 0.10,  r: 35 },
  { x: -0.660, y: -0.735, z: -0.14, r: 39 },
  { x: 0.340,  y: -0.925, z: 0.06,  r: 36 },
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
  coreMorph: 0,      // 0 = vault, 1 = canvas
  activeStep: 1,     // 1..4 (Act 04)
  step3Mode: 'mix',  // 'mix' | 'lock'
  compareSplit: 56,
  compareUserControlled: false,
  compareDragging: false,
  compareRingVisible: true,
  upscaleMode: '2k', // '2k' | '4k'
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
  stageWingX: 0,
  stageWingY: 0,
  stageTargetWingX: 0,
  stageTargetWingY: 0,
  act02Presence: 0,
  act08Presence: 0,
  lastOrbZone: 'none', // 'none' | '02' | '08'
  canvasClean: true,
  rafId: 0,
  lastTime: 0,
  elapsed: 0,
};

const dom = {};

function collectDOM() {
  // Single background orbs canvas (graceful fallback if id differs)
  dom.orbsCanvas = $('#orbs-canvas') || $('#bg-orbs-canvas');

  // Global Chrome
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

  // 8 Acts
  dom.acts = {
    '01': $('#act-01'),
    '02': $('#act-02'),
    '03': $('#act-03'),
    '04': $('#act-04'),
    '05': $('#act-05'),
    '06': $('#act-06'),
    '07': $('#act-07'),
    '08': $('#act-08'),
  };

  // Act 01 Hero Glass Frame & Split Dual-Wing Blurred Backdrop
  dom.heroGlassFrame = $('#hero-glass-frame') || $('#hero-stage-3d');
  dom.heroStageLeft = $('#hero-stage-left');
  dom.heroStageRight = $('#hero-stage-right');

  // Act 02 Dual-Core Definition
  dom.whatisCoreTabs = $('#whatis-core-tabs');
  dom.whatisOrbZone = $('#whatis-orb-zone');
  dom.coreModeBtns = $$('[data-core-mode]');

  // Act 03 Warm 3-Line Manifesto
  dom.manifestoLines = $$('.manifesto-line');

  // Act 04 Sticky 4-Step Workflow Stage
  dom.stepHud = $('#step-progress-hud');
  dom.stepRingArc = $('#step-ring-arc');
  dom.stepRingCounter = $('#step-ring-counter');
  dom.stepJumpBtns = $$('[data-jump-step]');
  dom.stepNavBtns = $$('[data-step-nav]');
  dom.workflowPanels = $$('.workflow-panel[data-step]');
  dom.act04StepScoped = dom.acts['04'] ? $$('[data-step]', dom.acts['04']) : [];
  dom.act04StepCopies = dom.acts['04'] ? $$('[data-step-copy]', dom.acts['04']) : [];
  dom.step3Subtoggle = $('#step3-subtoggle');
  dom.compareBox = $('#compare-slider-box');
  dom.compareAfter = $('#compare-after-layer');
  dom.compareHandle = $('#compare-handle');
  dom.compareRedRing = $('#compare-red-ring');
  dom.btnCompareRing = $('#btn-compare-ring');
  dom.compareUpscalePill = $('#compare-upscale-pill');

  // Act 05 Warm 3-Column Parallax Gallery
  dom.ribbonCols = [$('#ribbon-col-1'), $('#ribbon-col-2'), $('#ribbon-col-3')];

  // Act 06 5 Giant Capabilities Matrix
  dom.featureList = $('#feature-list');
  dom.featureRows = $$('.feature-row');
  dom.featureGhostBg = $('#feature-ghost-bg');
  dom.featureFloatPreview = $('#feature-float-preview');
  dom.featurePreviewImg = $('#feature-preview-img');
  dom.featurePreviewBadge = $('#feature-preview-badge');
  dom.featurePreviewCaption = $('#feature-preview-caption');

  // Act 07 Minimal Warm Dark-Glass 3-Tab Foundation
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

  // Act 08 Warm Finale Footer
  dom.footerOrbAnchor = $('#footer-orb-anchor');

  // Modals
  dom.storyModal = $('#story-modal');
  dom.btnStoryClose = $('#btn-story-close');
  dom.lightboxModal = $('#lightbox-modal');
  dom.lightboxImg = $('#lightbox-img');
  dom.lightboxCaption = $('#lightbox-caption');
  dom.btnLightboxClose = $('#btn-lightbox-close');

  // Blur-resolve elements
  dom.blurReveals = $$('[data-blur-reveal]');
}

/* ==========================================================================
   Layout Metrics Cache (Scroll-Independent Document Coordinates)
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

  resizeCanvas();
}

/* ==========================================================================
   MODULE 1: Single-Canvas Blown-Crystal Memory Orbs (#orbs-canvas, z-index: 4)
   Strictly 2 serene appearances: Act 02 (7 orbs) & Act 08 Footer (12 orbs)
   Zero AI neon · Zero foreground text occlusion · Zero getImageData CORS
   ========================================================================== */

let orbCtx = null;
const orbSprites = [];
const orbs = [];

/**
 * Offscreen 256x256 blown-crystal sphere pre-renderer.
 * Uses pure warm-white Fresnel highlight rim & golden sunlit caustics (0 cyan/purple neon, 0 getImageData).
 */
function renderCrystalOrbSprite(img, spriteIndex) {
  const off = document.createElement('canvas');
  off.width = SPRITE_SIZE;
  off.height = SPRITE_SIZE;
  const ctx = off.getContext('2d');
  if (!ctx) return off;

  const C = SPRITE_CENTER;
  const R = SPRITE_RADIUS;

  // Pass 0: Gentle natural soft drop shadow + whisper-warm champagne outer breath
  const dropShadow = ctx.createRadialGradient(C, C + 6, R * 0.65, C, C + 6, R + 18);
  dropShadow.addColorStop(0, 'rgba(10, 8, 6, 0.36)');
  dropShadow.addColorStop(0.65, 'rgba(10, 8, 6, 0.14)');
  dropShadow.addColorStop(1, 'rgba(10, 8, 6, 0)');
  ctx.fillStyle = dropShadow;
  ctx.beginPath();
  ctx.arc(C, C + 6, R + 18, 0, Math.PI * 2);
  ctx.fill();

  const warmBreath = ctx.createRadialGradient(C, C, R * 0.86, C, C, R + 12);
  warmBreath.addColorStop(0, 'rgba(255, 236, 206, 0.10)');
  warmBreath.addColorStop(1, 'rgba(255, 236, 206, 0)');
  ctx.fillStyle = warmBreath;
  ctx.beginPath();
  ctx.arc(C, C, R + 12, 0, Math.PI * 2);
  ctx.fill();

  // Pass 1: Spherical clip + gently magnified warm photography
  ctx.save();
  ctx.beginPath();
  ctx.arc(C, C, R, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();

  // Warm espresso-glass base (smooth fallback before image arrives)
  const baseGrad = ctx.createRadialGradient(
    C - R * 0.28,
    C - R * 0.3,
    R * 0.08,
    C,
    C,
    R * 1.05
  );
  baseGrad.addColorStop(0, '#362c24');
  baseGrad.addColorStop(0.6, '#1e1916');
  baseGrad.addColorStop(1, '#12100e');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(C - R, C - R, R * 2, R * 2);

  if (img && img.naturalWidth > 0 && img.naturalHeight > 0) {
    const iw = img.naturalWidth;
    const ih = img.naturalHeight;
    // Gentle convex-lens magnification (1.14x) preserving warm human framing
    const coverScale = (R * 2 * 1.14) / Math.min(iw, ih);
    const dw = iw * coverScale;
    const dh = ih * coverScale;
    const isPortrait =
      spriteIndex === 0 ||
      spriteIndex === 1 ||
      spriteIndex === 2 ||
      spriteIndex === 5 ||
      spriteIndex === 7;
    const yBias = isPortrait ? -R * 0.05 : 0;
    ctx.drawImage(img, C - dw * 0.5, C - dh * 0.5 + yBias, dw, dh);
  } else {
    // Soft warm champagne-to-terracotta fallback before photo loads
    const fb = ctx.createLinearGradient(C - R, C - R, C + R, C + R);
    fb.addColorStop(0, 'rgba(244, 198, 146, 0.28)');
    fb.addColorStop(0.55, 'rgba(138, 102, 74, 0.16)');
    fb.addColorStop(1, 'rgba(32, 24, 19, 0.45)');
    ctx.fillStyle = fb;
    ctx.fillRect(C - R, C - R, R * 2, R * 2);
  }

  // Pass 2: Warm blown-crystal volume shading (warm umber limb, never cold blue-black)
  const volGrad = ctx.createRadialGradient(
    C - R * 0.25,
    C - R * 0.28,
    R * 0.10,
    C,
    C,
    R
  );
  volGrad.addColorStop(0, 'rgba(255, 250, 240, 0.10)');
  volGrad.addColorStop(0.56, 'rgba(0, 0, 0, 0)');
  volGrad.addColorStop(0.86, 'rgba(18, 13, 9, 0.26)');
  volGrad.addColorStop(1, 'rgba(12, 9, 6, 0.56)');
  ctx.fillStyle = volGrad;
  ctx.fillRect(C - R, C - R, R * 2, R * 2);

  // Subtle internal warm glass refraction ring (pure warm cream, zero color fringe)
  const innerRefract = ctx.createLinearGradient(C - R, C - R, C + R, C + R);
  innerRefract.addColorStop(0, 'rgba(255, 252, 245, 0.22)');
  innerRefract.addColorStop(0.42, 'rgba(255, 250, 242, 0)');
  innerRefract.addColorStop(0.68, 'rgba(255, 232, 196, 0)');
  innerRefract.addColorStop(1, 'rgba(255, 224, 178, 0.22)');
  ctx.strokeStyle = innerRefract;
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(C, C, R - 3.5, 0, Math.PI * 2);
  ctx.stroke();

  // Pass 3: Soft blown-glass crescent highlight & sunlit internal caustic arc
  ctx.save();
  ctx.translate(C - R * 0.26, C - R * 0.40);
  ctx.rotate(-0.44);
  ctx.scale(1, 0.44);
  const specGrad = ctx.createRadialGradient(0, 0, 2, 0, 0, R * 0.54);
  specGrad.addColorStop(0, 'rgba(255, 253, 248, 0.56)');
  specGrad.addColorStop(0.48, 'rgba(255, 248, 236, 0.16)');
  specGrad.addColorStop(1, 'rgba(255, 248, 236, 0)');
  ctx.fillStyle = specGrad;
  ctx.beginPath();
  ctx.arc(0, 0, R * 0.54, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Delicate upper-left Fresnel highlight crescent
  const upperArcGrad = ctx.createLinearGradient(
    C - R * 0.85,
    C - R * 0.85,
    C + R * 0.18,
    C - R * 0.12
  );
  upperArcGrad.addColorStop(0, 'rgba(255, 252, 245, 0.04)');
  upperArcGrad.addColorStop(0.45, 'rgba(255, 252, 245, 0.58)');
  upperArcGrad.addColorStop(0.85, 'rgba(255, 246, 232, 0.24)');
  upperArcGrad.addColorStop(1, 'rgba(255, 252, 245, 0)');
  ctx.strokeStyle = upperArcGrad;
  ctx.lineWidth = 2.0;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(C, C, R - 4.2, -Math.PI * 0.84, -Math.PI * 0.20);
  ctx.stroke();

  // Warm sunlit lower-right bounce arc
  const lowerArcGrad = ctx.createLinearGradient(
    C,
    C + R * 0.52,
    C + R * 0.86,
    C + R * 0.18
  );
  lowerArcGrad.addColorStop(0, 'rgba(255, 224, 178, 0)');
  lowerArcGrad.addColorStop(0.5, 'rgba(255, 226, 182, 0.30)');
  lowerArcGrad.addColorStop(1, 'rgba(255, 224, 178, 0)');
  ctx.strokeStyle = lowerArcGrad;
  ctx.lineWidth = 2.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(C, C, R - 6.0, Math.PI * 0.10, Math.PI * 0.45);
  ctx.stroke();

  ctx.restore(); // end spherical clip

  // Pass 4: Crisp pure warm-white Fresnel glass rim (rgba(255, 252, 245, 0.42))
  const rimGrad = ctx.createLinearGradient(C - R, C - R, C + R, C + R);
  rimGrad.addColorStop(0, 'rgba(255, 252, 245, 0.48)');
  rimGrad.addColorStop(0.42, 'rgba(255, 250, 242, 0.18)');
  rimGrad.addColorStop(0.75, 'rgba(255, 244, 228, 0.22)');
  rimGrad.addColorStop(1, 'rgba(255, 232, 198, 0.36)');
  ctx.strokeStyle = rimGrad;
  ctx.lineWidth = 1.35;
  ctx.beginPath();
  ctx.arc(C, C, R - 0.5, 0, Math.PI * 2);
  ctx.stroke();

  return off;
}

function initOrbSprites() {
  for (let i = 0; i < ORB_ASSET_PATHS.length; i++) {
    orbSprites[i] = renderCrystalOrbSprite(null, i);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      orbSprites[i] = renderCrystalOrbSprite(img, i);
      state.spritesLoaded += 1;
      if (state.reducedMotion) {
        renderStaticOrbsFrame();
      }
    };
    img.onerror = () => {
      // Keep warm blown-glass fallback seamlessly
    };
    img.src = ORB_ASSET_PATHS[i];
  }
}

function initOrbs() {
  for (let i = 0; i < ORB_POOL_COUNT; i++) {
    orbs.push({
      id: i,
      x: state.vw * 0.5,
      y: state.vh * 0.5,
      z: 0,
      vx: 0,
      vy: 0,
      vz: 0,
      tx: state.vw * 0.5,
      ty: state.vh * 0.5,
      tz: 0,
      radius: 40,
      tradius: 40,
      alpha: 0,
      talpha: 0,
      spriteIdx: i, // Strict 1:1 unique mapping (Act 02: 0..6, Act 08: 0..11)
      phase: i * 1.13 + 0.5,
      speed: 0.26 + (i % 4) * 0.06,
    });
  }
}

function resizeCanvas() {
  const canvas = dom.orbsCanvas;
  if (!canvas) return;
  const w = state.vw;
  const h = state.vh;
  const dpr = state.dpr;
  const targetW = Math.round(w * dpr);
  const targetH = Math.round(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
  }
  orbCtx = canvas.getContext('2d');
  if (orbCtx) {
    orbCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  state.canvasClean = false;
}

function determineActiveAct(scrollY) {
  const probe = scrollY + state.vh * 0.48;
  const keys = ['01', '02', '03', '04', '05', '06', '07', '08'];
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
 * Compute continuous presence weights for the ONLY two acts that display crystal orbs:
 *   - Act 02 (#whatis-orb-zone): 0 in Hero Act 01, fades in cleanly for Act 02, drifts up & fades out before Act 03
 *   - Act 08 (#act-08 / #footer-orb-anchor): 0 through Acts 03–07, fades in serenely for Footer
 */
function computeOrbEnvelopes() {
  const vh = state.vh;

  let p02 = 0;
  let exit02Drift = 0;
  const zone02 = dom.whatisOrbZone || dom.acts['02'];
  if (zone02) {
    const r = zone02.getBoundingClientRect();
    // Keep Hero & cross-fold APP window 100% orb-free until Act 02 genuinely enters
    const enter = smoothstep(vh * 0.74, vh * 0.30, r.top);
    // Fade out cleanly before Act 03 manifesto enters reading focus
    const exit = smoothstep(vh * 0.16, vh * 0.66, r.bottom);
    p02 = enter * exit;
    exit02Drift = (1 - exit) * 52;
  }

  let p08 = 0;
  const anchor08 = dom.footerOrbAnchor || dom.acts['08'];
  if (anchor08) {
    const r = anchor08.getBoundingClientRect();
    const enter08 = smoothstep(vh * 0.90, vh * 0.42, r.top);
    const maxScroll = Math.max(0, document.documentElement.scrollHeight - vh);
    const nearBottom =
      maxScroll > 200 ? smoothstep(maxScroll - 220, maxScroll - 28, state.scrollY) : 0;
    const visibleAtBottom = r.bottom > 24 && r.top < vh * 0.92;
    p08 = visibleAtBottom ? Math.max(enter08, nearBottom) : enter08;
  }

  state.act02Presence = p02;
  state.act08Presence = p08;
  return { p02, p08, exit02Drift };
}

function updateOrbChoreography(dt, time) {
  const { p02, p08, exit02Drift } = computeOrbEnvelopes();

  // Smooth coreMode morph factor (0 = vault orderly, 1 = canvas gentle silk-linked)
  const targetMorph = state.coreMode === 'canvas' ? 1 : 0;
  state.coreMorph = lerp(
    state.coreMorph,
    targetMorph,
    state.reducedMotion ? 1 : 1 - Math.exp(-5.5 * dt)
  );

  // Zero-orb silence across Act 01 & Acts 03–07
  if (p02 < 0.004 && p08 < 0.004) {
    for (let i = 0; i < ORB_POOL_COUNT; i++) {
      orbs[i].alpha = 0;
      orbs[i].talpha = 0;
    }
    state.lastOrbZone = 'none';
    return false; // Nothing to render
  }

  const vw = state.vw;
  const vh = state.vh;
  const isMobile = vw <= 900;
  const vpScale = clamp(Math.min(vw / 1440, vh / 900), isMobile ? 0.58 : 0.72, 1.12);
  const pnx = state.pointerActive ? (state.pointerX / vw) * 2 - 1 : 0;
  const pny = state.pointerActive ? (state.pointerY / vh) * 2 - 1 : 0;

  const activeZone = p08 >= p02 ? '08' : '02';
  const switchedZone = state.lastOrbZone !== activeZone;
  state.lastOrbZone = activeZone;

  if (activeZone === '02') {
    // 7 serene blown-crystal orbs inside #whatis-orb-zone
    let zx = isMobile ? vw * 0.08 : vw * 0.52;
    let zy = isMobile ? vh * 0.52 : vh * 0.18;
    let zw = isMobile ? vw * 0.84 : vw * 0.42;
    let zh = isMobile ? vh * 0.34 : vh * 0.62;

    if (dom.whatisOrbZone) {
      const r = dom.whatisOrbZone.getBoundingClientRect();
      if (r.width > 40 && r.height > 40) {
        zx = r.left;
        zy = r.top;
        zw = r.width;
        zh = r.height;
      }
    }

    const padX = Math.min(zw * 0.16, 66);
    const padY = Math.min(zh * 0.18, 62);
    const usableW = Math.max(120, zw - padX * 2);
    const usableH = Math.max(110, zh - padY * 2);
    const maxR = clamp(Math.min(usableW / 5.4, usableH / 4.4, 48), 24, 48);

    for (let i = 0; i < ORB_POOL_COUNT; i++) {
      const orb = orbs[i];
      if (i < 7) {
        // Vault mode: symmetric 2 - 3 - 2 archival arrangement
        let row, col, colsInRow;
        if (i < 2) { row = 0; col = i; colsInRow = 2; }
        else if (i < 5) { row = 1; col = i - 2; colsInRow = 3; }
        else { row = 2; col = i - 5; colsInRow = 2; }

        const rowInset = colsInRow === 2 ? usableW * 0.18 : 0;
        const spanW = usableW - rowInset * 2;
        const vaultX =
          zx + padX + rowInset + (colsInRow > 1 ? (col / (colsInRow - 1)) * spanW : spanW * 0.5);
        const vaultBreath = state.reducedMotion
          ? 0
          : Math.sin(time * 0.85 + row * 0.8 + col * 0.6) * 3.5;
        const vaultY = zy + padY + (row / 2) * usableH + vaultBreath;
        const vaultZ = (row - 1) * 0.16;

        // Canvas mode: calm poised constellation with gentle breathing
        const anchor = ACT02_CANVAS_ANCHORS[i];
        const floatX = state.reducedMotion
          ? 0
          : Math.cos(time * orb.speed + orb.phase) * 9 * vpScale;
        const floatY = state.reducedMotion
          ? 0
          : Math.sin(time * orb.speed * 0.9 + orb.phase) * 10 * vpScale;
        const canvasX = zx + anchor.x * zw + floatX;
        const canvasY = zy + anchor.y * zh + floatY;
        const canvasZ = anchor.z;

        const m = state.coreMorph;
        orb.tx = lerp(vaultX, canvasX, m) + pnx * (5 + m * 7);
        orb.ty = lerp(vaultY, canvasY, m) + pny * (5 + m * 7) - exit02Drift;
        orb.tz = lerp(vaultZ, canvasZ, m);
        orb.tradius = lerp(maxR * 0.94, Math.min(anchor.r * vpScale, maxR * 1.04), m);
        orb.talpha = p02 * 0.94;
      } else {
        orb.talpha = 0;
      }
    }
  } else {
    // Act 08 Editorial Footer: 12 unique crystal orbs anchored squarely in right-column #footer-orb-anchor
    let anchorLeft = isMobile ? vw * 0.05 : vw * 0.5;
    let anchorW = isMobile ? vw * 0.9 : Math.min(vw * 0.44, 560);
    let anchorH = isMobile ? 340 : 440;
    let fx = anchorLeft + anchorW * 0.5;
    let fy = vh * 0.48;

    if (dom.footerOrbAnchor) {
      const r = dom.footerOrbAnchor.getBoundingClientRect();
      if (r.width > 60 && r.height > 60) {
        anchorLeft = r.left;
        anchorW = r.width;
        anchorH = r.height;
        fx = r.left + r.width * 0.5;
        // Lock directly to #footer-orb-anchor's real center so scrolling to bottom video bar never jumps
        fy = r.top + r.height * 0.5;
      }
    } else if (dom.acts['08']) {
      const r = dom.acts['08'].getBoundingClientRect();
      fx = isMobile ? vw * 0.5 : vw * 0.72;
      fy = r.top + Math.min(r.height * 0.38, 280);
    }

    const clusterR = Math.min(anchorW * 0.42, anchorH * 0.44, 215);
    const rxSpan = Math.min(anchorW * 0.42, clusterR * 1.18);
    const rySpan = Math.min(anchorH * 0.41, clusterR * 0.96);
    const rScale = clamp(Math.min(anchorW / 550, anchorH / 435), 0.54, 0.98);
    const anchorRight = anchorLeft + anchorW;

    // Ultra-calm meditative harmonic breath (zero wild bouncing, zero left-column spillover)
    const slowTurn = state.reducedMotion ? 0 : Math.sin(time * 0.14) * 0.07;
    const cosT = Math.cos(slowTurn);
    const sinT = Math.sin(slowTurn);

    for (let i = 0; i < ORB_POOL_COUNT; i++) {
      const orb = orbs[i];
      const slot = FOOTER_CLUSTER_SLOTS[i];
      const rx = slot.x * cosT - slot.z * sinT * 0.28;
      const rz = slot.x * sinT * 0.28 + slot.z * cosT;
      const ry = slot.y;

      const breathX = state.reducedMotion ? 0 : Math.cos(time * 0.28 + orb.phase) * 3.6 * rScale;
      const breathY = state.reducedMotion ? 0 : Math.sin(time * 0.24 + orb.phase) * 4.2 * rScale;
      const parX = pnx * (5 + rz * 6);
      const parY = pny * (4 + rz * 5);

      const targetRadius = slot.r * rScale;
      const rawX = fx + rx * rxSpan + breathX + parX;
      // Strict horizontal guard: never spill left into editorial copy or clip right viewport edge
      const safePad = targetRadius * 1.06 + 4;
      orb.tx =
        anchorW > safePad * 2
          ? clamp(rawX, anchorLeft + safePad, anchorRight - safePad)
          : fx;
      orb.ty = fy + ry * rySpan + breathY + parY;
      orb.tz = rz;
      orb.tradius = targetRadius;
      orb.talpha = p08 * 0.95;
    }
  }

  // Smooth overdamped interpolation (zero overshoot/jitter; snap silently when entering a new zone)
  const snapNow = state.reducedMotion || switchedZone;
  const posRate = 1 - Math.exp(-6.5 * dt);
  const alphaRate = 1 - Math.exp(-8.5 * dt);

  for (let i = 0; i < ORB_POOL_COUNT; i++) {
    const orb = orbs[i];
    if (snapNow) {
      orb.x = orb.tx;
      orb.y = orb.ty;
      orb.z = orb.tz;
      orb.radius = orb.tradius;
      orb.alpha = state.reducedMotion ? orb.talpha : lerp(orb.alpha, orb.talpha, alphaRate);
    } else {
      orb.x = lerp(orb.x, orb.tx, posRate);
      orb.y = lerp(orb.y, orb.ty, posRate);
      orb.z = lerp(orb.z, orb.tz, posRate);
      orb.radius = lerp(orb.radius, orb.tradius, posRate);
      orb.alpha = lerp(orb.alpha, orb.talpha, alphaRate);
    }
  }

  return true;
}

/**
 * Draw subtle Act 02 warm-ivory vault alignment ticks OR delicate warm-white silk Bezier links.
 */
function drawAct02WarmConnections(ctx, time) {
  const p02 = state.act02Presence;
  if (p02 < 0.02 || state.lastOrbZone !== '02') return;

  // Faint warm archival corner reticles in Vault mode
  const vaultAlpha = (1 - state.coreMorph) * p02 * 0.14;
  if (vaultAlpha > 0.008) {
    ctx.save();
    ctx.strokeStyle = `rgba(255, 248, 236, ${vaultAlpha.toFixed(3)})`;
    ctx.lineWidth = 1;
    const arm = 6;
    for (let i = 0; i < 7; i++) {
      const o = orbs[i];
      if (o.alpha < 0.08) continue;
      const off = o.radius + 10;
      ctx.beginPath();
      ctx.moveTo(o.x - off, o.y - off + arm);
      ctx.lineTo(o.x - off, o.y - off);
      ctx.lineTo(o.x - off + arm, o.y - off);
      ctx.moveTo(o.x + off - arm, o.y + off);
      ctx.lineTo(o.x + off, o.y + off);
      ctx.lineTo(o.x + off, o.y + off - arm);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Delicate warm-white hairline Bezier links in Canvas mode (rgba(255, 248, 236, 0.22))
  const silkAlpha = state.coreMorph * p02;
  if (silkAlpha > 0.015) {
    ctx.save();
    ctx.lineCap = 'round';
    for (let eIdx = 0; eIdx < ACT02_CANVAS_EDGES.length; eIdx++) {
      const [ai, bi] = ACT02_CANVAS_EDGES[eIdx];
      const a = orbs[ai];
      const b = orbs[bi];
      if (!a || !b || a.alpha < 0.05 || b.alpha < 0.05) continue;

      const mx = (a.x + b.x) * 0.5;
      const my = (a.y + b.y) * 0.5;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const sign = eIdx % 2 === 0 ? 1 : -1;
      const cpx = mx - dy * 0.14 * sign;
      const cpy = my + dx * 0.14 * sign;

      ctx.strokeStyle = `rgba(255, 248, 236, ${(0.22 * silkAlpha).toFixed(3)})`;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.quadraticCurveTo(cpx, cpy, b.x, b.y);
      ctx.stroke();

      // Whisper-soft warm ivory light bead gliding calmly along the silk wire
      if (!state.reducedMotion) {
        const pt = (time * 0.22 + eIdx * 0.23) % 1;
        const inv = 1 - pt;
        const px = inv * inv * a.x + 2 * inv * pt * cpx + pt * pt * b.x;
        const py = inv * inv * a.y + 2 * inv * pt * cpy + pt * pt * b.y;
        const bead = ctx.createRadialGradient(px, py, 0, px, py, 6);
        bead.addColorStop(0, `rgba(255, 250, 242, ${(0.62 * silkAlpha).toFixed(3)})`);
        bead.addColorStop(1, 'rgba(255, 248, 236, 0)');
        ctx.fillStyle = bead;
        ctx.beginPath();
        ctx.arc(px, py, 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }
}

/**
 * Draw warm golden sunset ambient halo behind the 12 serene crystal memory orbs in Act 08 Footer.
 */
function drawFooterGoldenAura(ctx, time) {
  const p08 = state.act08Presence;
  if (p08 < 0.02 || state.lastOrbZone !== '08') return;

  let fx = state.vw * 0.72;
  let fy = state.vh * 0.48;
  let auraBase = Math.min(state.vw * 0.28, 300);
  if (dom.footerOrbAnchor) {
    const r = dom.footerOrbAnchor.getBoundingClientRect();
    if (r.width > 60 && r.height > 60) {
      fx = r.left + r.width * 0.5;
      fy = r.top + r.height * 0.5;
      auraBase = Math.min(r.width * 0.58, r.height * 0.66, 300);
    }
  }

  const breath = state.reducedMotion ? 1 : 1 + Math.sin(time * 0.42) * 0.05;
  const radius = auraBase * breath;
  const aura = ctx.createRadialGradient(fx, fy, 12, fx, fy, radius);
  aura.addColorStop(0, `rgba(244, 184, 118, ${(0.17 * p08).toFixed(3)})`);
  aura.addColorStop(0.48, `rgba(255, 214, 168, ${(0.07 * p08).toFixed(3)})`);
  aura.addColorStop(1, 'rgba(244, 184, 118, 0)');

  ctx.save();
  ctx.fillStyle = aura;
  ctx.beginPath();
  ctx.arc(fx, fy, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

const sortedOrbIndices = Array.from({ length: ORB_POOL_COUNT }, (_, i) => i);

function renderOrbs(time, shouldDraw) {
  if (!orbCtx) return;

  if (!shouldDraw) {
    if (!state.canvasClean) {
      orbCtx.clearRect(0, 0, state.vw, state.vh);
      state.canvasClean = true;
    }
    return;
  }

  const vw = state.vw;
  const vh = state.vh;
  orbCtx.clearRect(0, 0, vw, vh);
  state.canvasClean = false;

  // Underlying warm environmental effects (Act 02 silk lines / Act 08 golden sunset aura)
  drawAct02WarmConnections(orbCtx, time);
  drawFooterGoldenAura(orbCtx, time);

  // Back-to-front painter's sort by z
  sortedOrbIndices.sort((ia, ib) => orbs[ia].z - orbs[ib].z);

  for (let k = 0; k < ORB_POOL_COUNT; k++) {
    const orb = orbs[sortedOrbIndices[k]];
    if (orb.alpha < 0.012 || orb.radius < 2) continue;

    const persp = clamp(1 + orb.z * 0.18, 0.72, 1.24);
    const visualR = orb.radius * persp;
    const drawSize = visualR * 2 * SPRITE_DRAW_RATIO;
    const half = drawSize * 0.5;

    if (
      orb.x + half < -24 ||
      orb.x - half > vw + 24 ||
      orb.y + half < -24 ||
      orb.y - half > vh + 24
    ) {
      continue;
    }

    const sprite = orbSprites[orb.spriteIdx];
    if (!sprite) continue;

    const depthFade = orb.z < -0.18 ? lerp(0.82, 1, (orb.z + 0.5) / 0.32) : 1;
    orbCtx.globalAlpha = clamp(orb.alpha * depthFade, 0, 1);
    orbCtx.drawImage(sprite, orb.x - half, orb.y - half, drawSize, drawSize);
  }

  orbCtx.globalAlpha = 1;
}

function renderStaticOrbsFrame() {
  state.scrollY = window.scrollY || window.pageYOffset || 0;
  state.smoothY = state.scrollY;
  state.activeAct = determineActiveAct(state.smoothY);
  const active = updateOrbChoreography(0.016, state.elapsed);
  renderOrbs(state.elapsed, active);
}

/* ==========================================================================
   MODULE 2: Fast Warm Darkroom Preloader (Act 00 · 700ms)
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

  const duration = 700;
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
      const deg = (val * 0.9).toFixed(1);
      const sc = (0.94 + (val / 100) * 0.06).toFixed(3);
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
      }, 360);
    }
  };

  preloaderRaf = requestAnimationFrame(tickPreloader);
}

/* ==========================================================================
   MODULE 3: Act 01 Dual-Wing Stage Parallax & Optical Glass Canvas Glare
   ========================================================================== */

function initAct01Hero() {
  const hero = dom.acts['01'];
  const frame = dom.heroGlassFrame;
  if (!hero) return;

  hero.addEventListener(
    'pointermove',
    (e) => {
      if (state.reducedMotion || !state.desktopHover) return;
      const heroRect = hero.getBoundingClientRect();
      const hnx = clamp(
        ((e.clientX - heroRect.left) / Math.max(heroRect.width, 1)) * 2 - 1,
        -1,
        1
      );
      const hny = clamp(
        ((e.clientY - heroRect.top) / Math.max(heroRect.height, 1)) * 2 - 1,
        -1,
        1
      );

      // Ultra-subtle counter-direction depth parallax for left/right blurred stage wings (max ±8px)
      state.stageTargetWingX = -hnx * 8;
      state.stageTargetWingY = -hny * 5;

      if (frame) {
        const rect = frame.getBoundingClientRect();
        const cx = rect.left + rect.width * 0.5;
        const cy = rect.top + rect.height * 0.5;
        const nx = clamp((e.clientX - cx) / Math.max(rect.width * 0.65, 260), -1, 1);
        const ny = clamp((e.clientY - cy) / Math.max(rect.height * 0.65, 220), -1, 1);
        state.heroTargetTiltX = -ny * 3.0;
        state.heroTargetTiltY = nx * 3.8;
        state.heroTargetGlareX = 50 + nx * 34;
        state.heroTargetGlareY = 50 + ny * 34;
      }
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
      state.stageTargetWingX = 0;
      state.stageTargetWingY = 0;
    },
    { passive: true }
  );
}

function updateHeroGlassOptics(dt) {
  const frame = dom.heroGlassFrame;
  const leftWing = dom.heroStageLeft;
  const rightWing = dom.heroStageRight;

  if (state.reducedMotion || !state.desktopHover) {
    if (frame) {
      frame.style.setProperty('--tilt-x', '0deg');
      frame.style.setProperty('--tilt-y', '0deg');
      frame.style.setProperty('--glare-x', '50%');
      frame.style.setProperty('--glare-y', '50%');
    }
    if (leftWing) leftWing.style.translate = '0px 0px';
    if (rightWing) rightWing.style.translate = '0px 0px';
    return;
  }

  const f = 1 - Math.exp(-7.5 * dt);
  if (frame) {
    state.heroTiltX = lerp(state.heroTiltX, state.heroTargetTiltX, f);
    state.heroTiltY = lerp(state.heroTiltY, state.heroTargetTiltY, f);
    state.heroGlareX = lerp(state.heroGlareX, state.heroTargetGlareX, f);
    state.heroGlareY = lerp(state.heroGlareY, state.heroTargetGlareY, f);

    frame.style.setProperty('--tilt-x', `${state.heroTiltX.toFixed(2)}deg`);
    frame.style.setProperty('--tilt-y', `${state.heroTiltY.toFixed(2)}deg`);
    frame.style.setProperty('--glare-x', `${state.heroGlareX.toFixed(1)}%`);
    frame.style.setProperty('--glare-y', `${state.heroGlareY.toFixed(1)}%`);
  }

  if (leftWing || rightWing) {
    const wf = 1 - Math.exp(-6.5 * dt);
    state.stageWingX = lerp(state.stageWingX, state.stageTargetWingX, wf);
    state.stageWingY = lerp(state.stageWingY, state.stageTargetWingY, wf);
    const tx = `${state.stageWingX.toFixed(2)}px`;
    const ty = `${state.stageWingY.toFixed(2)}px`;
    // Uses independent CSS translate so any CSS transform: scale(...) on blurred wings stays untouched
    if (leftWing) leftWing.style.translate = `${tx} ${ty}`;
    if (rightWing) rightWing.style.translate = `${tx} ${ty}`;
  }
}

/* ==========================================================================
   MODULE 3B: Blur Reveal, Act 02 Core Mode, Act 03 Clarity & Act 05 Gallery
   ========================================================================== */

let revealObserver = null;

function triggerRevealEl(el) {
  if (!el || el.classList.contains('is-revealed')) return;
  const delay = state.reducedMotion ? 0 : clamp(Number(el.dataset.revealDelay || 0), 0, 500);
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

  revealVisibleElements();
  window.setTimeout(revealVisibleElements, 160);
  window.addEventListener('scroll', revealVisibleElements, { passive: true });
}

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
    btn.addEventListener('click', () => setCoreMode(btn.dataset.coreMode));
  }
  const initial = dom.acts['02']?.getAttribute('data-active-core') || 'vault';
  setCoreMode(initial);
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
    const clarity = clamp(1 - Math.max(0, dist - 0.16) * 1.05, 0.28, 1);
    line.style.setProperty('--line-clarity', clarity.toFixed(3));
  }
}

function updateAct05RibbonParallax() {
  const m5 = metrics.acts['05'];
  if (!m5) return;

  const vh = state.vh;
  const prog = clamp(
    (state.smoothY + vh * 0.5 - m5.center) / ((m5.height + vh) * 0.5),
    -1.2,
    1.2
  );
  const scale = state.reducedMotion ? 0 : state.vw <= 900 ? 0.28 : 1;
  const speeds = [-84, 72, -96];

  for (let i = 0; i < 3; i++) {
    const col = dom.ribbonCols[i];
    if (!col) continue;
    const offset = prog * speeds[i] * scale;
    col.style.setProperty('--ribbon-y', `${offset.toFixed(1)}px`);
  }
}

/* ==========================================================================
   MODULE 4: Act 04 Sticky 4-Step Warm Workflow Stage + SVG Ring + Compare
   ========================================================================== */

function applyActiveStep(step) {
  const n = clamp(Math.round(Number(step) || 1), 1, 4);
  const changed = state.activeStep !== n;
  state.activeStep = n;

  if (dom.acts['04']) {
    dom.acts['04'].setAttribute('data-active-step', String(n));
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
  for (const el of dom.act04StepScoped) {
    const match = Number(el.dataset.step) === n;
    el.classList.toggle('is-active', match);
  }
  for (const copy of dom.act04StepCopies) {
    const match = Number(copy.dataset.stepCopy) === n;
    copy.classList.toggle('is-active', match);
  }
  return changed;
}

function jumpToStep(step) {
  const n = clamp(Math.round(Number(step) || 1), 1, 4);
  applyActiveStep(n);

  const act04 = dom.acts['04'];
  const m4 = metrics.acts['04'];
  if (!act04 || !m4) return;

  if (state.vw > 900 && m4.height > state.vh * 1.4) {
    const travel = Math.max(1, m4.height - state.vh);
    const ratios = [0.06, 0.33, 0.60, 0.88];
    const targetTop = m4.top + travel * ratios[n - 1];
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

function updateAct04Scroll() {
  const m4 = metrics.acts['04'];
  if (!m4) return;

  const isDesktopSticky = state.vw > 900 && m4.height > state.vh * 1.4;
  if (!isDesktopSticky) {
    if (dom.stepHud) {
      dom.stepHud.classList.remove('is-visible');
    }
    return;
  }

  const travel = Math.max(1, m4.height - state.vh);
  const rawP = (state.smoothY - m4.top) / travel;
  const inAct04 =
    state.smoothY >= m4.top - state.vh * 0.22 &&
    state.smoothY <= m4.top + travel + state.vh * 0.22;

  if (dom.stepHud) {
    dom.stepHud.classList.toggle('is-visible', inAct04);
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
  const spans = Array.from(el.children).filter((c) => c.tagName === 'SPAN');
  const textSpan = spans.findLast
    ? spans.findLast(
        (s) => s.textContent.trim().length > 0 && s.getAttribute('aria-hidden') !== 'true'
      )
    : [...spans]
        .reverse()
        .find((s) => s.textContent.trim().length > 0 && s.getAttribute('aria-hidden') !== 'true');
  if (textSpan) {
    textSpan.textContent = text;
    return;
  }
  const textNodes = Array.from(el.childNodes).filter(
    (n) => n.nodeType === Node.TEXT_NODE && n.textContent.trim().length > 0
  );
  if (el.children.length > 0 && textNodes.length > 0) {
    textNodes[textNodes.length - 1].textContent = ` ${text}`;
    return;
  }
  el.textContent = text;
}

function initAct04Controls() {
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

  // Step 4 Interactive Warm Before/After Compare Slider
  if (dom.compareBox) {
    const initVal = Number(
      dom.compareHandle?.getAttribute('aria-valuenow') ||
        dom.compareBox.getAttribute('aria-valuenow') ||
        56
    );
    setCompareSplit(Number.isFinite(initVal) ? initVal : 56);

    const updateFromClientX = (clientX) => {
      const rect = dom.compareBox.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((clientX - rect.left) / rect.width) * 100;
      setCompareSplit(pct);
    };

    dom.compareBox.addEventListener('pointerdown', (e) => {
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

  // Light Coral Red Ring Toggle (#FF453A)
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
        state.compareRingVisible ? '红圈提示：显示' : '红圈提示：隐藏'
      );
    });
  }

  // Local 2K / 4K Offline Upscale Pill Toggle
  if (dom.compareUpscalePill) {
    dom.compareUpscalePill.addEventListener('click', () => {
      state.upscaleMode = state.upscaleMode === '2k' ? '4k' : '2k';
      const is4k = state.upscaleMode === '4k';
      const label = is4k ? '4K (4096px) · 本机离线超分' : '2K (2048px) · 本机离线超分';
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
  if (state.activeAct === '04' && (state.activeStep === 4 || state.vw <= 900)) {
    const split = 56 + Math.sin(time * 0.95) * 12;
    setCompareSplit(split);
  }
}

/* ==========================================================================
   MODULE 5: Act 06 5 Giant Capabilities + 2D Damped Spring Optical Preview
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
  scale: 0.95,
  activeRow: null,
};

function computeClampedPreviewPos(clientX, clientY) {
  const el = dom.featureFloatPreview;
  const pw = (el && el.offsetWidth) || 350;
  const ph = (el && el.offsetHeight) || 240;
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

function initAct06Features() {
  if (dom.featureRows.length === 0) return;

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

      if (!featureSpring.visible) {
        featureSpring.x = tx;
        featureSpring.y = ty + 12;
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
      if (e.target.closest('.feature-inline-drawer [data-lightbox-src]')) {
        return;
      }

      if (state.desktopHover) {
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

    if (trigger) {
      trigger.addEventListener('keydown', (e) => {
        if ((e.key === 'Enter' || e.key === ' ') && !state.desktopHover) {
          e.preventDefault();
          row.click();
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

function updateAct06SpringPreview(dt) {
  const el = dom.featureFloatPreview;
  if (!el || !state.desktopHover) return;
  if (!featureSpring.visible && featureSpring.scale < 0.955) return;

  const dt60 = Math.min(dt * 60, 2.5);
  const stiffness = 0.13;
  const damping = 0.74;

  if (state.reducedMotion) {
    featureSpring.x = featureSpring.tx;
    featureSpring.y = featureSpring.ty;
    featureSpring.vx = 0;
    featureSpring.vy = 0;
    featureSpring.rot = 0;
    featureSpring.scale = featureSpring.visible ? 1 : 0.95;
  } else {
    featureSpring.vx =
      (featureSpring.vx + (featureSpring.tx - featureSpring.x) * stiffness * dt60) *
      Math.pow(damping, dt60);
    featureSpring.vy =
      (featureSpring.vy + (featureSpring.ty - featureSpring.y) * stiffness * dt60) *
      Math.pow(damping, dt60);
    featureSpring.x += featureSpring.vx * dt60;
    featureSpring.y += featureSpring.vy * dt60;

    const targetRot = clamp(featureSpring.vx * 0.14, -3.2, 3.2);
    featureSpring.rot = lerp(featureSpring.rot, targetRot, 1 - Math.exp(-11 * dt));
    featureSpring.scale = lerp(
      featureSpring.scale,
      featureSpring.visible ? 1 : 0.95,
      1 - Math.exp(-13 * dt)
    );
  }

  el.style.transform = `translate3d(${featureSpring.x.toFixed(1)}px, ${featureSpring.y.toFixed(1)}px, 0) rotate(${featureSpring.rot.toFixed(2)}deg) scale(${featureSpring.scale.toFixed(3)})`;
}

/* ==========================================================================
   MODULE 6: Act 07 Minimal Warm Dark-Glass 3-Tab Foundation + 3 Micro-Demos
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

  window.requestAnimationFrame(measureLayout);
}

function initAct07SpecPanel() {
  for (const tab of dom.specTabs) {
    tab.addEventListener('click', () => setSpecTab(tab.dataset.specTab));
  }

  if (dom.specTabsWrap && dom.specTabs.length > 0) {
    dom.specTabsWrap.addEventListener('keydown', (e) => {
      const idx = dom.specTabs.findIndex((t) => t.dataset.specTab === state.specTab);
      if (idx < 0) return;
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (idx + 1) % dom.specTabs.length;
      else if (e.key === 'ArrowLeft')
        nextIdx = (idx - 1 + dom.specTabs.length) % dom.specTabs.length;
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
    dom.specTabs.find(
      (t) => t.classList.contains('is-active') || t.getAttribute('aria-selected') === 'true'
    )?.dataset.specTab || 'cli';
  setSpecTab(initialTab);

  // Demo A: One-Click CLI Connect 3-Step Pipeline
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
      setElementLabelSafely(btn, '正在演练接入过程…');

      for (const item of items) {
        item.classList.remove('is-active', 'is-running', 'is-done');
      }

      const schedule = state.reducedMotion ? [0, 80, 160, 240] : [40, 680, 1460, 2180];

      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[0]) items[0].classList.add('is-active', 'is-running');
        }, schedule[0])
      );

      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[0]) {
            items[0].classList.remove('is-running');
            items[0].classList.add('is-done');
          }
          if (items[1]) items[1].classList.add('is-active', 'is-running');
        }, schedule[1])
      );

      demoTimers.cli.push(
        window.setTimeout(() => {
          if (items[1]) {
            items[1].classList.remove('is-running');
            items[1].classList.add('is-done');
          }
          if (items[2]) items[2].classList.add('is-active', 'is-running');
        }, schedule[2])
      );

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
          setElementLabelSafely(btn, '✓ 已走完接入过程 · 点我再看一遍');
        }, schedule[3])
      );
    });
  }

  // Demo B: Cloud Pull New Skills + Local Allowlist Verification
  if (dom.btnSkillHotSync && dom.skillHotSyncStatus) {
    dom.btnSkillHotSync.addEventListener('click', () => {
      clearTimerList(demoTimers.hotsync);
      const btn = dom.btnSkillHotSync;
      const status = dom.skillHotSyncStatus;

      btn.classList.remove('is-done');
      btn.classList.add('is-running');
      status.classList.remove('is-done');
      status.classList.add('is-running');
      status.textContent = '正在从云端拉取最新技能清单（不用更新软件）…';

      const t1 = state.reducedMotion ? 80 : 520;
      const t2 = state.reducedMotion ? 160 : 1180;

      demoTimers.hotsync.push(
        window.setTimeout(() => {
          status.textContent = '正在核对本地安全白名单与文件指纹…';
        }, t1)
      );

      demoTimers.hotsync.push(
        window.setTimeout(() => {
          btn.classList.remove('is-running');
          btn.classList.add('is-done');
          status.classList.remove('is-running');
          status.classList.add('is-done');
          status.textContent = '✓ 核对通过，最新技能清单已同步到本地（免更新软件）';
        }, t2)
      );
    });
  }

  // Demo C: Auto-Download Heavy Dependencies + SHA-256 + Local Cache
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

      const duration = state.reducedMotion ? 180 : 2100;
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
          stage.textContent = `正在自动下载本机 4K 超分组件 (~46MB)… ${pct}%`;
        } else if (pct < 82) {
          stage.textContent = `正在校验文件完整性并自动解压… ${pct}%`;
        } else if (pct < 100) {
          stage.textContent = `正在准备本机显卡加速缓存… ${pct}%`;
        } else {
          stage.textContent = '✓ 依赖已装好并缓存到本地，以后永远离线可用';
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
    dom.lightboxImg.alt = caption || 'Anvel 高清画面预览';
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
  if (dom.menuToggle) {
    dom.menuToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      setMenuOpen(!state.menuOpen);
    });
  }

  document.addEventListener('click', (e) => {
    if (state.menuOpen) {
      const insideMenu =
        (dom.menuDropdown && dom.menuDropdown.contains(e.target)) ||
        (dom.menuToggle && dom.menuToggle.contains(e.target));
      if (!insideMenu) {
        setMenuOpen(false);
      }
    }

    const storyTrigger = e.target.closest('[data-open-story]');
    if (storyTrigger) {
      e.preventDefault();
      openStory();
      return;
    }

    const lbTrigger = e.target.closest('[data-lightbox-src]');
    if (lbTrigger && !lbTrigger.classList.contains('feature-row')) {
      // Do not hijack interactive buttons inside the hero frame
      if (e.target.closest('a, button') && e.target.closest('a, button') !== lbTrigger) {
        return;
      }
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

  if (dom.backTop) {
    dom.backTop.addEventListener('click', () => {
      window.scrollTo({ top: 0, behavior: state.reducedMotion ? 'auto' : 'smooth' });
    });
  }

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
   Unified Single-RAF Main Loop & Global Listeners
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

  // Native scroll spring damping (zero wheel hijack; snap on large anchor jumps)
  state.scrollY = window.scrollY || window.pageYOffset || 0;
  if (
    state.reducedMotion ||
    Math.abs(state.scrollY - state.smoothY) < 0.25 ||
    Math.abs(state.scrollY - state.smoothY) > state.vh * 1.1
  ) {
    state.smoothY = state.scrollY;
  } else {
    state.smoothY = lerp(state.smoothY, state.scrollY, 1 - Math.exp(-12 * dt));
  }

  state.activeAct = determineActiveAct(state.smoothY);

  updateScrollChrome();
  updateHeroGlassOptics(dt);
  updateAct03ManifestoClarity();
  updateAct04Scroll();
  updateCompareIdleCruise(state.elapsed);
  updateAct05RibbonParallax();
  updateAct06SpringPreview(dt);

  const shouldDrawOrbs = updateOrbChoreography(dt, state.elapsed);
  renderOrbs(state.elapsed, shouldDrawOrbs);

  state.rafId = requestAnimationFrame(tick);
}

function startLoop() {
  if (state.rafId || document.hidden) return;
  if (state.reducedMotion) {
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
  updateHeroGlassOptics(0.016);
  updateAct03ManifestoClarity();
  updateAct04Scroll();
  updateAct05RibbonParallax();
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
  const api = {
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
        specTab: state.specTab,
        menuOpen: state.menuOpen,
        storyOpen: state.storyOpen,
        lightboxOpen: state.lightboxOpen,
        act02Presence: Number(state.act02Presence.toFixed(3)),
        act08Presence: Number(state.act08Presence.toFixed(3)),
        orbsCount: orbs.length,
        spritesLoaded: state.spritesLoaded,
        spritesTotal: ORB_ASSET_PATHS.length,
      };
    },
    skipPreloader,
    setCoreMode,
    jumpToStep,
    setStep3Mode,
    setSpecTab,
    openStory,
    openLightbox,
    closeModals,
    setCompareSplit,
  };
  window.ANVEL_ENGINE = api;
  window.__ANVEL_ENGINE__ = api;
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
  initAct01Hero();
  initAct02CoreToggle();
  initAct04Controls();
  initAct06Features();
  initAct07SpecPanel();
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
