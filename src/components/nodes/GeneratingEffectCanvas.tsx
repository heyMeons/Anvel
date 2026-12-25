import { useEffect, useRef } from 'react';

/**
 * Exact WebGL 1/2 port of the configured MetalForge `spike-purple` shader:
 * effect=spike-purple, anim=wave, animSpeed=3, animAmount=2, animSpread=1.5,
 * waveFreq=2.55, lightSway=1, glowPulse=0, light=(0,1), intensity=1,
 * mound1Blur=50 (#3B1FE0), mound2Blur=25 (#8A6BFF), bgColor=#040406,
 * dotStyle=dots, dotLayer=overlay, dotSpacing=12, dotSize=0.8, dotAmt=0.45,
 * dotMotion=twinkle, dotSpeed=0.8, dotDepth=0.85, dotColor=#FFFFFF.
 */
const VERT_SRC = `
attribute vec2 a_pos;
void main() {
  gl_Position = vec4(a_pos, 0.0, 1.0);
}
`;

const FRAG_SRC = `
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;

const float GREFX = 150.0;
const float GREFY = 150.0;
const float GK = 2.104;
const float GPAR1 = 8.0;
const float GPAR2 = 14.0;
const float GAW_BACK = 0.62;
const float GAMP_WAVE = 11.0;
const float GTAU = 6.28318530718;
const float GQN1 = 0.9;
const float GQN2 = 1.8;
const float GQW0 = 0.36633;
const float GQW1 = 0.24434;
const float GQW2 = 0.07249;

// Configured MetalForge parameters
const float U_ANIM_SPEED = 3.0;
const float U_ANIM_AMOUNT = 2.0;
const float U_ANIM_SPREAD = 1.5;
const float U_WAVE_FREQ = 2.55;
const float U_LIGHT_SWAY = 1.0;
const float U_INTENSITY = 1.0;
const float U_MOUND1_BLUR = 50.0;
const float U_MOUND2_BLUR = 25.0;
const vec2  U_LIGHT = vec2(0.0, 1.0);

const float U_DOT_SPACING = 12.0;
const float U_DOT_SIZE = 0.8;
const float U_DOT_AMT = 0.45;
const float U_DOT_SPEED = 0.8;
const float U_DOT_DEPTH = 0.85;

const vec3 U_BG_COLOR     = vec3(0.01568627, 0.01568627, 0.02352941); // #040406
const vec3 U_MOUND1_COLOR = vec3(0.23137255, 0.12156863, 0.87843137); // #3B1FE0
const vec3 U_MOUND2_COLOR = vec3(0.54117647, 0.41960784, 1.0);        // #8A6BFF
const vec3 U_DOT_COLOR    = vec3(1.0, 1.0, 1.0);                      // #FFFFFF

float gCoverage(float d, float sigma) {
  float s = max(sigma, 0.0001);
  return 1.0 - smoothstep(-GK * s, GK * s, d);
}

vec3 gOver(vec3 dst, vec3 src, float a) {
  return mix(dst, src, clamp(a, 0.0, 1.0));
}

vec2 gParallax(vec2 ldir, float k) {
  return (ldir - vec2(0.0, 1.0)) * k;
}

float gAnimWeight(int layerIdx) {
  float w = (layerIdx == 0) ? GAW_BACK : 1.0;
  return mix(1.0, w, clamp(U_ANIM_SPREAD, 0.0, 2.0));
}

vec2 gAnimOffset(int layerIdx, float x, float tt) {
  float d = (layerIdx == 0) ? 1.0 : 0.0;
  float w = gAnimWeight(layerIdx) * U_ANIM_AMOUNT;
  float rate = 1.0 - 0.22 * d;
  float ph = d * 0.9;
  float k = GTAU * U_WAVE_FREQ / (2.0 * GREFX);
  return vec2(0.0, GAMP_WAVE * w * sin(k * x - tt * 1.1 * rate + ph));
}

vec2 gLightDir(float tt) {
  float s = 0.5 * U_LIGHT_SWAY;
  return (U_LIGHT - vec2(0.5)) * 2.0 + vec2(sin(tt * 0.31), sin(tt * 0.23)) * s;
}

float gDotHash(vec2 cell, float salt) {
  return fract(sin(dot(cell + vec2(salt), vec2(127.1, 311.7))) * 43758.5453123);
}

float mfRidgeSegY(float x, vec2 p0, vec2 p1, vec2 p2, vec2 p3) {
  float xa = p3.x - 3.0 * p2.x + 3.0 * p1.x - p0.x;
  float xb = 3.0 * p2.x - 6.0 * p1.x + 3.0 * p0.x;
  float xc = 3.0 * p1.x - 3.0 * p0.x;
  float t = clamp((x - p0.x) / max(p3.x - p0.x, 0.0001), 0.0, 1.0);
  for (int i = 0; i < 4; i++) {
    float f = ((xa * t + xb) * t + xc) * t + p0.x - x;
    float df = (3.0 * xa * t + 2.0 * xb) * t + xc;
    t = clamp(t - f / max(df, 0.0001), 0.0, 1.0);
  }
  float ya = p3.y - 3.0 * p2.y + 3.0 * p1.y - p0.y;
  float yb = 3.0 * p2.y - 6.0 * p1.y + 3.0 * p0.y;
  float yc = 3.0 * p1.y - 3.0 * p0.y;
  return ((ya * t + yb) * t + yc) * t + p0.y;
}

float mfSpkPurple1Y(float x) {
  float cx = clamp(x, -60.0, 360.0);
  if (cx < 150.0) {
    return mfRidgeSegY(cx, vec2(-60.0, 304.0), vec2(26.0, 288.0), vec2(104.0, 122.0), vec2(150.0, 122.0));
  }
  return mfRidgeSegY(cx, vec2(150.0, 122.0), vec2(196.0, 122.0), vec2(274.0, 288.0), vec2(360.0, 304.0));
}

float mfSpkPurple2Y(float x) {
  float cx = clamp(x, -60.0, 360.0);
  if (cx < 150.0) {
    return mfRidgeSegY(cx, vec2(-60.0, 306.0), vec2(34.0, 298.0), vec2(110.0, 168.0), vec2(150.0, 168.0));
  }
  return mfRidgeSegY(cx, vec2(150.0, 168.0), vec2(190.0, 168.0), vec2(266.0, 298.0), vec2(360.0, 306.0));
}

float gMoundAt(int layerIdx, float x, float py, float sigma, float sy, float tt) {
  vec2 o = gAnimOffset(layerIdx, x, tt);
  float ry = (layerIdx == 0) ? mfSpkPurple1Y(x + o.x) : mfSpkPurple2Y(x + o.x);
  return gCoverage((ry + o.y - py) * sy, sigma);
}

float gMoundCoverage(vec2 p, int layerIdx, float sigma, float sx, float sy, float tt) {
  float sdx = sigma / max(sx, 0.0001);
  float n1 = GQN1 * sdx;
  float n2 = GQN2 * sdx;
  return GQW0 * gMoundAt(layerIdx, p.x, p.y, sigma, sy, tt)
       + GQW1 * (gMoundAt(layerIdx, p.x + n1, p.y, sigma, sy, tt)
               + gMoundAt(layerIdx, p.x - n1, p.y, sigma, sy, tt))
       + GQW2 * (gMoundAt(layerIdx, p.x + n2, p.y, sigma, sy, tt)
               + gMoundAt(layerIdx, p.x - n2, p.y, sigma, sy, tt));
}

float gDots(vec2 dotDp, float t, float aa) {
  vec2 cell = floor(dotDp / U_DOT_SPACING);
  vec2 off = dotDp - (cell + vec2(0.5)) * U_DOT_SPACING;
  float cov = 1.0 - smoothstep(U_DOT_SIZE - aa, U_DOT_SIZE + aa, length(off));
  if (cov <= 0.0) return 0.0;
  float jitter = 0.5 + gDotHash(cell, 0.0) * 1.3;
  float phase = gDotHash(cell, 61.7) * GTAU;
  float wv = sin(t * U_DOT_SPEED * jitter + phase);
  float pulse = pow(max(0.0, wv), 1.6);
  float level = 1.0 - U_DOT_DEPTH * (1.0 - pulse);
  return cov * clamp(level, 0.0, 1.0);
}

void main() {
  vec2 res = max(u_resolution, vec2(1.0));
  vec2 cuv = vec2(gl_FragCoord.x / res.x, 1.0 - gl_FragCoord.y / res.y);
  vec2 halfExt = 0.5 * res;
  float sx = max(halfExt.x / GREFX, 0.0001);
  float sy = max(halfExt.y / GREFY, 0.0001);
  float gs = max(min(sx, sy), 0.0001);

  float tt = u_time * U_ANIM_SPEED;
  vec2 ldir = gLightDir(tt);
  vec2 dp = cuv * vec2(2.0 * GREFX, 2.0 * GREFY);

  vec3 col = U_BG_COLOR;
  vec2 o1 = gParallax(ldir, GPAR1);
  col = gOver(col, U_MOUND1_COLOR, gMoundCoverage(dp - o1, 0, U_MOUND1_BLUR * gs, sx, sy, tt) * U_INTENSITY);

  vec2 o2 = gParallax(ldir, GPAR2);
  col = gOver(col, U_MOUND2_COLOR, gMoundCoverage(dp - o2, 1, U_MOUND2_BLUR * gs, sx, sy, tt) * U_INTENSITY);

  // Uniform circular twinkling dots regardless of card aspect ratio
  vec2 dotDp = vec2(gl_FragCoord.x, res.y - gl_FragCoord.y) / gs;
  float aaDot = max(0.35, 0.8 / gs);
  col = gOver(col, U_DOT_COLOR, gDots(dotDp, u_time, aaDot) * U_DOT_AMT);

  // Subtle top-edge sheen matching MetalForge hairline highlight without adding an inner box border
  float topEdge = (1.0 - smoothstep(0.0, max(1.5 / res.y, 0.004), cuv.y)) * 0.14;
  col = gOver(col, vec3(1.0), topEdge);

  // 8-bit dither to prevent gradient banding
  float dth = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(col + vec3(dth), 0.0, 1.0), 1.0);
}
`;

function compileShader(gl: WebGLRenderingContext, type: number, source: string): WebGLShader | null {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

export function GeneratingEffectCanvas() {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
      powerPreference: 'default',
    });

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    let rafId = 0;
    let destroyed = false;
    let resizeObserver: ResizeObserver | null = null;

    if (!gl) {
      // Lightweight 2D canvas fallback when WebGL is unavailable
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const sync2dSize = () => {
        const rect = canvas.getBoundingClientRect();
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const w = Math.max(2, Math.round(rect.width * dpr));
        const h = Math.max(2, Math.round(rect.height * dpr));
        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }
      };

      const startMs = performance.now();
      const render2d = (now: number) => {
        if (destroyed) return;
        const t = reducedMotion ? 1.8 : (now - startMs) / 1000;
        const w = canvas.width;
        const h = canvas.height;
        ctx.fillStyle = '#040406';
        ctx.fillRect(0, 0, w, h);

        const swayX = Math.sin(t * 0.93) * w * 0.12;
        const swayY = Math.sin(t * 2.4) * h * 0.05;

        const g1 = ctx.createRadialGradient(w * 0.5 + swayX, h * 0.92 + swayY, w * 0.04, w * 0.5 + swayX, h * 0.92 + swayY, Math.max(w, h) * 0.72);
        g1.addColorStop(0, 'rgba(59, 31, 224, 0.95)');
        g1.addColorStop(0.55, 'rgba(59, 31, 224, 0.36)');
        g1.addColorStop(1, 'rgba(59, 31, 224, 0)');
        ctx.fillStyle = g1;
        ctx.fillRect(0, 0, w, h);

        const g2 = ctx.createRadialGradient(w * 0.5 + swayX * 1.4, h * 0.98 + swayY * 1.2, w * 0.02, w * 0.5 + swayX * 1.4, h * 0.98 + swayY * 1.2, Math.max(w, h) * 0.54);
        g2.addColorStop(0, 'rgba(138, 107, 255, 0.95)');
        g2.addColorStop(0.55, 'rgba(138, 107, 255, 0.4)');
        g2.addColorStop(1, 'rgba(138, 107, 255, 0)');
        ctx.fillStyle = g2;
        ctx.fillRect(0, 0, w, h);

        const step = Math.max(12, Math.round(Math.min(w, h) / 25));
        for (let y = step * 0.5; y < h; y += step) {
          for (let x = step * 0.5; x < w; x += step) {
            const hash = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
            const frac = hash - Math.floor(hash);
            const pulse = Math.pow(Math.max(0, Math.sin(t * 0.8 * (0.5 + frac * 1.3) + frac * 6.28318)), 1.6);
            const alpha = 0.45 * (1 - 0.85 * (1 - pulse));
            ctx.fillStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
            ctx.fillRect(x, y, Math.max(1.2, step * 0.08), Math.max(1.2, step * 0.08));
          }
        }

        if (!reducedMotion && !document.hidden) {
          rafId = requestAnimationFrame(render2d);
        }
      };

      sync2dSize();
      if (typeof ResizeObserver !== 'undefined') {
        resizeObserver = new ResizeObserver(() => {
          sync2dSize();
          if (reducedMotion) render2d(performance.now());
        });
        resizeObserver.observe(canvas);
      }
      const onVis2d = () => {
        if (!document.hidden && !reducedMotion && !destroyed) {
          cancelAnimationFrame(rafId);
          rafId = requestAnimationFrame(render2d);
        }
      };
      document.addEventListener('visibilitychange', onVis2d);
      rafId = requestAnimationFrame(render2d);
      return () => {
        destroyed = true;
        cancelAnimationFrame(rafId);
        resizeObserver?.disconnect();
        document.removeEventListener('visibilitychange', onVis2d);
      };
    }

    const vert = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const frag = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vert || !frag) {
      if (vert) gl.deleteShader(vert);
      if (frag) gl.deleteShader(frag);
      return;
    }

    const program = gl.createProgram();
    if (!program) {
      gl.deleteShader(vert);
      gl.deleteShader(frag);
      return;
    }
    gl.attachShader(program, vert);
    gl.attachShader(program, frag);
    gl.linkProgram(program);
    gl.deleteShader(vert);
    gl.deleteShader(frag);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return;
    }

    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      gl.STATIC_DRAW
    );

    const posLoc = gl.getAttribLocation(program, 'a_pos');
    const resLoc = gl.getUniformLocation(program, 'u_resolution');
    const timeLoc = gl.getUniformLocation(program, 'u_time');

    gl.useProgram(program);
    gl.enableVertexAttribArray(posLoc);
    gl.vertexAttribPointer(posLoc, 2, gl.FLOAT, false, 0, 0);

    const syncSize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.max(2, Math.round(rect.width * dpr));
      const h = Math.max(2, Math.round(rect.height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, canvas.width, canvas.height);
    };

    // Start at a balanced phase so frame 1 already shows a vivid purple wave peak
    const initialPhase = 1.6;
    let startMs = performance.now();
    let elapsedPaused = 0;

    const drawFrame = (sec: number) => {
      if (destroyed) return;
      gl.uniform2f(resLoc, canvas.width, canvas.height);
      gl.uniform1f(timeLoc, sec);
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    const tick = (now: number) => {
      if (destroyed || document.hidden) return;
      const sec = initialPhase + elapsedPaused + (now - startMs) / 1000;
      drawFrame(sec);
      if (!reducedMotion) {
        rafId = requestAnimationFrame(tick);
      }
    };

    syncSize();
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => {
        syncSize();
        if (reducedMotion) drawFrame(initialPhase);
      });
      resizeObserver.observe(canvas);
    }

    const onVisibilityChange = () => {
      if (destroyed || reducedMotion) return;
      if (document.hidden) {
        elapsedPaused += (performance.now() - startMs) / 1000;
        cancelAnimationFrame(rafId);
      } else {
        startMs = performance.now();
        cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(tick);
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    if (reducedMotion) {
      drawFrame(initialPhase);
    } else {
      rafId = requestAnimationFrame(tick);
    }

    return () => {
      destroyed = true;
      cancelAnimationFrame(rafId);
      resizeObserver?.disconnect();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      gl.deleteBuffer(buffer);
      gl.deleteProgram(program);
      gl.getExtension('WEBGL_LOSE_CONTEXT')?.loseContext();
    };
  }, []);

  return <canvas ref={canvasRef} className="nc-busy-canvas" aria-hidden="true" />;
}
