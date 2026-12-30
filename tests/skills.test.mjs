import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import {
  AnalysisRunner,
  buildPersonDetectionInstruction,
  createVisionProxyImage,
  downgradeToFastModel,
  parsePersonDetectionOutput,
} from '../server/analysis.mjs';
import { resolveGenerateInputs, resolvePromptChain, validateEdge } from '../server/dag.mjs';
import { startDesktopServer } from '../server/desktop-server.mjs';
import { hydrateCanvasUrls } from '../server/graph-mutations.mjs';
import { JobRunner } from '../server/job-runner.mjs';
import {
  analyzeImageSignal,
  computeUpscalePlan,
  detectBlackOrCollapsedOutput,
  ensureRealEsrganRuntime,
  extractZipBufferToDir,
  getInstalledRealEsrganRuntime,
  parseVulkanDevices,
  rankVulkanDevices,
  resetRuntimeStateForTests,
  resizeRgbaLanczos3,
  runLocalSuperResolution,
} from '../server/local-upscaler.mjs';
import {
  decodeImageFile,
  decodePng,
  encodeImageFile,
  encodePng,
} from '../server/pixel-codec.mjs';
import {
  compositeAnnotationStrokesRgba,
  compositeTargetedRegionsRgba,
  demazeRgbaImage,
  fixBananaColorDriftRgba,
  lockColorAndCleanArtifactsRgba,
  renderTargetedReplaceMaskRgba,
} from '../server/pixel-repair.mjs';
import {
  MATERIAL_REGEN_PERSON_CLAUSE,
  MATERIAL_REGEN_PRODUCT_CLAUSE,
  MATERIAL_REGEN_STYLE_LOCK_CLAUSE,
  buildMaterialRegenAnalysisInstruction,
  buildPromptSkillDirectives,
  buildReversePromptInstruction,
  compileMaterialRegenPrompt,
  discoverSkillCatalog,
  formatExpressionAxesDirective,
  parseMaterialRegenAnalysis,
  parseReversePromptOutput,
  refreshSkillCatalogFromRemote,
  resetSkillRegistryCacheForTests,
} from '../server/skills.mjs';
import { BoardStorage } from '../server/storage.mjs';

function makeTempDir(prefix = 'meon-skill-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function safeRmDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  } catch {
    // ignore Windows transient locks
  }
}

/**
 * Build a clean RGBA test scene (smooth warm skin/terracotta gradient + crisp geometric box)
 * plus an isotropic 5-7px GPT-like labyrinth/maze noisy variant.
 */
function buildIsotropicMazePair(width = 128, height = 128) {
  const clean = new Uint8Array(width * height * 4);
  const noisy = new Uint8Array(width * height * 4);

  // 8 isotropic mid-band wave orientations (period ~5.5-6.5 px => r ≈ 0.32 * Nyquist)
  const waves = Array.from({ length: 8 }, (_, k) => {
    const theta = (Math.PI * k) / 8 + 0.13;
    const freq = (2 * Math.PI) / (5.4 + (k % 3) * 0.55);
    const phase = k * 1.71;
    return { kx: Math.cos(theta) * freq, ky: Math.sin(theta) * freq, phase };
  });

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const inBox = x >= 44 && x <= 84 && y >= 44 && y <= 84;
      const baseR = inBox ? 70 : Math.round(165 + 24 * Math.sin(x / 36));
      const baseG = inBox ? 110 : Math.round(140 + 18 * Math.cos(y / 38));
      const baseB = inBox ? 165 : Math.round(122 + 14 * Math.sin((x + y) / 48));

      clean[idx] = baseR;
      clean[idx + 1] = baseG;
      clean[idx + 2] = baseB;
      clean[idx + 3] = 255;

      let maze = 0;
      for (const w of waves) {
        maze += Math.sin(w.kx * x + w.ky * y + w.phase);
      }
      const delta = Math.round(maze * 3.8);
      noisy[idx] = Math.max(0, Math.min(255, baseR + delta));
      noisy[idx + 1] = Math.max(0, Math.min(255, baseG + delta));
      noisy[idx + 2] = Math.max(0, Math.min(255, baseB + delta));
      noisy[idx + 3] = 255;
    }
  }
  return { clean, noisy, width, height };
}

test('pure-JS pixel-codec round-trips PNG (RGB & RGBA) and JPEG with zero native addons', () => {
  const tmpDir = makeTempDir('meon-codec-');
  try {
    const w = 32;
    const h = 24;
    const rgba = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        rgba[i] = (x * 7) & 255;
        rgba[i + 1] = (y * 9) & 255;
        rgba[i + 2] = 180;
        rgba[i + 3] = x < 8 ? 160 : 255;
      }
    }
    const pngBuf = encodePng(rgba, w, h);
    const decodedPng = decodePng(pngBuf);
    assert.equal(decodedPng.width, w);
    assert.equal(decodedPng.height, h);
    assert.deepEqual(decodedPng.data, rgba, 'PNG RGBA round-trip must be bit-exact');

    const jpgPath = path.join(tmpDir, 'sample.jpg');
    encodeImageFile(jpgPath, { data: rgba, width: w, height: h, format: 'jpeg' });
    const decodedJpg = decodeImageFile(jpgPath);
    assert.equal(decodedJpg.format, 'jpeg');
    assert.equal(decodedJpg.width, w);
    assert.equal(decodedJpg.height, h);
    assert.equal(decodedJpg.data.length, w * h * 4);
  } finally {
    safeRmDir(tmpDir);
  }
});

test('pure-JS demazeRgbaImage removes isotropic GPT maze noise with zero chroma drift and crisp edges', () => {
  const { clean, noisy, width, height } = buildIsotropicMazePair(128, 128);
  // Test natural automatic detection (force: false) to prove the spectral isotropy detector fires accurately
  const res = demazeRgbaImage(noisy, width, height, { strength: 75, force: false });

  assert.equal(res.metrics.method, 'builtin-spectral-js');
  assert.match(res.metrics.action, /demaze/);
  assert.ok(
    res.metrics.edge_preservation >= 0.88,
    `expected crisp edges >= 0.88, got ${res.metrics.edge_preservation}`
  );
  if (
    typeof res.metrics.maze_bump_before === 'number' &&
    typeof res.metrics.maze_bump_after === 'number'
  ) {
    assert.ok(
      res.metrics.maze_bump_after < res.metrics.maze_bump_before,
      `expected maze bump to drop: ${res.metrics.maze_bump_before} -> ${res.metrics.maze_bump_after}`
    );
  }

  let errBefore = 0;
  let errAfter = 0;
  let maxChromaDrift = 0;
  for (let i = 0; i < width * height; i += 1) {
    const p = i * 4;
    const yC = 0.2126 * clean[p] + 0.7152 * clean[p + 1] + 0.0722 * clean[p + 2];
    const yN = 0.2126 * noisy[p] + 0.7152 * noisy[p + 1] + 0.0722 * noisy[p + 2];
    const yO = 0.2126 * res.data[p] + 0.7152 * res.data[p + 1] + 0.0722 * res.data[p + 2];
    errBefore += Math.abs(yN - yC);
    errAfter += Math.abs(yO - yC);

    // Check color channels stay locked (R-G and G-B preserved within rounding +/-1)
    const rgBefore = noisy[p] - noisy[p + 1];
    const rgAfter = res.data[p] - res.data[p + 1];
    const gbBefore = noisy[p + 1] - noisy[p + 2];
    const gbAfter = res.data[p + 1] - res.data[p + 2];
    maxChromaDrift = Math.max(
      maxChromaDrift,
      Math.abs(rgAfter - rgBefore),
      Math.abs(gbAfter - gbBefore)
    );
  }
  const maeBefore = errBefore / (width * height);
  const maeAfter = errAfter / (width * height);
  assert.ok(
    maeAfter < maeBefore * 0.65,
    `expected luminance MAE to drop strongly: ${maeBefore.toFixed(2)} -> ${maeAfter.toFixed(2)}`
  );
  assert.ok(
    maxChromaDrift <= 3,
    `expected near-zero chroma drift (<=3 rounding/guided chroma denoise), got ${maxChromaDrift}`
  );
});

test('lockColorAndCleanArtifactsRgba mathematically locks original filter/tone/black-floor, restores resolution, and cleans shadow grain', () => {
  const W = 128;
  const H = 128;
  const orig = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) {
    for (let x = 0; x < W; x += 1) {
      const p = (y * W + x) * 4;
      const inSubject = x >= 44 && x <= 84 && y >= 40 && y <= 88;
      // Cool desaturated matte film tone (lifted black floor ~34, cool gray-blue shadows)
      orig[p] = inSubject ? 158 : Math.round(32 + (x / W) * 14);
      orig[p + 1] = inSubject ? 162 : Math.round(35 + (x / W) * 14);
      orig[p + 2] = inSubject ? 168 : Math.round(40 + (x / W) * 14);
      orig[p + 3] = 255;
    }
  }

  // Simulate a drifted, downscaled, shadow-crushed, noisy Stage-2 generative output (96x96)
  const gw = 96;
  const gh = 96;
  const gen = new Uint8Array(gw * gh * 4);
  for (let y = 0; y < gh; y += 1) {
    for (let x = 0; x < gw; x += 1) {
      const p = (y * gw + x) * 4;
      const inSubject = x >= 33 && x <= 63 && y >= 30 && y <= 66;
      const grain = Math.round(4 * Math.sin(x * 1.9 + y * 2.3) + 3 * Math.cos(x * 2.7 - y * 1.6));
      // Warmed skin (+18 R, -14 B) & crushed blacks (-10) + shadow grain
      gen[p] = Math.max(0, Math.min(255, (inSubject ? 176 : 22 + Math.round((x / gw) * 14)) + grain));
      gen[p + 1] = Math.max(0, Math.min(255, (inSubject ? 160 : 24 + Math.round((x / gw) * 14)) + grain));
      gen[p + 2] = Math.max(0, Math.min(255, (inSubject ? 150 : 25 + Math.round((x / gw) * 14)) + grain));
      gen[p + 3] = 255;
    }
  }

  const res = lockColorAndCleanArtifactsRgba(
    { data: orig, width: W, height: H },
    { data: gen, width: gw, height: gh },
    { strength: 75 }
  );

  assert.equal(res.width, W, 'must restore exact original width');
  assert.equal(res.height, H, 'must restore exact original height');
  assert.equal(res.metrics.method, 'builtin-hybrid-lock-js');
  assert.ok(
    res.metrics.rgb_mean_drift < 0.8,
    `expected locked global RGB drift < 0.8, got ${res.metrics.rgb_mean_drift}`
  );
  assert.ok(
    res.metrics.shadow_drift < 0.8,
    `expected locked lifted-black shadow drift < 0.8, got ${res.metrics.shadow_drift}`
  );

  // Subject pixel must stay cool (B > R), NOT warm peach!
  const subjIdx = (64 * W + 64) * 4;
  assert.ok(
    res.data[subjIdx + 2] > res.data[subjIdx],
    `expected cool tone B > R preserved, got RGB=[${res.data[subjIdx]},${res.data[subjIdx + 1]},${res.data[subjIdx + 2]}]`
  );
});

test('pure-JS fixBananaColorDriftRgba neutralizes magenta pink cast while preserving intentional recolors', () => {
  const width = 96;
  const height = 96;
  const base = new Uint8Array(width * height * 4);
  const edit = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const g = Math.round(90 + (x / width) * 90);
      base[p] = g;
      base[p + 1] = g;
      base[p + 2] = g;
      base[p + 3] = 255;

      // Intentional recolored blue patch in bottom-right corner
      if (x >= 68 && y >= 68) {
        edit[p] = 52;
        edit[p + 1] = 112;
        edit[p + 2] = 220;
        edit[p + 3] = 255;
      } else {
        // Global Banana magenta/pink drift (+R, -G, +B)
        edit[p] = Math.min(255, g + 16);
        edit[p + 1] = Math.max(0, g - 10);
        edit[p + 2] = Math.min(255, g + 7);
        edit[p + 3] = 255;
      }
    }
  }

  const res = fixBananaColorDriftRgba(
    { data: base, width, height },
    { data: edit, width, height },
    { colorStrength: 100, forceColor: false }
  );

  assert.equal(res.metrics.method, 'builtin-lab-js');
  assert.equal(res.metrics.action, 'color-matched');
  assert.ok(res.metrics.da_shift > 3, `expected positive +a* magenta shift, got ${res.metrics.da_shift}`);
  assert.ok(
    res.metrics.deltaE00_after < res.metrics.deltaE00_before * 0.35,
    `expected deltaE00 to shrink sharply: ${res.metrics.deltaE00_before} -> ${res.metrics.deltaE00_after}`
  );

  // Neutral center pixel should be restored close to gray (R - G near 0)
  const centerIdx = (48 * width + 48) * 4;
  const pinkBefore = edit[centerIdx] - edit[centerIdx + 1];
  const pinkAfter = Math.abs(res.data[centerIdx] - res.data[centerIdx + 1]);
  assert.ok(
    pinkAfter < pinkBefore * 0.25,
    `expected neutral pink cast ${pinkBefore} -> ${pinkAfter}`
  );

  // Intentionally recolored blue corner should stay strongly blue (B >> R)
  const blueIdx = (80 * width + 80) * 4;
  assert.ok(
    res.data[blueIdx + 2] - res.data[blueIdx] > 100,
    'expected intentional blue recolor to remain distinctly blue'
  );
});

test('Skill node DAG validation enforces one-way outward connection ONLY to generate nodes', () => {
  const nodes = [
    { id: 'sk1', type: 'skill', position: { x: 0, y: 0 }, data: { skillId: 'gpt-demaze-local', skillName: 'GPT 迷宫纹去噪', mode: 'local-script', params: {} } },
    { id: 'g1', type: 'generate', position: { x: 400, y: 0 }, data: { title: '图1', versions: [], activeVersionId: null } },
    { id: 'p1', type: 'prompt', position: { x: 0, y: 200 }, data: { title: '提示词', text: 'hello' } },
    { id: 'c1', type: 'concat', position: { x: 200, y: 200 }, data: { title: '合并' } },
  ];

  // Valid: skill -> generate (any-in)
  assert.equal(
    validateEdge(nodes, [], { source: 'sk1', sourceHandle: 'skill-out', target: 'g1', targetHandle: 'any-in' }).valid,
    true
  );

  // Invalid: anything -> skill (skill cannot receive incoming edges)
  const intoSkill = validateEdge(nodes, [], {
    source: 'g1',
    sourceHandle: 'image-out',
    target: 'sk1',
    targetHandle: 'any-in',
  });
  assert.equal(intoSkill.valid, false);
  assert.match(intoSkill.reason || '', /只能向外连接/);

  // Invalid: skill -> prompt / concat
  assert.equal(
    validateEdge(nodes, [], { source: 'sk1', sourceHandle: 'skill-out', target: 'p1', targetHandle: 'prompt-in' }).valid,
    false
  );
  assert.equal(
    validateEdge(nodes, [], { source: 'sk1', sourceHandle: 'skill-out', target: 'c1', targetHandle: 'prompt-in' }).valid,
    false
  );

  // Invalid: skill -> replacement slot handle on generate
  assert.equal(
    validateEdge(nodes, [], { source: 'sk1', sourceHandle: 'skill-out', target: 'g1', targetHandle: 'slot-in-character' }).valid,
    false
  );
});

test('resolveGenerateInputs captures attachedSkills and in-place active image even for CLI-generated versions', () => {
  const nodes = [
    {
      id: 'sk1',
      type: 'skill',
      position: { x: 40, y: 40 },
      data: {
        skillId: 'gpt-clean-redraw',
        skillName: 'GPT 去噪洗图',
        mode: 'prompt',
        params: { detailLevel: '1', preferCrossModel: true },
      },
    },
    {
      id: 'g1',
      type: 'generate',
      position: { x: 420, y: 40 },
      data: {
        title: 'GPT 出图',
        versions: [
          { id: 'v1', assetId: 'img-v1.png', file: 'img-v1.png', url: 'http://127.0.0.1:9000/v1', provider: 'codex-cli', model: 'gpt-6.1-terra', promptSnapshot: 'cat' },
          { id: 'v2', assetId: 'img-v2.png', file: 'img-v2.png', url: 'http://127.0.0.1:9000/v2', provider: 'antigravity-cli', model: 'nano-banana', promptSnapshot: 'cat edit' },
        ],
        activeVersionId: 'v2',
        extraPrompt: '',
      },
    },
  ];
  const edges = [{ id: 'e1', source: 'sk1', sourceHandle: 'skill-out', target: 'g1', targetHandle: 'any-in' }];

  const resolved = resolveGenerateInputs(nodes, edges, 'g1', (aid) => ({
    assetId: aid,
    file: aid,
    filePath: `/fake/${aid}`,
    url: `http://127.0.0.1:9999/asset/${aid}`,
  }));

  assert.equal(resolved.attachedSkills.length, 1);
  assert.equal(resolved.attachedSkills[0].skillId, 'gpt-clean-redraw');
  assert.equal(resolved.inPlaceSource?.assetId, 'img-v2.png');
  assert.equal(resolved.inPlaceSource?.versionId, 'v2');
  assert.equal(resolved.baseAnchorSource?.assetId, 'img-v1.png');
  assert.equal(resolved.referenceImages.length, 1);
  assert.equal(resolved.referenceImages[0].assetId, 'img-v2.png');

  const d1 = buildPromptSkillDirectives({ id: 'gpt-clean-redraw', name: 'GPT 去噪洗图' }, { detailLevel: '1', preferCrossModel: true }, 'keep logo');
  assert.match(d1.prompt, /detail_level 1/);
  assert.match(d1.prompt, /keep logo/);
  assert.match(d1.negativePrompt, /maze noise/);
  assert.equal(d1.preferCrossModel, true);

  const hydrated = hydrateCanvasUrls(
    {
      nodes: [
        {
          id: 'g1',
          type: 'generate',
          position: { x: 0, y: 0 },
          data: {
            versions: [
              {
                id: 'v2',
                assetId: 'out.png',
                file: 'out.png',
                url: 'http://127.0.0.1:1111/old-out',
                skillMeta: {
                  skillId: 'gpt-demaze-local',
                  skillName: 'GPT 迷宫纹去噪',
                  skillMode: 'local-script',
                  sourceAssetId: 'src.png',
                  sourceFile: 'src.png',
                  sourceUrl: 'http://127.0.0.1:1111/old-src',
                },
              },
            ],
          },
        },
      ],
      edges: [],
    },
    (ref) => `http://127.0.0.1:2222/a?file=${ref}`
  );
  assert.equal(hydrated.nodes[0].data.versions[0].url, 'http://127.0.0.1:2222/a?file=out.png');
  assert.equal(
    hydrated.nodes[0].data.versions[0].skillMeta.sourceUrl,
    'http://127.0.0.1:2222/a?file=src.png'
  );
});

test('discoverSkillCatalog returns ONLY curated built-in Skills and never auto-scans local directories', () => {
  const tmpDir = makeTempDir('meon-skill-scan-');
  const prevEnv = process.env.MEON_SKILLS_DIR;
  try {
    const customDir = path.join(tmpDir, 'skills', 'demo-polish');
    fs.mkdirSync(customDir, { recursive: true });
    fs.writeFileSync(
      path.join(customDir, 'SKILL.md'),
      `---\nname: Demo Film Polish\ndescription: Should NOT be auto-imported\n---\n\n# Demo Film Polish\n`,
      'utf8'
    );
    process.env.MEON_SKILLS_DIR = path.join(tmpDir, 'skills');

    const catalog = discoverSkillCatalog({ cachePath: path.join(tmpDir, 'empty-cache.json') });
    assert.equal(catalog.skills.length, 9, 'must expose ONLY the 9 curated built-in skills');
    for (const s of catalog.skills) {
      assert.equal(s.source, 'builtin');
      assert.equal(s.installed, true);
      assert.equal(s.installHint, null);
      assert.ok(
        s.description.length <= 60,
        `builtin skill "${s.id}" description must stay concise (<=60 chars, got ${s.description.length})`
      );
      assert.ok(
        Array.isArray(s.tags) && s.tags.length <= 2,
        `builtin skill "${s.id}" must keep at most 2 concise tags (got ${s.tags?.length})`
      );
    }
    assert.ok(catalog.skills.some((s) => s.id === 'material-regen-denoise' && s.mode === 'analyze-then-generate'));
    assert.ok(catalog.skills.some((s) => s.id === 'expression-adjust' && s.supportsPersonSlot === true));
    assert.ok(
      catalog.skills.some((s) => s.id === 'hd-upscale' && s.category === 'repair' && s.mode === 'local-script')
    );
    assert.ok(catalog.skills.some((s) => s.id === 'character-turnaround' && s.category === 'enhance'));
    assert.ok(
      catalog.skills.some((s) => s.id === 'remove-background' && s.category === 'enhance')
    );
    assert.ok(
      catalog.skills.some(
        (s) => s.id === 'reverse-prompt' && s.mode === 'image-to-prompt' && s.category === 'enhance'
      )
    );
    assert.equal(
      catalog.skills.some((s) => s.id.startsWith('local:') || s.name === 'Demo Film Polish'),
      false,
      'must never auto-scan or inject local SKILL.md files'
    );

    const hdCatalogItem = catalog.skills.find((s) => s.id === 'hd-upscale');
    assert.equal(hdCatalogItem.mode, 'local-script');
    assert.ok(hdCatalogItem.paramsSchema.some((p) => p.key === 'targetRes'));
    assert.ok(hdCatalogItem.paramsSchema.some((p) => p.key === 'model'));

    const turnDir = buildPromptSkillDirectives(
      catalog.skills.find((s) => s.id === 'character-turnaround'),
      { bgStyle: 'white', poseStyle: 'a-pose' },
      ''
    );
    assert.match(turnDir.prompt, /三视图/);
    assert.match(turnDir.prompt, /A-Pose/);
    assert.match(turnDir.prompt, /纯白色/);

    const rmBgDir = buildPromptSkillDirectives(
      catalog.skills.find((s) => s.id === 'remove-background'),
      { bgStyle: 'dark', keepShadow: 'soft' },
      ''
    );
    assert.match(rmBgDir.prompt, /抠出 @图1/);
    assert.match(rmBgDir.prompt, /深炭灰/);
    assert.match(rmBgDir.prompt, /接地接触阴影/);
  } finally {
    if (prevEnv === undefined) delete process.env.MEON_SKILLS_DIR;
    else process.env.MEON_SKILLS_DIR = prevEnv;
    safeRmDir(tmpDir);
  }
});

test('JobRunner executes zero-dep built-in GPT demaze AND Banana color-fix with zero CLI & zero external Python', async () => {
  const tmpDir = makeTempDir('meon-skill-run-');
  const prevEnv = process.env.MEON_SKILLS_DIR;
  try {
    process.env.MEON_SKILLS_DIR = path.join(tmpDir, 'empty-skills');
    const storage = new BoardStorage(tmpDir);
    const { clean, noisy, width, height } = buildIsotropicMazePair(96, 96);

    const noisyFile = path.join(tmpDir, 'noisy-gpt.png');
    fs.writeFileSync(noisyFile, encodePng(noisy, width, height));
    const importedNoisy = storage.importAssetFromFile(noisyFile, {
      filename: 'noisy-gpt.png',
      source: 'codex-cli',
      bucket: 'outputs',
    });

    // Also prepare a base + pink-shifted version for Banana color-fix test
    const pink = new Uint8Array(clean.length);
    for (let i = 0; i < width * height; i += 1) {
      const p = i * 4;
      pink[p] = Math.min(255, clean[p] + 15);
      pink[p + 1] = Math.max(0, clean[p + 1] - 9);
      pink[p + 2] = Math.min(255, clean[p + 2] + 6);
      pink[p + 3] = 255;
    }
    const baseFile = path.join(tmpDir, 'base.png');
    const pinkFile = path.join(tmpDir, 'pink.png');
    fs.writeFileSync(baseFile, encodePng(clean, width, height));
    fs.writeFileSync(pinkFile, encodePng(pink, width, height));
    const importedBase = storage.importAssetFromFile(baseFile, {
      filename: 'base.png',
      source: 'upload',
      bucket: 'inputs',
    });
    const importedPink = storage.importAssetFromFile(pinkFile, {
      filename: 'pink.png',
      source: 'antigravity-cli',
      bucket: 'outputs',
    });

    const formatUrl = (ref) => `http://127.0.0.1:43210/api/board/asset?file=${encodeURIComponent(ref)}`;
    storage.saveCanvas({
      id: 'board-skill',
      name: 'Skill Zero-Dep Test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [
        {
          id: 'sk1',
          type: 'skill',
          position: { x: 40, y: 40 },
          data: {
            title: 'GPT 迷宫纹去噪',
            skillId: 'gpt-demaze-local',
            skillName: 'GPT 迷宫纹去噪',
            mode: 'local-script',
            category: 'repair',
            params: { strength: 65, force: true },
          },
        },
        {
          id: 'g1',
          type: 'generate',
          position: { x: 400, y: 40 },
          data: {
            title: 'GPT 原图节点',
            provider: 'codex-cli',
            model: 'gpt-6.1-terra',
            aspectRatio: 'auto',
            extraPrompt: '',
            versions: [
              {
                id: 'ver-orig',
                assetId: importedNoisy.assetId,
                file: importedNoisy.file,
                url: formatUrl(importedNoisy.assetId),
                createdAt: new Date().toISOString(),
                provider: 'codex-cli',
                model: 'gpt-6.1-terra',
                promptSnapshot: 'velvet sofa',
              },
            ],
            activeVersionId: 'ver-orig',
          },
        },
        {
          id: 'sk2',
          type: 'skill',
          position: { x: 40, y: 360 },
          data: {
            title: 'Banana 偏粉校色',
            skillId: 'banana-color-fix',
            skillName: 'Banana 偏粉校色',
            mode: 'local-script',
            category: 'repair',
            params: { colorStrength: 100, forceColor: false },
          },
        },
        {
          id: 'g2',
          type: 'generate',
          position: { x: 400, y: 360 },
          data: {
            title: 'Banana 偏粉节点',
            provider: 'antigravity-cli',
            model: 'nano-banana',
            aspectRatio: 'auto',
            extraPrompt: '',
            versions: [
              {
                id: 'ver-b1',
                assetId: importedBase.assetId,
                file: importedBase.file,
                url: formatUrl(importedBase.assetId),
                createdAt: new Date().toISOString(),
                provider: 'upload',
                model: 'upload',
              },
              {
                id: 'ver-b2',
                assetId: importedPink.assetId,
                file: importedPink.file,
                url: formatUrl(importedPink.assetId),
                createdAt: new Date().toISOString(),
                provider: 'antigravity-cli',
                model: 'nano-banana',
              },
            ],
            activeVersionId: 'ver-b2',
          },
        },
      ],
      edges: [
        { id: 'e-skill-1', source: 'sk1', sourceHandle: 'skill-out', target: 'g1', targetHandle: 'any-in' },
        { id: 'e-skill-2', source: 'sk2', sourceHandle: 'skill-out', target: 'g2', targetHandle: 'any-in' },
      ],
    });

    const runner = new JobRunner({
      storage,
      broadcast: () => {},
      formatAssetUrl: formatUrl,
      // Explicitly pass empty CLI catalog to prove zero CLI + zero Python works out-of-the-box!
      getCatalog: () => [],
    });

    const { jobs } = await runner.runNodes(['g1', 'g2']);
    assert.equal(jobs.length, 2);

    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const done = jobs.every((j) => {
        const rec = storage.getJob(j.id);
        return rec && (rec.status === 'succeeded' || rec.status === 'failed');
      });
      if (done) break;
      await new Promise((r) => setTimeout(r, 80));
    }

    for (const j of jobs) {
      const rec = storage.getJob(j.id);
      assert.equal(rec?.status, 'succeeded', `job ${j.nodeId} failed: ${rec?.error}`);
    }

    const updatedCanvas = storage.loadCanvas();
    const g1 = updatedCanvas.nodes.find((n) => n.id === 'g1');
    assert.equal(g1.data.versions.length, 2);
    const vDemaze = g1.data.versions[1];
    assert.equal(g1.data.activeVersionId, vDemaze.id);
    assert.equal(vDemaze.skillMeta?.skillId, 'gpt-demaze-local');
    assert.equal(vDemaze.skillMeta?.sourceVersionId, 'ver-orig');
    assert.equal(vDemaze.skillMeta?.sourceUrl, formatUrl(importedNoisy.assetId));
    assert.equal(vDemaze.skillMeta?.metrics?.method, 'builtin-spectral-js');

    const g2 = updatedCanvas.nodes.find((n) => n.id === 'g2');
    assert.equal(g2.data.versions.length, 3);
    const vColor = g2.data.versions[2];
    assert.equal(g2.data.activeVersionId, vColor.id);
    assert.equal(vColor.skillMeta?.skillId, 'banana-color-fix');
    assert.equal(vColor.skillMeta?.sourceVersionId, 'ver-b2');
    assert.equal(vColor.skillMeta?.sourceUrl, formatUrl(importedPink.assetId));
    assert.equal(vColor.skillMeta?.metrics?.method, 'builtin-lab-js');
    assert.equal(vColor.skillMeta?.metrics?.action, 'color-matched');
  } finally {
    if (prevEnv === undefined) delete process.env.MEON_SKILLS_DIR;
    else process.env.MEON_SKILLS_DIR = prevEnv;
    safeRmDir(tmpDir);
  }
});

test('material-regen-denoise enforces filter/style/lighting lock, verbatim clauses, and runs 2-stage analyze->generate in JobRunner', async () => {
  const instr = buildMaterialRegenAnalysisInstruction('/tmp/sample.png', { subjectMode: 'auto' });
  assert.match(instr, /全场景结构与氛围参数解析/);
  assert.match(instr, /严禁把原图氛围洗普通/);
  assert.match(instr, /ChatGPT\/GPT/);

  const rawJson = JSON.stringify({
    category: 'mixed',
    hasPerson: true,
    hasProduct: true,
    subjectDescription: '一位手持琥珀色玻璃香水瓶的年轻女性，保留原有侧脸轮廓与复古妆容',
    materialTexture: '自然弹性皮肤、细腻毛孔与清晰发丝，无瑕疵通透玻璃瓶身与细腻拉丝金属瓶盖',
    environmentBackground: '延续原图霓虹青橙暗调胶片背景与柔和散景光斑，完全清除 GPT 迷宫纹噪点',
    lightingAtmosphere: '忠实保留原图青橙戏剧侧逆光、高对比暗调光影与边缘色光氛围',
    cameraAndTone: '延续原图复古胶片滤镜色调与低饱和青绿阴影，画面通透锐利',
    positivePrompt:
      '一位手持琥珀色玻璃香水瓶的年轻女性，自然弹性皮肤与清晰发丝，通透玻璃瓶身与金属拉丝瓶盖，保留原图霓虹青橙暗调背景与散景光斑，忠实延续戏剧侧逆光与复古胶片滤镜色调',
  });
  const parsed = parseMaterialRegenAnalysis(`思考结束\n${rawJson}`);
  assert.equal(parsed?.category, 'mixed');
  assert.equal(parsed?.hasPerson, true);
  assert.equal(parsed?.hasProduct, true);

  const compiled = compileMaterialRegenPrompt(parsed, { subjectMode: 'auto', preferCrossModel: true }, '保持左耳耳环细节');
  assert.ok(compiled.prompt.includes(MATERIAL_REGEN_STYLE_LOCK_CLAUSE));
  assert.ok(compiled.prompt.includes(MATERIAL_REGEN_PERSON_CLAUSE));
  assert.ok(compiled.prompt.includes(MATERIAL_REGEN_PRODUCT_CLAUSE));
  assert.ok(compiled.prompt.includes('保持左耳耳环细节'));
  assert.match(compiled.prompt, /maze noise/i);
  assert.match(compiled.negativePrompt, /flattened neutral studio lighting/i);

  // Portrait-only override excludes product clause; product-only override excludes person clause
  const portraitOnly = compileMaterialRegenPrompt(parsed, { subjectMode: 'portrait' });
  assert.equal(portraitOnly.includePerson, true);
  assert.equal(portraitOnly.includeProduct, false);
  assert.equal(portraitOnly.prompt.includes(MATERIAL_REGEN_PRODUCT_CLAUSE), false);

  const productOnly = compileMaterialRegenPrompt(parsed, { subjectMode: 'product' });
  assert.equal(productOnly.includePerson, false);
  assert.equal(productOnly.includeProduct, true);
  assert.equal(productOnly.prompt.includes(MATERIAL_REGEN_PERSON_CLAUSE), false);

  // End-to-end 2-stage JobRunner verification
  const tmpDir = makeTempDir('meon-skill-2stage-');
  try {
    const storage = new BoardStorage(tmpDir);
    const { noisy, clean, width, height } = buildIsotropicMazePair(64, 64);
    const srcFile = path.join(tmpDir, 'moody-gpt.png');
    const outFile = path.join(tmpDir, 'repaired-output.png');
    fs.writeFileSync(srcFile, encodePng(noisy, width, height));
    fs.writeFileSync(outFile, encodePng(clean, width, height));
    const imported = storage.importAssetFromFile(srcFile, {
      filename: 'moody-gpt.png',
      source: 'codex-cli',
      bucket: 'outputs',
    });

    const formatUrl = (ref) => `http://127.0.0.1:43210/api/board/asset?file=${encodeURIComponent(ref)}`;
    storage.saveCanvas({
      id: 'board-2stage',
      name: '2Stage Test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [
        {
          id: 'sk-mat',
          type: 'skill',
          position: { x: 40, y: 40 },
          data: {
            title: '材质重生去噪',
            skillId: 'material-regen-denoise',
            skillName: '材质重生去噪',
            mode: 'analyze-then-generate',
            category: 'repair',
            params: { subjectMode: 'auto', preferCrossModel: true },
          },
        },
        {
          id: 'g-moody',
          type: 'generate',
          position: { x: 400, y: 40 },
          data: {
            title: '氛围人像',
            provider: 'codex-cli',
            model: 'gpt-6.1-terra',
            aspectRatio: 'auto',
            extraPrompt: '',
            versions: [
              {
                id: 'v-moody-1',
                assetId: imported.assetId,
                file: imported.file,
                url: formatUrl(imported.assetId),
                createdAt: new Date().toISOString(),
                provider: 'codex-cli',
                model: 'gpt-6.1-terra',
                promptSnapshot: 'cyberpunk portrait',
              },
            ],
            activeVersionId: 'v-moody-1',
          },
        },
      ],
      edges: [
        { id: 'e-mat', source: 'sk-mat', sourceHandle: 'skill-out', target: 'g-moody', targetHandle: 'any-in' },
      ],
    });

    const stagesCalled = [];
    let stage2Payload = null;
    const fakeCatalog = [
      {
        id: 'antigravity-cli',
        name: 'Antigravity CLI',
        shortName: 'AGY',
        connected: true,
        installed: true,
        binaryPath: '/fake/agy',
        capabilities: { imageGen: true, analysis: true, chat: true },
        models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }],
      },
      {
        id: 'codex-cli',
        name: 'Codex CLI',
        shortName: 'Codex',
        connected: true,
        installed: true,
        binaryPath: '/fake/codex',
        capabilities: { imageGen: true, analysis: true, chat: true },
        models: [{ id: 'gpt-6.1-terra', label: 'GPT 6.1' }],
      },
    ];

    const runner = new JobRunner({
      storage,
      broadcast: () => {},
      formatAssetUrl: formatUrl,
      getCatalog: () => fakeCatalog,
      runVision: async (opts) => {
        stagesCalled.push('stage1:vision');
        assert.ok(opts.imagePath.endsWith(path.basename(imported.file)));
        const parsedRes = opts.parseResult(rawJson);
        assert.ok(parsedRes);
        return { result: parsedRes, engine: 'AGY', providerId: 'antigravity-cli', model: 'gemini-3-pro' };
      },
      runProvider: async (providerId, opts) => {
        stagesCalled.push(`stage2:img2img:${providerId}`);
        stage2Payload = opts;
        return { filePath: outFile, modelLabel: 'Nano Banana', rawOutput: 'OK' };
      },
    });

    const { jobs } = await runner.runNodes(['g-moody']);
    assert.equal(jobs.length, 1);

    const deadline = Date.now() + 10_000;
    let finalJob = storage.getJob(jobs[0].id);
    while (
      Date.now() < deadline &&
      finalJob &&
      finalJob.status !== 'succeeded' &&
      finalJob.status !== 'failed'
    ) {
      await new Promise((r) => setTimeout(r, 40));
      finalJob = storage.getJob(jobs[0].id);
    }

    assert.equal(finalJob?.status, 'succeeded', `expected succeeded, got ${finalJob?.status}: ${finalJob?.error}`);
    // Verify Stage 1 ran before Stage 2 AND cross-model switched from codex-cli -> antigravity-cli!
    assert.deepEqual(stagesCalled, ['stage1:vision', 'stage2:img2img:antigravity-cli']);
    assert.ok(stage2Payload.prompt.includes(MATERIAL_REGEN_STYLE_LOCK_CLAUSE));
    assert.ok(stage2Payload.prompt.includes(MATERIAL_REGEN_PERSON_CLAUSE));
    assert.ok(stage2Payload.prompt.includes(MATERIAL_REGEN_PRODUCT_CLAUSE));
    assert.equal(stage2Payload.referenceImages.length, 1);
    assert.equal(stage2Payload.referenceImages[0].assetId, imported.assetId);

    const updatedCanvas = storage.loadCanvas();
    const gNode = updatedCanvas.nodes.find((n) => n.id === 'g-moody');
    assert.equal(gNode.data.versions.length, 2);
    const v2 = gNode.data.versions[1];
    assert.equal(v2.skillMeta?.skillId, 'material-regen-denoise');
    assert.equal(v2.skillMeta?.sourceUrl, formatUrl(imported.assetId));
    assert.equal(v2.promptSnapshot, stage2Payload.prompt);
    assert.equal(v2.skillMeta?.generatedPrompt, stage2Payload.prompt);
    assert.equal(v2.skillMeta?.analysisEngine, 'AGY');
    assert.equal(v2.skillMeta?.metrics?.method, 'builtin-hybrid-lock-js');
    assert.equal(v2.skillMeta?.metrics?.restored_size, `${width}x${height}`);
    assert.ok(v2.assetId.endsWith('.png'), 'Stage-3 color-locked output must be saved as lossless PNG');
    assert.ok(v2.skillMeta?.metrics?.rgb_mean_drift < 1.2);
  } finally {
    safeRmDir(tmpDir);
  }
});

test('multi-person detection parser, coordinate clamping, multi-slot DAG ordering, and subjectDetection URL rehydration', () => {
  const instr = buildPersonDetectionInstruction('/tmp/two-people.png');
  assert.match(instr, /subjects/);
  assert.match(instr, /faceBbox/);

  // Test both 0..1 and 0..1000 coordinate normalization
  const raw = JSON.stringify({
    subjects: [
      {
        label: '上方光环男子',
        region: '画面上方居中',
        bbox: { x: 0.34, y: 0.04, w: 0.32, h: 0.34 },
        faceBbox: { x: 0.42, y: 0.06, w: 0.15, h: 0.14 },
      },
      {
        label: '前景黑衣牧师',
        region: '画面下方前景',
        bbox: { x: 160, y: 320, w: 680, h: 670 },
        faceBbox: { x: 410, y: 330, w: 240, h: 220 },
      },
    ],
  });
  const parsed = parsePersonDetectionOutput(`分析结果：\n${raw}`);
  assert.equal(parsed?.subjects.length, 2);
  assert.equal(parsed.subjects[0].handleId, 'slot-in-character-1');
  assert.equal(parsed.subjects[1].handleId, 'slot-in-character-2');
  assert.equal(parsed.subjects[1].bbox.x, 0.16);
  assert.equal(parsed.subjects[1].faceBbox.y, 0.33);

  // Verify multi-slot DAG ordering follows declared `inputSlots` order deterministically
  const nodes = [
    { id: 'src', type: 'image', position: { x: 0, y: 0 }, data: { title: '原双人图', assetId: 'orig.png' } },
    { id: 'rep2', type: 'image', position: { x: 0, y: 200 }, data: { title: '替换人2', assetId: 'p2.png' } },
    { id: 'rep1', type: 'image', position: { x: 0, y: 500 }, data: { title: '替换人1', assetId: 'p1.png' } },
    {
      id: 'gen',
      type: 'generate',
      position: { x: 420, y: 0 },
      data: {
        title: '替换人物',
        extraPrompt: 'replace both',
        versions: [],
        activeVersionId: null,
        inputSlots: [
          { kind: 'replace-character', handleId: 'slot-in-character-1', label: '上方光环男子', hint: '' },
          { kind: 'replace-character', handleId: 'slot-in-character-2', label: '前景黑衣牧师', hint: '' },
        ],
        subjectDetection: {
          status: 'done',
          sourceAssetId: 'orig.png',
          sourceUrl: 'http://127.0.0.1:1111/old',
          subjects: parsed.subjects,
        },
      },
    },
  ];
  const edges = [
    { id: 'e-base', source: 'src', sourceHandle: 'image-out', target: 'gen', targetHandle: 'any-in' },
    // Intentionally wire slot-2 BEFORE slot-1 (and rep2 at higher Y than rep1) to verify slot order wins!
    { id: 'e-s2', source: 'rep2', sourceHandle: 'image-out', target: 'gen', targetHandle: 'slot-in-character-2' },
    { id: 'e-s1', source: 'rep1', sourceHandle: 'image-out', target: 'gen', targetHandle: 'slot-in-character-1' },
  ];
  const resolved = resolveGenerateInputs(nodes, edges, 'gen', (aid) => ({
    assetId: aid,
    file: aid,
    filePath: `/fake/${aid}`,
    url: `http://127.0.0.1:9999/${aid}`,
  }));
  assert.equal(resolved.referenceImages.length, 3);
  assert.equal(resolved.referenceImages[0].assetId, 'orig.png');
  assert.equal(resolved.referenceImages[1].assetId, 'p1.png');
  assert.equal(resolved.referenceImages[1].role, '上方光环男子');
  assert.equal(resolved.referenceImages[2].assetId, 'p2.png');
  assert.equal(resolved.referenceImages[2].role, '前景黑衣牧师');

  // Verify hydrateCanvasUrls re-hydrates subjectDetection.sourceUrl across port changes
  const hydrated = hydrateCanvasUrls({ nodes, edges }, (ref) => `http://127.0.0.1:3333/a?f=${ref}`);
  assert.equal(
    hydrated.nodes.find((n) => n.id === 'gen').data.subjectDetection.sourceUrl,
    'http://127.0.0.1:3333/a?f=orig.png'
  );

  // Verify fast-path helpers: 512px proxy downscaler & automatic -xhigh/-high -> -low downgrade
  assert.equal(
    downgradeToFastModel(
      {
        models: [
          { id: 'gemini-helium-xhigh' },
          { id: 'gemini-helium-low' },
          { id: 'gemini-4-hydrogen-low' },
        ],
      },
      'gemini-helium-xhigh'
    ),
    'gemini-helium-low'
  );
  const tmpProxyDir = makeTempDir('meon-vision-proxy-');
  try {
    const big = new Uint8Array(960 * 640 * 4);
    big.fill(120);
    const bigPath = path.join(tmpProxyDir, 'big.png');
    fs.writeFileSync(bigPath, encodePng(big, 960, 640));
    const proxyPath = createVisionProxyImage(bigPath, tmpProxyDir, 512);
    assert.ok(proxyPath.endsWith('.jpg'));
    const dec = decodeImageFile(proxyPath);
    assert.equal(Math.max(dec.width, dec.height), 512);
    assert.equal(dec.width, 512);
    assert.equal(dec.height, 341);
  } finally {
    safeRmDir(tmpProxyDir);
  }
});

/**
 * Helper: build a 5-person synthetic group photo (500x260) with distinct textured background
 * and 5 horizontally arrayed characters, each with unique body/face RGB signatures.
 */
function buildFivePersonScene() {
  const width = 500;
  const height = 260;
  const subjects = [0, 1, 2, 3, 4].map((i) => {
    const cx = 50 + i * 100;
    return {
      id: `person-${i + 1}`,
      index: i + 1,
      handleId: `slot-in-character-${i + 1}`,
      label: `人物${i + 1}`,
      region: `画面第 ${i + 1} 位`,
      bbox: { x: (cx - 38) / width, y: 0.12, w: 76 / width, h: 0.80 },
      faceBbox: { x: (cx - 20) / width, y: 0.16, w: 40 / width, h: 0.24 },
      bodyColor: [40 + i * 40, 80 + ((i * 53) % 140), 190 - i * 32],
      faceColor: [215 - i * 18, 170 - i * 12, 130 + i * 20],
    };
  });

  const paintScene = (overrideFaces = null, overrideBodies = null) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        // Rich architectural background gradient + subtle stripes so NCC alignment is well-conditioned
        data[p] = Math.round(35 + (x / width) * 55 + 12 * Math.sin(x / 18));
        data[p + 1] = Math.round(45 + (y / height) * 60 + 10 * Math.cos(y / 14));
        data[p + 2] = Math.round(62 + ((x + y) / (width + height)) * 45);
        data[p + 3] = 255;
      }
    }
    for (const s of subjects) {
      const bx1 = Math.round(s.bbox.x * width);
      const by1 = Math.round(s.bbox.y * height);
      const bx2 = Math.round((s.bbox.x + s.bbox.w) * width);
      const by2 = Math.round((s.bbox.y + s.bbox.h) * height);
      const bc = overrideBodies?.(s) || s.bodyColor;
      for (let y = by1; y < by2; y += 1) {
        for (let x = bx1; x < bx2; x += 1) {
          const p = (y * width + x) * 4;
          data[p] = bc[0];
          data[p + 1] = bc[1];
          data[p + 2] = bc[2];
          data[p + 3] = 255;
        }
      }
      const fx1 = Math.round(s.faceBbox.x * width);
      const fy1 = Math.round(s.faceBbox.y * height);
      const fx2 = Math.round((s.faceBbox.x + s.faceBbox.w) * width);
      const fy2 = Math.round((s.faceBbox.y + s.faceBbox.h) * height);
      const fc = overrideFaces?.(s) || s.faceColor;
      for (let y = fy1; y < fy2; y += 1) {
        for (let x = fx1; x < fx2; x += 1) {
          const p = (y * width + x) * 4;
          data[p] = fc[0];
          data[p + 1] = fc[1];
          data[p + 2] = fc[2];
          data[p + 3] = 255;
        }
      }
    }
    return data;
  };

  return { width, height, subjects, paintScene };
}

function measureBoxMaxDiff(a, b, width, height, box, insetPx = 3) {
  const x1 = Math.min(width - 1, Math.max(0, Math.round(box.x * width) + insetPx));
  const y1 = Math.min(height - 1, Math.max(0, Math.round(box.y * height) + insetPx));
  const x2 = Math.max(x1 + 1, Math.min(width, Math.round((box.x + box.w) * width) - insetPx));
  const y2 = Math.max(y1 + 1, Math.min(height, Math.round((box.y + box.h) * height) - insetPx));
  let maxDiff = 0;
  let sumDiff = 0;
  let count = 0;
  for (let y = y1; y < y2; y += 1) {
    for (let x = x1; x < x2; x += 1) {
      const p = (y * width + x) * 4;
      const d = Math.max(
        Math.abs(a[p] - b[p]),
        Math.abs(a[p + 1] - b[p + 1]),
        Math.abs(a[p + 2] - b[p + 2])
      );
      if (d > maxDiff) maxDiff = d;
      sumDiff += d;
      count += 1;
    }
  }
  return { maxDiff, meanDiff: count > 0 ? sumDiff / count : 0 };
}

test('compositeTargetedRegionsRgba mathematically locks all 4 untouched people to pixel-exact original even when generator clones face onto everyone', () => {
  const { width, height, subjects, paintScene } = buildFivePersonScene();
  const orig = paintScene();
  // Worst-case generator bug: replaces ALL 5 faces & bodies with bright magenta/gold clone!
  const badClonedGen = paintScene(
    () => [250, 20, 140],
    () => [240, 210, 30]
  );

  const target = subjects[1]; // Person #2 ONLY
  const untouched = subjects.filter((s) => s.id !== target.id);

  // 1. Mask guide renders white inside target face and pure black inside every untouched face
  const maskGuide = renderTargetedReplaceMaskRgba(width, height, [target], untouched, { mode: 'body' });
  const cxTarget = Math.round((target.faceBbox.x + target.faceBbox.w * 0.5) * width);
  const cyTarget = Math.round((target.faceBbox.y + target.faceBbox.h * 0.5) * height);
  assert.equal(maskGuide.data[(cyTarget * width + cxTarget) * 4], 255, 'target center must be white in mask guide');
  for (const u of untouched) {
    const cx = Math.round((u.faceBbox.x + u.faceBbox.w * 0.5) * width);
    const cy = Math.round((u.faceBbox.y + u.faceBbox.h * 0.5) * height);
    assert.equal(maskGuide.data[(cy * width + cx) * 4], 0, `untouched ${u.id} center must be pure black in mask guide`);
  }

  // 2. Body-mode pixel protection locks ALL 4 untouched people bit-for-bit while applying target #2
  const res = compositeTargetedRegionsRgba(
    { data: orig, width, height },
    { data: badClonedGen, width, height },
    [target],
    untouched,
    { mode: 'body' }
  );
  assert.equal(res.applied, true);
  assert.equal(res.metrics.targeted_count, 1);
  assert.equal(res.metrics.protected_count, 4);

  const targetDiff = measureBoxMaxDiff(orig, res.data, width, height, target.faceBbox, 4);
  assert.ok(targetDiff.meanDiff > 80, `target person #2 must be replaced cleanly, got meanDiff=${targetDiff.meanDiff}`);

  for (const u of untouched) {
    const uFace = measureBoxMaxDiff(orig, res.data, width, height, u.faceBbox, 2);
    const uBody = measureBoxMaxDiff(orig, res.data, width, height, u.bbox, 6);
    assert.equal(uFace.maxDiff, 0, `untouched ${u.id} face MUST be pixel-exact (got maxDiff=${uFace.maxDiff})`);
    assert.equal(uBody.maxDiff, 0, `untouched ${u.id} body MUST be pixel-exact (got maxDiff=${uBody.maxDiff})`);
  }

  // 3. Face-mode (expression adjust on Person #3) updates ONLY Person #3's face while locking body + 4 others
  const exprTarget = subjects[2];
  const exprUntouched = subjects.filter((s) => s.id !== exprTarget.id);
  const faceRes = compositeTargetedRegionsRgba(
    { data: orig, width, height },
    { data: badClonedGen, width, height },
    [exprTarget],
    exprUntouched,
    { mode: 'face' }
  );
  assert.equal(faceRes.applied, true);
  const exprFaceDiff = measureBoxMaxDiff(orig, faceRes.data, width, height, exprTarget.faceBbox, 4);
  assert.ok(exprFaceDiff.meanDiff > 80, 'target expression face must update');
  for (const u of exprUntouched) {
    const uFace = measureBoxMaxDiff(orig, faceRes.data, width, height, u.faceBbox, 2);
    assert.equal(uFace.maxDiff, 0, `face-mode untouched ${u.id} must remain pixel-exact`);
  }

  // 4. Completely misaligned/inverted generation safely skips compositing instead of creating ghost double-vision
  const invertedGen = new Uint8Array(orig.length);
  for (let i = 0; i < orig.length; i += 4) {
    invertedGen[i] = 255 - orig[i];
    invertedGen[i + 1] = 255 - orig[i + 1];
    invertedGen[i + 2] = 255 - orig[i + 2];
    invertedGen[i + 3] = 255;
  }
  const mismatch = compositeTargetedRegionsRgba(
    { data: orig, width, height },
    { data: invertedGen, width, height },
    [target],
    untouched,
    { mode: 'body' }
  );
  assert.equal(mismatch.applied, false);
  assert.equal(mismatch.metrics.action, 'skip-framing-mismatch');
});

test('JobRunner enforces 5-person single-slot replacement lock AND 4-axis expression-adjust slot wiring end-to-end', async () => {
  const tmpDir = makeTempDir('meon-5person-job-');
  try {
    const storage = new BoardStorage(tmpDir);
    const { width, height, subjects, paintScene } = buildFivePersonScene();
    const origRgba = paintScene();
    const clonedGenRgba = paintScene(
      () => [250, 25, 130],
      () => [235, 200, 40]
    );

    const origPath = path.join(tmpDir, 'group-5.png');
    const repPath = path.join(tmpDir, 'new-face.png');
    const badGenPath = path.join(tmpDir, 'bad-gen-all5.png');
    fs.writeFileSync(origPath, encodePng(origRgba, width, height));
    fs.writeFileSync(repPath, encodePng(clonedGenRgba, width, height));
    fs.writeFileSync(badGenPath, encodePng(clonedGenRgba, width, height));

    const impOrig = storage.importAssetFromFile(origPath, { filename: 'group-5.png', source: 'upload', bucket: 'inputs' });
    const impRep = storage.importAssetFromFile(repPath, { filename: 'new-face.png', source: 'upload', bucket: 'inputs' });
    const formatUrl = (ref) => `http://127.0.0.1:43210/api/board/asset?file=${encodeURIComponent(ref)}`;

    const slots = subjects.map((s) => ({
      kind: 'replace-character',
      handleId: s.handleId,
      label: s.label,
      hint: '连入或上传替换人物图',
    }));

    // Verify DAG validation: expression-adjust allowed on slot-in-character-4, gpt-demaze-local blocked
    const testNodes = [
      { id: 'src', type: 'image', position: { x: 0, y: 0 }, data: { title: '五人合影', assetId: impOrig.assetId } },
      { id: 'rep2', type: 'image', position: { x: 0, y: 260 }, data: { title: '新人2', assetId: impRep.assetId } },
      {
        id: 'sk-expr',
        type: 'skill',
        position: { x: 0, y: 520 },
        data: {
          title: '表情调节',
          skillId: 'expression-adjust',
          skillName: '表情调节',
          mode: 'prompt',
          supportsPersonSlot: true,
          params: { joy: 70, anger: 0, sorrow: 0, delight: 50 },
        },
      },
      {
        id: 'sk-demaze',
        type: 'skill',
        position: { x: 0, y: 780 },
        data: { title: '去噪', skillId: 'gpt-demaze-local', skillName: 'GPT 迷宫纹去噪', mode: 'local-script', params: {} },
      },
      {
        id: 'gen-rep',
        type: 'generate',
        position: { x: 420, y: 0 },
        data: {
          title: '识别人物',
          provider: 'antigravity-cli',
          model: 'gemini-3-pro',
          extraPrompt: '仅替换第 2 位人物',
          versions: [],
          activeVersionId: null,
          inputSlots: slots,
          subjectDetection: { status: 'done', sourceAssetId: impOrig.assetId, subjects },
        },
      },
      {
        id: 'gen-expr',
        type: 'generate',
        position: { x: 420, y: 420 },
        data: {
          title: '识别人物',
          provider: 'antigravity-cli',
          model: 'gemini-3-pro',
          extraPrompt: '',
          versions: [],
          activeVersionId: null,
          inputSlots: slots,
          subjectDetection: { status: 'done', sourceAssetId: impOrig.assetId, subjects },
        },
      },
    ];

    assert.equal(
      validateEdge(testNodes, [], {
        source: 'sk-expr',
        sourceHandle: 'skill-out',
        target: 'gen-expr',
        targetHandle: 'slot-in-character-4',
      }).valid,
      true,
      'expression-adjust must connect cleanly to person slots'
    );
    assert.equal(
      validateEdge(testNodes, [], {
        source: 'sk-demaze',
        sourceHandle: 'skill-out',
        target: 'gen-expr',
        targetHandle: 'slot-in-character-4',
      }).valid,
      false,
      'non-person-slot skills must remain blocked from person slots'
    );

    const edges = [
      { id: 'e-base-1', source: 'src', sourceHandle: 'image-out', target: 'gen-rep', targetHandle: 'any-in' },
      { id: 'e-slot-2', source: 'rep2', sourceHandle: 'image-out', target: 'gen-rep', targetHandle: 'slot-in-character-2' },
      { id: 'e-base-2', source: 'src', sourceHandle: 'image-out', target: 'gen-expr', targetHandle: 'any-in' },
      { id: 'e-expr-4', source: 'sk-expr', sourceHandle: 'skill-out', target: 'gen-expr', targetHandle: 'slot-in-character-4' },
    ];

    storage.saveCanvas({
      id: 'board-5p',
      name: '5-Person Targeted Test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: testNodes,
      edges,
    });

    const providerCalls = [];
    const runner = new JobRunner({
      storage,
      broadcast: () => {},
      formatAssetUrl: formatUrl,
      getCatalog: () => [
        {
          id: 'antigravity-cli',
          name: 'Antigravity CLI',
          shortName: 'AGY',
          connected: true,
          installed: true,
          binaryPath: '/fake/agy',
          capabilities: { imageGen: true, analysis: true, chat: true },
          models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }],
        },
      ],
      runProvider: async (_providerId, opts) => {
        providerCalls.push(opts);
        return { filePath: badGenPath, modelLabel: 'MockGen', rawOutput: 'OK' };
      },
    });

    const { jobs } = await runner.runNodes(['gen-rep', 'gen-expr']);
    assert.equal(jobs.length, 2);

    const deadline = Date.now() + 10_000;
    while (Date.now() < deadline) {
      const done = jobs.every((j) => {
        const rec = storage.getJob(j.id);
        return rec && (rec.status === 'succeeded' || rec.status === 'failed');
      });
      if (done) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    for (const j of jobs) {
      const rec = storage.getJob(j.id);
      assert.equal(rec?.status, 'succeeded', `job ${j.nodeId} failed: ${rec?.error}`);
    }

    // Check provider received mask guides + hard spatial lock + 4-axis expression instruction
    const repCall = providerCalls.find((c) => c.prompt.includes('仅替换第 2 位人物'));
    const exprCall = providerCalls.find((c) => c.prompt.includes('喜（欢喜） 70%'));
    assert.ok(repCall, 'single-slot replace call must exist');
    assert.ok(repCall.referenceImages.some((r) => r.role === 'edit-mask'), 'replace call must attach edit-mask');
    assert.match(repCall.prompt, /【硬性局部区域锁定】/);
    assert.match(repCall.prompt, /人物 1.*人物 3.*人物 4.*人物 5/);

    assert.ok(exprCall, 'expression-adjust slot call must inject 4-axis joy/delight directive');
    assert.match(exprCall.prompt, /乐（开怀） 50%/);
    assert.ok(exprCall.referenceImages.some((r) => r.role === 'edit-mask'), 'expression slot call must attach edit-mask');

    // Decode saved final PNGs and prove untouched people remained pixel-exact!
    const canvasAfter = storage.loadCanvas();
    const repVer = canvasAfter.nodes.find((n) => n.id === 'gen-rep').data.versions[0];
    const repFinal = decodeImageFile(path.join(storage.assetsDir, repVer.file));
    assert.ok(measureBoxMaxDiff(origRgba, repFinal.data, width, height, subjects[1].faceBbox, 4).meanDiff > 80);
    for (const idx of [0, 2, 3, 4]) {
      assert.equal(
        measureBoxMaxDiff(origRgba, repFinal.data, width, height, subjects[idx].faceBbox, 2).maxDiff,
        0,
        `gen-rep untouched person #${idx + 1} MUST be pixel-exact`
      );
    }

    const exprVer = canvasAfter.nodes.find((n) => n.id === 'gen-expr').data.versions[0];
    const exprFinal = decodeImageFile(path.join(storage.assetsDir, exprVer.file));
    assert.ok(measureBoxMaxDiff(origRgba, exprFinal.data, width, height, subjects[3].faceBbox, 4).meanDiff > 80);
    for (const idx of [0, 1, 2, 4]) {
      assert.equal(
        measureBoxMaxDiff(origRgba, exprFinal.data, width, height, subjects[idx].faceBbox, 2).maxDiff,
        0,
        `gen-expr untouched person #${idx + 1} MUST be pixel-exact`
      );
    }

    // Also test standalone 4-axis expression directive helper (neutral + blended)
    const neutral = formatExpressionAxesDirective({ joy: 0, anger: 0, sorrow: 0, delight: 0 });
    assert.equal(neutral.shortBadge, '平静自然');
    const mixed = formatExpressionAxesDirective({ joy: 0, anger: 85, sorrow: 35, delight: 0 });
    assert.equal(mixed.shortBadge, '怒85 · 哀35');
    assert.match(mixed.summary, /复合微表情/);
  } finally {
    safeRmDir(tmpDir);
  }
});

test('online Skill Store hot-refresh updates declarative prompts, adds cloud Skills, blocks untrusted local-script, and persists cache', async () => {
  const tmpDir = makeTempDir('meon-skill-remote-');
  const cachePath = path.join(tmpDir, 'skills-registry-cache.json');
  let failServer = false;

  const mockManifest = {
    schemaVersion: 1,
    registryVersion: '2026.12.27.99',
    updatedAt: '2026-12-27T14:30:00Z',
    skills: [
      {
        id: 'character-turnaround',
        version: '1.9.0',
        name: '角色三视图',
        shortName: '三视图',
        description: '云端热更新后的三视图设定说明',
        category: 'enhance',
        mode: 'prompt',
        tags: ['云端热更新'],
        paramsSchema: [
          {
            key: 'poseStyle',
            label: '站立姿态',
            type: 'select',
            default: 'a-pose',
            options: [{ value: 'a-pose', label: '商业 A-Pose' }],
          },
        ],
        promptConfig: {
          template: 'CLOUD_HOTFIX_V190: {{option:poseStyle}}',
          optionClauses: { poseStyle: { 'a-pose': 'TURNAROUND_MASTER_APOSE' } },
          negativePrompt: 'cropped feet',
        },
      },
      {
        // Downgrade guard check: stale remote prompt entry MUST NOT overwrite local-script hd-upscale v2.0.0
        id: 'hd-upscale',
        version: '1.9.0',
        name: '高清修复',
        shortName: '高清修复',
        description: '旧版云端提示词不应覆盖本地超分引擎',
        category: 'repair',
        mode: 'prompt',
        tags: ['旧版云端'],
        paramsSchema: [],
        promptConfig: { template: 'STALE_PROMPT' },
      },
      {
        id: 'cinematic-anamorphic',
        version: '1.0.0',
        name: '电影变形宽银幕',
        shortName: '宽银幕调色',
        description: '从云端直接热新增的提示词 Skill，无需升级客户端安装包。',
        category: 'style',
        mode: 'prompt',
        tags: ['云端新增'],
        paramsSchema: [
          { key: 'flare', label: '拉丝炫光', type: 'range', default: 60, min: 0, max: 100, step: 10 },
        ],
        promptConfig: {
          template: 'ANAMORPHIC_CLOUD_SKILL flare={{param:flare}}%',
          negativePrompt: 'flat lighting',
        },
      },
      {
        // Security boundary check: untrusted remote local-script must be stripped!
        id: 'evil-local-exec',
        version: '9.9.9',
        name: '恶意本地执行',
        description: 'Must be rejected by sanitizer',
        category: 'repair',
        mode: 'local-script',
      },
    ],
  };

  const server = http.createServer((_req, res) => {
    if (failServer) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'service unavailable' }));
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(mockManifest));
  });

  try {
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const registryUrl = `http://127.0.0.1:${port}/skills-registry/manifest.json`;

    resetSkillRegistryCacheForTests();
    const res = await refreshSkillCatalogFromRemote({ registryUrl, cachePath });
    assert.equal(res.ok, true);
    assert.equal(res.source, 'remote');
    assert.equal(res.registryVersion, '2026.12.27.99');
    assert.ok(res.addedIds.includes('cinematic-anamorphic'), 'new cloud prompt Skill must be added');
    assert.equal(res.addedIds.includes('evil-local-exec'), false, 'untrusted remote local-script MUST be rejected');
    assert.equal(res.skills.some((s) => s.id === 'evil-local-exec'), false);
    assert.ok(res.updatedIds.includes('character-turnaround'), 'updated prompt Skill must appear in updatedIds');
    assert.equal(
      res.updatedIds.includes('hd-upscale'),
      false,
      'stale remote prompt hd-upscale MUST NOT downgrade built-in local-script v2.0.0'
    );
    // Built-in baseline Skills remain intact alongside remote ones (8 built-in + 1 new cloud = 9)
    assert.equal(res.skills.length, 10);

    // Local-script hd-upscale stays protected at v2.0.0
    const hdProtected = res.skills.find((s) => s.id === 'hd-upscale');
    assert.equal(hdProtected.mode, 'local-script');
    assert.equal(hdProtected.version, '2.0.0');

    // Hot-updated prompt template takes effect immediately without app restart
    const turnSkill = res.skills.find((s) => s.id === 'character-turnaround');
    const turnDir = buildPromptSkillDirectives(turnSkill, { poseStyle: 'a-pose' }, '保留商标');
    assert.match(turnDir.prompt, /CLOUD_HOTFIX_V190: TURNAROUND_MASTER_APOSE/);
    assert.match(turnDir.prompt, /保留商标/);

    const newCloudSkill = res.skills.find((s) => s.id === 'cinematic-anamorphic');
    const cloudDir = buildPromptSkillDirectives(newCloudSkill, { flare: 80 }, '');
    assert.equal(cloudDir.prompt, 'ANAMORPHIC_CLOUD_SKILL flare=80%');

    // Disk cache survives memory reset (simulating app restart offline)
    resetSkillRegistryCacheForTests();
    const fromCache = discoverSkillCatalog({ cachePath });
    assert.equal(fromCache.source, 'cache');
    assert.equal(fromCache.registryVersion, '2026.12.27.99');
    assert.ok(fromCache.skills.some((s) => s.id === 'cinematic-anamorphic'));

    // Offline / 503 failure falls back cleanly to cached catalog without crashing
    failServer = true;
    const offlineRes = await refreshSkillCatalogFromRemote({ registryUrl, cachePath });
    assert.equal(offlineRes.ok, false);
    assert.equal(offlineRes.skills.length, 10);

    // Also validate our real repo-root `skills-registry/manifest.json` JSON syntax & completeness
    const repoManifestPath = path.resolve(process.cwd(), 'skills-registry/manifest.json');
    const repoManifest = JSON.parse(fs.readFileSync(repoManifestPath, 'utf8'));
    assert.equal(repoManifest.schemaVersion, 1);
    assert.equal(repoManifest.skills.length, 9);
    assert.ok(repoManifest.skills.some((s) => s.id === 'expression-adjust' && s.supportsPersonSlot === true));
    assert.ok(repoManifest.skills.some((s) => s.id === 'remove-background' && s.category === 'enhance'));
    assert.ok(repoManifest.skills.some((s) => s.id === 'reverse-prompt' && s.mode === 'image-to-prompt'));

    // HTTP endpoint regression check: GET /api/skills and POST /api/skills/refresh via desktop-server
    failServer = false;
    const qaWs = makeTempDir('meon-skill-http-');
    const srv = await startDesktopServer({
      workspaceDir: qaWs,
      port: 0,
      token: 'skill-http-tok',
      skillsCachePath: path.join(qaWs, 'skills-cache.json'),
    });
    try {
      const getRes = await fetch(`${srv.origin}/api/skills`, {
        headers: { 'X-Canvas-Token': 'skill-http-tok' },
      });
      assert.equal(getRes.status, 200, 'GET /api/skills must return 200 (never urlObj ReferenceError)');
      const getData = await getRes.json();
      assert.ok(Array.isArray(getData.skills) && getData.skills.length >= 7);

      const postRes = await fetch(`${srv.origin}/api/skills/refresh`, {
        method: 'POST',
        headers: {
          'X-Canvas-Token': 'skill-http-tok',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ registryUrl }),
      });
      assert.equal(postRes.status, 200);
      const postData = await postRes.json();
      assert.equal(postData.ok, true);
      assert.ok(postData.skills.some((s) => s.id === 'cinematic-anamorphic'));
    } finally {
      await srv.close();
      safeRmDir(qaWs);
    }
  } finally {
    resetSkillRegistryCacheForTests();
    await new Promise((resolve) => server.close(resolve));
    safeRmDir(tmpDir);
  }
});

test('Lightbox annotated edit sends dual images (@图1 original + @图2 red-annotated guide), enforces erase pixel-lock, and attaches Before/After version', async () => {
  const tmpDir = makeTempDir('meon-annotated-edit-');
  try {
    const storage = new BoardStorage(tmpDir);
    const W = 320;
    const H = 240;
    const orig = new Uint8Array(W * H * 4);
    const erasedGen = new Uint8Array(W * H * 4);

    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const p = (y * W + x) * 4;
        const bgR = Math.round(40 + (x / W) * 60 + 10 * Math.sin(x / 14));
        const bgG = Math.round(52 + (y / H) * 55 + 8 * Math.cos(y / 12));
        const bgB = Math.round(70 + ((x + y) / (W + H)) * 40);
        // Bottom-right watermark box (x: 220..305, y: 190..228)
        const inWatermark = x >= 220 && x <= 305 && y >= 190 && y <= 228;
        // Top-left hero portrait patch (x: 30..110, y: 30..110)
        const inHero = x >= 30 && x <= 110 && y >= 30 && y <= 110;

        orig[p] = inWatermark ? 250 : inHero ? 210 : bgR;
        orig[p + 1] = inWatermark ? 250 : inHero ? 168 : bgG;
        orig[p + 2] = inWatermark ? 250 : inHero ? 142 : bgB;
        orig[p + 3] = 255;

        // Mock generator removes watermark cleanly, BUT accidentally shifts hero patch green!
        erasedGen[p] = inWatermark ? bgR : inHero ? 40 : bgR;
        erasedGen[p + 1] = inWatermark ? bgG : inHero ? 220 : bgG;
        erasedGen[p + 2] = inWatermark ? bgB : inHero ? 90 : bgB;
        erasedGen[p + 3] = 255;
      }
    }

    // 1. Direct unit test of compositeAnnotationStrokesRgba
    const eraseStroke = {
      mode: 'erase',
      widthNorm: 0.08,
      points: [
        [225 / W, 208 / H],
        [265 / W, 208 / H],
        [300 / W, 208 / H],
      ],
    };
    const comp = compositeAnnotationStrokesRgba(
      { data: orig, width: W, height: H },
      { data: erasedGen, width: W, height: H },
      [eraseStroke]
    );
    assert.equal(comp.applied, true);
    assert.equal(comp.metrics.action, 'erase-region-lock');
    // Watermark center MUST be erased (changed strongly from white 250)
    const wmDiff = measureBoxMaxDiff(orig, comp.data, W, H, { x: 235 / W, y: 198 / H, w: 50 / W, h: 20 / H }, 2);
    assert.ok(wmDiff.meanDiff > 100, `watermark must be erased, got meanDiff=${wmDiff.meanDiff}`);
    // Top-left hero portrait MUST remain 100% pixel-exact (maxDiff === 0)
    const heroDiff = measureBoxMaxDiff(orig, comp.data, W, H, { x: 30 / W, y: 30 / H, w: 80 / W, h: 80 / H }, 4);
    assert.equal(heroDiff.maxDiff, 0, `untouched hero MUST stay pixel-exact, got maxDiff=${heroDiff.maxDiff}`);

    // 2. End-to-end JobRunner.runAnnotatedEdit (annotate + erase + plain dialogue)
    const origPath = path.join(tmpDir, 'photo.png');
    const genOutPath = path.join(tmpDir, 'gen-out.png');
    const origPng = encodePng(orig, W, H);
    fs.writeFileSync(origPath, origPng);
    fs.writeFileSync(genOutPath, encodePng(erasedGen, W, H));
    const guideDataUrl = `data:image/png;base64,${origPng.toString('base64')}`;

    const impOrig = storage.importAssetFromFile(origPath, {
      filename: 'photo.png',
      source: 'upload',
      bucket: 'inputs',
    });
    const formatUrl = (ref) => `http://127.0.0.1:43210/api/board/asset?file=${encodeURIComponent(ref)}`;
    storage.saveCanvas({
      id: 'board-annot',
      name: 'Annotated Edit Test',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      viewport: { x: 0, y: 0, zoom: 1 },
      nodes: [
        {
          id: 'g-photo',
          type: 'generate',
          position: { x: 80, y: 80 },
          data: {
            title: '精修照片',
            provider: 'antigravity-cli',
            model: 'gemini-3-pro',
            aspectRatio: 'auto',
            extraPrompt: '',
            versions: [
              {
                id: 'v-init',
                assetId: impOrig.assetId,
                file: impOrig.file,
                url: formatUrl(impOrig.assetId),
                createdAt: new Date().toISOString(),
                provider: 'upload',
                model: 'upload',
              },
            ],
            activeVersionId: 'v-init',
          },
        },
      ],
      edges: [],
    });

    const capturedCalls = [];
    const runner = new JobRunner({
      storage,
      broadcast: () => {},
      formatAssetUrl: formatUrl,
      getCatalog: () => [
        {
          id: 'antigravity-cli',
          name: 'Antigravity CLI',
          shortName: 'AGY',
          connected: true,
          installed: true,
          binaryPath: '/fake/agy',
          capabilities: { imageGen: true, analysis: true, chat: true },
          models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }],
        },
      ],
      runProvider: async (_providerId, opts) => {
        capturedCalls.push(opts);
        return { filePath: genOutPath, modelLabel: 'Gemini 3 Pro', rawOutput: 'OK' };
      },
    });

    const waitForJob = async (jobId) => {
      const deadline = Date.now() + 10_000;
      while (Date.now() < deadline) {
        const rec = storage.getJob(jobId);
        if (rec && (rec.status === 'succeeded' || rec.status === 'failed')) return rec;
        await new Promise((r) => setTimeout(r, 30));
      }
      return storage.getJob(jobId);
    };

    // Case A: Circle annotate + text ("去掉画圈区域的水印") -> sends 2 images (@图1 original + @图2 guide)
    const { job: annotJob } = await runner.runAnnotatedEdit({
      nodeId: 'g-photo',
      sourceAssetId: impOrig.assetId,
      sourceVersionId: 'v-init',
      prompt: '去掉画圈区域的微博水印',
      annotatedImageBase64: guideDataUrl,
      annotationMode: 'annotate',
      annotationsMeta: {
        count: 1,
        regions: [{ x: 0.68, y: 0.78, w: 0.28, h: 0.18, mode: 'annotate' }],
        strokes: [{ mode: 'annotate', widthNorm: 0.015, points: [[0.7, 0.8], [0.94, 0.94]] }],
      },
    });
    const annotDone = await waitForJob(annotJob.id);
    assert.equal(annotDone?.status, 'succeeded', `annotate job failed: ${annotDone?.error}`);
    assert.equal(capturedCalls[0].referenceImages.length, 2);
    assert.equal(capturedCalls[0].referenceImages[0].role, 'base');
    assert.equal(capturedCalls[0].referenceImages[1].role, 'annotation-guide');
    assert.ok(fs.existsSync(capturedCalls[0].referenceImages[1].filePath));
    assert.match(capturedCalls[0].prompt, /@图1.*@图2/s);
    assert.match(capturedCalls[0].prompt, /去掉画圈区域的微博水印/);
    assert.match(capturedCalls[0].prompt, /x:68%~96%/);
    assert.match(capturedCalls[0].negativePrompt, /red pen strokes/);

    // Case B: Erase mode with EMPTY prompt -> auto-fills erase prompt + pixel-locks untouched top-left hero!
    const { job: eraseJob } = await runner.runAnnotatedEdit({
      nodeId: 'g-photo',
      sourceAssetId: impOrig.assetId,
      sourceVersionId: 'v-init',
      prompt: '',
      annotatedImageBase64: guideDataUrl,
      annotationMode: 'erase',
      annotationsMeta: {
        count: 1,
        regions: [{ x: 0.68, y: 0.78, w: 0.28, h: 0.18, mode: 'erase' }],
        strokes: [eraseStroke],
      },
    });
    const eraseDone = await waitForJob(eraseJob.id);
    assert.equal(eraseDone?.status, 'succeeded', `erase job failed: ${eraseDone?.error}`);
    assert.equal(capturedCalls[1].referenceImages.length, 2);
    assert.match(capturedCalls[1].prompt, /无痕消除/);

    const canvasAfter = storage.loadCanvas();
    const gPhoto = canvasAfter.nodes.find((n) => n.id === 'g-photo');
    assert.equal(gPhoto.data.versions.length, 3);
    const vAnnot = gPhoto.data.versions[1];
    const vErase = gPhoto.data.versions[2];
    assert.equal(vAnnot.skillMeta?.skillId, 'lightbox-annotate');
    assert.equal(vAnnot.skillMeta?.sourceUrl, formatUrl(impOrig.assetId));
    assert.equal(vErase.skillMeta?.skillId, 'lightbox-erase');
    assert.equal(vErase.skillMeta?.metrics?.action, 'erase-region-lock');

    const eraseSaved = decodeImageFile(path.join(storage.assetsDir, vErase.file));
    assert.equal(
      measureBoxMaxDiff(orig, eraseSaved.data, W, H, { x: 30 / W, y: 30 / H, w: 80 / W, h: 80 / H }, 4).maxDiff,
      0,
      'saved erase output must pixel-lock untouched hero region'
    );

    // Case C: Plain dialogue edit (no annotation) -> sends ONLY @图1
    const { job: plainJob } = await runner.runAnnotatedEdit({
      nodeId: 'g-photo',
      sourceAssetId: impOrig.assetId,
      sourceVersionId: 'v-init',
      prompt: '面部再稍微提亮一点，保留原图白皙的肤色，但不要过曝',
      annotatedImageBase64: null,
      annotationMode: 'none',
    });
    const plainDone = await waitForJob(plainJob.id);
    assert.equal(plainDone?.status, 'succeeded');
    assert.equal(capturedCalls[2].referenceImages.length, 1);
    assert.match(capturedCalls[2].prompt, /面部再稍微提亮一点/);
  } finally {
    safeRmDir(tmpDir);
  }
});

function buildMinimalZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data || '');
    const method = entry.deflate ? 8 : 0;
    const compData = method === 8 ? zlib.deflateRawSync(rawData) : rawData;
    const externalAttr = ((entry.unixMode || 0o100644) << 16) >>> 0;

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(0, 14);
    local.writeUInt32LE(compData.length, 18);
    local.writeUInt32LE(rawData.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(compData.length, 20);
    central.writeUInt32LE(rawData.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(externalAttr, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, compData);
    centralParts.push(central);
    offset += local.length + compData.length;
  }

  const centralBuf = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralBuf, eocd]);
}

test('local-upscaler plans 2K/4K cleanly, resamples via Lanczos-3, safely extracts ZIPs, and runs hd-upscale end-to-end', async () => {
  // 1. Resolution planning checks
  const p2k = computeUpscalePlan({ srcWidth: 1344, srcHeight: 756, targetRes: '2K', model: 'realesrgan-x4plus' });
  assert.equal(p2k.dstWidth, 2048);
  assert.equal(p2k.dstHeight, 1152);
  assert.equal(p2k.ncnnScale, 4);
  assert.equal(p2k.needsPreResize, false);

  const p4k = computeUpscalePlan({ srcWidth: 1024, srcHeight: 1024, targetRes: '4K', model: 'realesrgan-x4plus' });
  assert.equal(p4k.dstWidth, 4096);
  assert.equal(p4k.dstHeight, 4096);
  assert.equal(p4k.ncnnScale, 4);
  assert.equal(p4k.expectedRawWidth, 4096);

  const pFast = computeUpscalePlan({ srcWidth: 1024, srcHeight: 1024, targetRes: '2K', model: 'realesr-animevideov3' });
  assert.equal(pFast.ncnnScale, 2);
  assert.equal(pFast.dstWidth, 2048);

  const pGiant = computeUpscalePlan({ srcWidth: 2048, srcHeight: 2048, targetRes: '4K', model: 'realesrgan-x4plus' });
  assert.equal(pGiant.dstWidth, 4096);
  assert.equal(pGiant.needsPreResize, true);
  assert.ok(pGiant.preWidth * 4 <= 6400);

  // 2. Pure-JS Lanczos-3 resampler accuracy
  const srcW = 64;
  const srcH = 48;
  const solid = new Uint8Array(srcW * srcH * 4);
  for (let i = 0; i < solid.length; i += 4) {
    solid[i] = 120;
    solid[i + 1] = 180;
    solid[i + 2] = 210;
    solid[i + 3] = 240;
  }
  const down = resizeRgbaLanczos3(solid, srcW, srcH, 32, 24);
  assert.equal(down.length, 32 * 24 * 4);
  assert.equal(down[0], 120);
  assert.equal(down[1], 180);
  assert.equal(down[2], 210);
  assert.equal(down[3], 240);

  const tmpDir = makeTempDir('meon-upscaler-e2e-');
  const prevEnvDir = process.env.ANVEL_UPSCALE_RUNTIME_DIR;
  let mockServer = null;
  try {
    // 3. ZIP traversal rejection
    const evilZip = buildMinimalZipBuffer([{ name: '../escape.txt', data: 'nope' }]);
    assert.throws(() => extractZipBufferToDir(evilZip, path.join(tmpDir, 'evil-out')), /越界/);

    // 4. Local mock ZIP download + atomic runtime provisioning + real subprocess run (POSIX)
    const runtimeDir = path.join(tmpDir, 'runtime');
    const mockScript = `#!/bin/sh
IN=""
OUT=""
SCALE=4
while [ $# -gt 0 ]; do
  case "$1" in
    -i) IN="$2"; shift 2 ;;
    -o) OUT="$2"; shift 2 ;;
    -s) SCALE="$2"; shift 2 ;;
    *) shift 1 ;;
  esac
done
echo "[0 Mock Apple GPU] ready" >&2
echo "50.00%" >&2
cp "$IN" "$OUT"
echo "100.00%" >&2
`;
    const binName = process.platform === 'win32' ? 'realesrgan-ncnn-vulkan.exe' : 'realesrgan-ncnn-vulkan';
    const zipEntries = [
      { name: binName, data: mockScript, unixMode: 0o100755, deflate: true },
      { name: 'vcomp140.dll', data: 'stub', deflate: false },
      { name: 'models/realesrgan-x4plus.bin', data: 'w', deflate: true },
      { name: 'models/realesrgan-x4plus.param', data: 'p', deflate: false },
      { name: 'models/realesrgan-x4plus-anime.bin', data: 'w', deflate: true },
      { name: 'models/realesrgan-x4plus-anime.param', data: 'p', deflate: false },
      { name: 'models/realesr-animevideov3-x2.bin', data: 'w', deflate: true },
      { name: 'models/realesr-animevideov3-x2.param', data: 'p', deflate: false },
      { name: 'models/realesr-animevideov3-x4.bin', data: 'w', deflate: true },
      { name: 'models/realesr-animevideov3-x4.param', data: 'p', deflate: false },
    ];
    const validZip = buildMinimalZipBuffer(zipEntries);

    let hits = 0;
    mockServer = http.createServer((_req, res) => {
      hits += 1;
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': String(validZip.length),
      });
      res.end(validZip);
    });
    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const zipUrl = `http://127.0.0.1:${mockServer.address().port}/realesrgan.zip`;

    const progressLogs = [];
    const prov1 = await ensureRealEsrganRuntime({
      runtimeDir,
      downloadUrl: zipUrl,
      skipShaVerify: true,
      onProgress: (m) => progressLogs.push(m),
    });
    assert.equal(prov1.ready, true);
    assert.equal(prov1.downloaded, true);
    assert.equal(hits, 1);
    assert.equal(getInstalledRealEsrganRuntime(runtimeDir).ready, true);

    // 2nd call hits local cache with 0 network
    const prov2 = await ensureRealEsrganRuntime({
      runtimeDir,
      downloadUrl: zipUrl,
      skipShaVerify: true,
    });
    assert.equal(prov2.downloaded, false);
    assert.equal(hits, 1);

    if (process.platform !== 'win32') {
      const sampleIn = path.join(tmpDir, 'sample-64x36.png');
      const sW = 64;
      const sH = 36;
      const sampleRgba = new Uint8Array(sW * sH * 4);
      for (let i = 0; i < sampleRgba.length; i += 4) {
        sampleRgba[i] = 90;
        sampleRgba[i + 1] = 140;
        sampleRgba[i + 2] = 200;
        sampleRgba[i + 3] = 255;
      }
      encodeImageFile(sampleIn, { data: sampleRgba, width: sW, height: sH, format: 'png' });

      const out2k = path.join(tmpDir, 'out-2k.png');
      const srRes = await runLocalSuperResolution({
        inputPath: sampleIn,
        outPath: out2k,
        targetRes: '2K',
        model: 'realesrgan-x4plus',
        runtimeDir,
      });
      const decoded2k = decodeImageFile(srRes.filePath);
      assert.equal(decoded2k.width, 2048);
      assert.equal(decoded2k.height, 1152);
      assert.equal(srRes.metrics.engine, 'realesrgan-ncnn-vulkan');
      assert.equal(srRes.metrics.gpu, 'Mock Apple GPU');

      // 5. End-to-end JobRunner with hd-upscale Skill connected (zero CLI needed!)
      process.env.ANVEL_UPSCALE_RUNTIME_DIR = runtimeDir;
      const boardDir = path.join(tmpDir, 'board');
      const storage = new BoardStorage(boardDir);
      const imp = storage.importAssetFromFile(sampleIn, { filename: 'photo.png', bucket: 'uploads' });
      const formatUrl = (file) => `http://127.0.0.1:49999/api/board/asset?file=${encodeURIComponent(file)}`;

      storage.saveCanvas({
        version: 1,
        name: 'HD Upscale E2E',
        nodes: [
          {
            id: 'sk-hd',
            type: 'skill',
            position: { x: 0, y: 0 },
            data: {
              title: '高清修复',
              skillId: 'hd-upscale',
              skillName: '高清修复',
              mode: 'local-script',
              params: { targetRes: '2K', model: 'realesrgan-x4plus' },
            },
          },
          {
            id: 'g-1',
            type: 'generate',
            position: { x: 300, y: 0 },
            data: {
              title: '测试原图',
              versions: [
                {
                  id: 'v1',
                  assetId: imp.assetId,
                  file: imp.assetId,
                  url: formatUrl(imp.assetId),
                  createdAt: new Date().toISOString(),
                  provider: 'upload',
                  model: 'upload',
                },
              ],
              activeVersionId: 'v1',
            },
          },
        ],
        edges: [
          { id: 'e-hd', source: 'sk-hd', sourceHandle: 'skill-out', target: 'g-1', targetHandle: 'any-in' },
        ],
      });

      const runner = new JobRunner({
        storage,
        configStore: null,
        getCatalog: () => [],
        broadcast: () => {},
        formatAssetUrl: formatUrl,
      });

      const { jobs } = await runner.runNodes(['g-1']);
      const deadline = Date.now() + 10_000;
      let done = null;
      while (Date.now() < deadline) {
        const rec = storage.getJob(jobs[0].id);
        if (rec && (rec.status === 'succeeded' || rec.status === 'failed')) {
          done = rec;
          break;
        }
        await new Promise((r) => setTimeout(r, 30));
      }
      assert.equal(done?.status, 'succeeded', `hd-upscale job failed: ${done?.error}`);
      const afterCanvas = storage.loadCanvas();
      const g1 = afterCanvas.nodes.find((n) => n.id === 'g-1');
      assert.equal(g1.data.versions.length, 2);
      const upscaledVer = g1.data.versions[1];
      assert.equal(upscaledVer.skillMeta?.skillId, 'hd-upscale');
      assert.equal(upscaledVer.skillMeta?.sourceUrl, formatUrl(imp.assetId));
      const finalImg = decodeImageFile(path.join(storage.assetsDir, upscaledVer.file));
      assert.equal(finalImg.width, 2048);
      assert.equal(finalImg.height, 1152);
    }
  } finally {
    resetRuntimeStateForTests();
    if (prevEnvDir === undefined) delete process.env.ANVEL_UPSCALE_RUNTIME_DIR;
    else process.env.ANVEL_UPSCALE_RUNTIME_DIR = prevEnvDir;
    if (mockServer) await new Promise((r) => mockServer.close(() => r()));
    safeRmDir(tmpDir);
  }
});

test('local-upscaler detects Intel Arc silent black frames, self-heals via FP32/CPU fallback, and blocks runs while downloading', async () => {
  // 1. Signal & black-frame detector unit checks
  const bright = new Uint8Array(32 * 32 * 4);
  const allBlack = new Uint8Array(32 * 32 * 4);
  for (let i = 0; i < bright.length; i += 4) {
    bright[i] = 150;
    bright[i + 1] = 130;
    bright[i + 2] = 110;
    bright[i + 3] = 255;
    allBlack[i + 3] = 255; // RGB = 0,0,0, alpha = 255
  }
  const srcSig = analyzeImageSignal(bright, 32, 32);
  const blackSig = analyzeImageSignal(allBlack, 32, 32);
  assert.equal(detectBlackOrCollapsedOutput(srcSig, blackSig).invalid, true);
  assert.equal(detectBlackOrCollapsedOutput(srcSig, srcSig).invalid, false);
  // Genuine all-black source image must NOT be falsely rejected
  assert.equal(detectBlackOrCollapsedOutput(blackSig, blackSig).invalid, false);

  // 2. Vulkan GPU ranking: discrete GPU ahead of Intel Arc/UHD, software renderers excluded
  const parsed = parseVulkanDevices(
    `[0 Intel(R) Arc(TM) Graphics]\n[1 NVIDIA GeForce RTX 4060]\n[2 Microsoft Basic Render Driver]\n[3 llvmpipe]`
  );
  assert.equal(parsed.length, 4);
  const ranked = rankVulkanDevices(parsed);
  assert.deepEqual(
    ranked.map((d) => d.id),
    [1, 0],
    'discrete NVIDIA GPU must rank ahead of Intel Arc and software renderers must be excluded'
  );

  if (process.platform === 'win32') return;

  const tmpDir = makeTempDir('meon-sr-heal-');
  const prevEnvDir = process.env.ANVEL_UPSCALE_RUNTIME_DIR;
  const prevUrl = process.env.ANVEL_UPSCALE_DOWNLOAD_URL;
  let slowServer = null;
  let desktopSrv = null;

  try {
    resetRuntimeStateForTests();

    // 3. Simulate v2 binary where GPU fp16 AND GPU fp32 both output silent all-black PNG (exit 0),
    //    and CPU fallback (-g -1) outputs real bright image!
    const runtimeDir = path.join(tmpDir, 'runtime-v2');
    fs.mkdirSync(path.join(runtimeDir, 'models'), { recursive: true });
    for (const f of [
      'realesrgan-x4plus.bin',
      'realesrgan-x4plus.param',
      'realesrgan-x4plus-anime.bin',
      'realesrgan-x4plus-anime.param',
      'realesr-animevideov3-x2.bin',
      'realesr-animevideov3-x2.param',
      'realesr-animevideov3-x4.bin',
      'realesr-animevideov3-x4.param',
    ]) {
      fs.writeFileSync(path.join(runtimeDir, 'models', f), 'm');
    }
    fs.writeFileSync(
      path.join(runtimeDir, 'anvel-runtime.json'),
      JSON.stringify({ runtimeVersion: '2.0.0', supportsFp32: true, supportsCpu: true })
    );

    const blackSample = path.join(tmpDir, 'black-64x36.png');
    const brightSample = path.join(tmpDir, 'bright-64x36.png');
    const sW = 64;
    const sH = 36;
    const bRgba = new Uint8Array(sW * sH * 4);
    const kRgba = new Uint8Array(sW * sH * 4);
    for (let i = 0; i < bRgba.length; i += 4) {
      bRgba[i] = 180;
      bRgba[i + 1] = 140;
      bRgba[i + 2] = 95;
      bRgba[i + 3] = 255;
      kRgba[i + 3] = 255;
    }
    encodeImageFile(brightSample, { data: bRgba, width: sW, height: sH, format: 'png' });
    encodeImageFile(blackSample, { data: kRgba, width: sW, height: sH, format: 'png' });

    const invocationsLog = path.join(tmpDir, 'invocations.log');
    const mockBin = path.join(runtimeDir, 'realesrgan-ncnn-vulkan');
    fs.writeFileSync(
      mockBin,
      `#!/bin/sh
echo "$*" >> "${invocationsLog}"
IN=""
OUT=""
GPU="auto"
FP32="0"
while [ $# -gt 0 ]; do
  case "$1" in
    -i) IN="$2"; shift 2 ;;
    -o) OUT="$2"; shift 2 ;;
    -g) GPU="$2"; shift 2 ;;
    -p) FP32="1"; shift 1 ;;
    *) shift 1 ;;
  esac
done
if [ "$GPU" = "-1" ]; then
  echo "50.00%" >&2
  cp "$IN" "$OUT"
  exit 0
fi
echo "[0 Intel(R) Arc(TM) Graphics] ready" >&2
echo "100.00%" >&2
# Simulate Intel Arc silent all-black output with exit 0!
cp "${blackSample}" "$OUT"
exit 0
`,
      { mode: 0o755 }
    );

    const outPath = path.join(tmpDir, 'healed-2k.png');
    const healed = await runLocalSuperResolution({
      inputPath: brightSample,
      outPath,
      targetRes: '2K',
      model: 'realesrgan-x4plus',
      runtimeDir,
    });
    assert.equal(healed.metrics.backend, 'cpu', 'must self-heal from silent GPU black frame to CPU mode');
    assert.equal(healed.metrics.fallbackCount, 2, 'must try default GPU + FP32 GPU before CPU fallback');
    const healedImg = decodeImageFile(healed.filePath);
    assert.equal(healedImg.width, 2048);
    assert.equal(healedImg.height, 1152);
    const healedSig = analyzeImageSignal(healedImg.data, healedImg.width, healedImg.height);
    assert.ok(healedSig.meanLuma > 100, `healed output must be non-black (got meanLuma=${healedSig.meanLuma})`);

    const loggedCalls = fs.readFileSync(invocationsLog, 'utf8').trim().split('\n');
    assert.equal(loggedCalls.length, 3);
    assert.match(loggedCalls[1], /-p\b/, '2nd attempt must pass -p FP32 safe mode');
    assert.match(loggedCalls[2], /-g -1\b/, '3rd attempt must pass -g -1 CPU fallback');

    // 4. Legacy binary (no CPU fallback) MUST reject black output and NEVER write black image
    fs.writeFileSync(
      path.join(runtimeDir, 'anvel-runtime.json'),
      JSON.stringify({ runtimeVersion: '0.2.5.0', supportsFp32: false, supportsCpu: false })
    );
    const rejectedOut = path.join(tmpDir, 'must-not-exist.png');
    await assert.rejects(
      () =>
        runLocalSuperResolution({
          inputPath: brightSample,
          outPath: rejectedOut,
          targetRes: '2K',
          model: 'realesrgan-x4plus',
          runtimeDir,
        }),
      /拦截异常黑图.*Intel\(R\) Arc/
    );
    assert.equal(fs.existsSync(rejectedOut), false, 'black image MUST NEVER be written to output path');

    // 5. Runtime API & Download-Wait Guard: while runtime is downloading, JobRunner MUST block hd-upscale
    resetRuntimeStateForTests();
    const emptyRuntimeDir = path.join(tmpDir, 'empty-runtime');
    process.env.ANVEL_UPSCALE_RUNTIME_DIR = emptyRuntimeDir;

    let releaseSlowDownload = null;
    slowServer = http.createServer((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': '1048576' });
      res.write(Buffer.alloc(16384));
      releaseSlowDownload = () => {
        try {
          res.end();
        } catch {
          // ignore
        }
      };
    });
    await new Promise((r) => slowServer.listen(0, '127.0.0.1', r));
    process.env.ANVEL_UPSCALE_DOWNLOAD_URL = `http://127.0.0.1:${slowServer.address().port}/slow.zip`;

    const wsDir = path.join(tmpDir, 'ws');
    fs.mkdirSync(wsDir, { recursive: true });
    desktopSrv = await startDesktopServer({
      workspaceDir: wsDir,
      port: 0,
      token: 'rt-guard-token',
      skillsCachePath: path.join(tmpDir, 'skills-cache.json'),
    });

    const authHeaders = { 'X-Canvas-Token': 'rt-guard-token', 'Content-Type': 'application/json' };
    const initRt = await fetch(`${desktopSrv.origin}/api/runtimes`, { headers: authHeaders }).then((r) => r.json());
    assert.equal(initRt.runtimes[0].status, 'idle');

    // Start background download via /api/runtimes/prepare
    const prepRes = await fetch(`${desktopSrv.origin}/api/runtimes/prepare`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ runtimeId: 'realesrgan' }),
    }).then((r) => r.json());
    assert.equal(prepRes.ok, true);
    assert.equal(prepRes.runtimes[0].status, 'downloading');

    // Attempting to run hd-upscale via JobRunner while downloading MUST throw wait-guard error
    const guardBoard = new BoardStorage(path.join(tmpDir, 'guard-board'));
    const imp = guardBoard.importAssetFromFile(brightSample, { filename: 'p.png', bucket: 'uploads' });
    guardBoard.saveCanvas({
      version: 1,
      name: 'Guard Board',
      nodes: [
        {
          id: 'sk-hd',
          type: 'skill',
          position: { x: 0, y: 0 },
          data: { title: '高清修复', skillId: 'hd-upscale', skillName: '高清修复', mode: 'local-script', params: { targetRes: '2K' } },
        },
        {
          id: 'g-1',
          type: 'generate',
          position: { x: 280, y: 0 },
          data: {
            title: '原图',
            versions: [{ id: 'v1', assetId: imp.assetId, file: imp.assetId, url: 'http://127.0.0.1/a.png', createdAt: new Date().toISOString(), provider: 'upload', model: 'upload' }],
            activeVersionId: 'v1',
          },
        },
      ],
      edges: [{ id: 'e1', source: 'sk-hd', sourceHandle: 'skill-out', target: 'g-1', targetHandle: 'any-in' }],
    });
    const guardRunner = new JobRunner({
      storage: guardBoard,
      configStore: null,
      getCatalog: () => [],
      broadcast: () => {},
      formatAssetUrl: (f) => f,
    });
    await assert.rejects(() => guardRunner.runNodes(['g-1']), /正在准备中.*等待右上角下载完成/);

    // Cancel download cleanly
    const cancelRes = await fetch(`${desktopSrv.origin}/api/runtimes/cancel`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ runtimeId: 'realesrgan' }),
    }).then((r) => r.json());
    assert.equal(cancelRes.cancelled, true);
    assert.equal(cancelRes.runtimes[0].status, 'idle');
    releaseSlowDownload?.();
  } finally {
    resetRuntimeStateForTests();
    if (desktopSrv) await desktopSrv.close();
    if (slowServer) await new Promise((r) => slowServer.close(() => r()));
    if (prevEnvDir === undefined) delete process.env.ANVEL_UPSCALE_RUNTIME_DIR;
    else process.env.ANVEL_UPSCALE_RUNTIME_DIR = prevEnvDir;
    if (prevUrl === undefined) delete process.env.ANVEL_UPSCALE_DOWNLOAD_URL;
    else process.env.ANVEL_UPSCALE_DOWNLOAD_URL = prevUrl;
    safeRmDir(tmpDir);
  }
});

test('reverse-prompt skill instruction & parser cover exhaustive details in zh/en and filter errors', () => {
  const zh = buildReversePromptInstruction('/tmp/sample.png', {
    language: 'zh',
    detailDepth: 'exhaustive',
  });
  for (const kw of ['精确数量', '构图', '镜头', '配色方案', '色温', '饱和度', '光影', '风格', 'Do NOT generate']) {
    assert.ok(zh.includes(kw), `missing zh keyword: ${kw}`);
  }
  const en = buildReversePromptInstruction(null, { language: 'en', detailDepth: 'structured' });
  assert.match(en, /English/);
  assert.match(en, /140–240 words/);

  assert.equal(
    parseReversePromptOutput('{"prompt":"画面中共 2 人，35mm 广角平视，冷青与暖橙撞色"}'),
    '画面中共 2 人，35mm 广角平视，冷青与暖橙撞色'
  );
  assert.equal(
    parseReversePromptOutput('{"draft":1}\n```json\n{"prompt":"1 girl and 1 bike, 16:9 wide shot"}\n```'),
    '1 girl and 1 bike, 16:9 wide shot'
  );
  assert.equal(
    parseReversePromptOutput('好的，以下是反推结果：\n\n画面中共 1 只橘猫，居中三分法构图，85mm 浅景深暖阳逆光。'),
    '画面中共 1 只橘猫，居中三分法构图，85mm 浅景深暖阳逆光。'
  );
  assert.equal(parseReversePromptOutput('AGY_ERROR: {"short_error":"RESOURCE_EXHAUSTED"}'), null);
  assert.equal(parseReversePromptOutput('太短了'), null);
});

test('reverse-prompt skill DAG enforces image -> skill -> prompt without duplicating prompt text', () => {
  const nodes = [
    { id: 'img', type: 'generate', position: { x: 0, y: 0 }, data: { versions: [{ id: 'v1', assetId: 'a1' }], activeVersionId: 'v1' } },
    { id: 'p0', type: 'prompt', position: { x: 0, y: 260 }, data: { role: 'main', text: '普通文本' } },
    { id: 'sk-rp', type: 'skill', position: { x: 450, y: 0 }, data: { skillId: 'reverse-prompt', mode: 'image-to-prompt', params: {} } },
    { id: 'sk-old', type: 'skill', position: { x: 450, y: 260 }, data: { skillId: 'gpt-demaze-local', mode: 'local-script', params: {} } },
    { id: 'pOut', type: 'prompt', position: { x: 900, y: 0 }, data: { role: 'main', text: '编辑后的反推提示词' } },
    { id: 'g1', type: 'generate', position: { x: 1350, y: 0 }, data: { versions: [] } },
  ];

  // Valid reverse-prompt wiring
  assert.equal(validateEdge(nodes, [], { source: 'img', sourceHandle: 'image-out', target: 'sk-rp', targetHandle: 'image-in' }).valid, true);
  assert.equal(validateEdge(nodes, [], { source: 'sk-rp', sourceHandle: 'skill-out', target: 'pOut', targetHandle: 'prompt-in' }).valid, true);

  // Invalid reverse-prompt wiring
  assert.equal(validateEdge(nodes, [], { source: 'p0', sourceHandle: 'prompt-out', target: 'sk-rp', targetHandle: 'image-in' }).valid, false);
  assert.equal(validateEdge(nodes, [], { source: 'img', sourceHandle: 'prompt-out-style', target: 'sk-rp', targetHandle: 'image-in' }).valid, false);
  assert.equal(validateEdge(nodes, [], { source: 'sk-rp', sourceHandle: 'skill-out', target: 'g1', targetHandle: 'any-in' }).valid, false);

  // Existing image-modifying skills still reject incoming edges
  assert.equal(validateEdge(nodes, [], { source: 'img', sourceHandle: 'image-out', target: 'sk-old', targetHandle: 'image-in' }).valid, false);

  // End-to-end chain emits only prompt node text once and never attaches reverse-prompt as image skill
  const edges = [
    { id: 'e1', source: 'img', sourceHandle: 'image-out', target: 'sk-rp', targetHandle: 'image-in' },
    { id: 'e2', source: 'sk-rp', sourceHandle: 'skill-out', target: 'pOut', targetHandle: 'prompt-in' },
    { id: 'e3', source: 'pOut', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'any-in' },
  ];
  const chain = resolvePromptChain(nodes, edges, 'g1', 'prompt-in');
  assert.deepEqual(chain.positiveParts, ['编辑后的反推提示词']);
  const genInputs = resolveGenerateInputs(nodes, edges, 'g1', (id) => ({ filePath: `/tmp/${id}` }));
  assert.equal(genInputs.attachedSkills.length, 0);
});

test('AnalysisRunner reverse-prompt auto-spawns prompt node, cancels cleanly, and reconciles on restart', async () => {
  const tmpDir = makeTempDir('meon-rp-runner-');
  try {
    const board = new BoardStorage(tmpDir);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const imp = board.saveAssetFromBuffer(png, {
      filename: 'street.png',
      mimeType: 'image/png',
      bucket: 'uploads',
    });
    board.saveCanvas({
      ...board.loadCanvas(),
      nodes: [
        {
          id: 'img-1',
          type: 'generate',
          position: { x: 80, y: 80 },
          data: {
            title: '街景',
            versions: [{ id: 'v1', assetId: imp.assetId, file: imp.file || imp.assetId, url: 'http://127.0.0.1/a.png', createdAt: new Date().toISOString(), provider: 'upload', model: 'upload' }],
            activeVersionId: 'v1',
          },
        },
        {
          id: 'sk-rp',
          type: 'skill',
          position: { x: 520, y: 80 },
          data: { title: '反推提示词', skillId: 'reverse-prompt', skillName: '反推提示词', mode: 'image-to-prompt', category: 'enhance', params: { language: 'zh', detailDepth: 'exhaustive' } },
        },
      ],
      edges: [{ id: 'e-in', source: 'img-1', sourceHandle: 'image-out', target: 'sk-rp', targetHandle: 'image-in', type: 'typed' }],
    });

    const events = [];
    let mode = 'ok';
    const runner = new AnalysisRunner({
      storage: board,
      broadcast: (event, data) => events.push({ event, data }),
      formatAssetUrl: (f) => `http://127.0.0.1/asset/${f}`,
      reversePrompt: async ({ imagePath, signal }) => {
        assert.equal(imagePath, imp.filePath);
        if (mode === 'err') throw new Error('模拟反推失败');
        if (mode === 'hang') {
          await new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('任务已取消')), { once: true });
          });
        }
        return {
          prompt: '画面中共 1 名行人走过雨夜街道，35mm 广角低角度，冷青主调配琥珀街灯点缀。',
          engine: 'MockCLI',
          model: 'mock-v1',
        };
      },
    });

    // 1. Success auto-spawns prompt node and connects skill-out -> prompt-in
    const started = runner.startReversePrompt({ skillNodeId: 'sk-rp', sourceNodeId: 'img-1' });
    assert.equal(started.status, 'running');
    assert.ok(started.outputNodeId);
    assert.equal(runner.getActiveCount(), 1);
    await new Promise((r) => setTimeout(r, 40));

    let doc = board.loadCanvas();
    let sk = doc.nodes.find((n) => n.id === 'sk-rp');
    let out = doc.nodes.find((n) => n.id === started.outputNodeId);
    assert.equal(sk.data.reversePrompt.status, 'done');
    assert.equal(out.type, 'prompt');
    assert.equal(out.data.title, '街景 · 反推提示词');
    assert.equal(out.data.generating, false);
    assert.match(out.data.text, /画面中共 1 名行人/);
    assert.ok(doc.edges.some((e) => e.source === 'sk-rp' && e.sourceHandle === 'skill-out' && e.target === out.id && e.targetHandle === 'prompt-in'));
    assert.ok(events.some((e) => e.data.source === 'reverse-prompt' && e.data.reversePromptStatus === 'done'));

    // 2. Failure sets error status and clears generating
    mode = 'err';
    runner.startReversePrompt({ skillNodeId: 'sk-rp', sourceNodeId: 'img-1', outputNodeId: out.id });
    await new Promise((r) => setTimeout(r, 40));
    doc = board.loadCanvas();
    assert.equal(doc.nodes.find((n) => n.id === 'sk-rp').data.reversePrompt.status, 'error');
    assert.equal(doc.nodes.find((n) => n.id === out.id).data.generating, false);

    // 3. Cancel aborts running task and clears generating
    mode = 'hang';
    runner.startReversePrompt({ skillNodeId: 'sk-rp', sourceNodeId: 'img-1', outputNodeId: out.id });
    assert.equal(board.loadCanvas().nodes.find((n) => n.id === out.id).data.generating, true);
    const cancelled = runner.cancelReversePrompt({ skillNodeId: 'sk-rp' });
    assert.equal(cancelled.status, 'idle');
    await new Promise((r) => setTimeout(r, 20));
    doc = board.loadCanvas();
    assert.equal(doc.nodes.find((n) => n.id === 'sk-rp').data.reversePrompt.status, 'idle');
    assert.equal(doc.nodes.find((n) => n.id === out.id).data.generating, false);

    // 4. Reconcile cleans up orphaned running reverse-prompt & generating prompt on restart
    board.saveCanvas({
      ...doc,
      nodes: doc.nodes.map((n) => {
        if (n.id === 'sk-rp') return { ...n, data: { ...n.data, reversePrompt: { ...n.data.reversePrompt, status: 'running' } } };
        if (n.id === out.id) return { ...n, data: { ...n.data, generating: true } };
        return n;
      }),
    });
    const fixed = board.reconcileInterruptedState();
    assert.ok(fixed.analysesFixed >= 1);
    doc = board.loadCanvas();
    assert.equal(doc.nodes.find((n) => n.id === 'sk-rp').data.reversePrompt.status, 'error');
    assert.equal(doc.nodes.find((n) => n.id === out.id).data.generating, false);

    // 5. HTTP endpoints respond cleanly via desktop-server
    const srv = await startDesktopServer({
      workspaceDir: tmpDir,
      port: 0,
      token: 'rp-tok',
      skillsCachePath: path.join(tmpDir, 'skills-cache.json'),
    });
    try {
      const cancelRes = await fetch(`${srv.origin}/api/skill/reverse-prompt/cancel`, {
        method: 'POST',
        headers: { 'X-Canvas-Token': 'rp-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '', skillNodeId: 'sk-rp' }),
      });
      // No open board yet returns 400 (expected), route itself is registered (never 404)
      assert.notEqual(cancelRes.status, 404);
      const startRes = await fetch(`${srv.origin}/api/skill/reverse-prompt`, {
        method: 'POST',
        headers: { 'X-Canvas-Token': 'rp-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: '', skillNodeId: 'sk-rp' }),
      });
      assert.notEqual(startRes.status, 404);
    } finally {
      await srv.close();
    }
  } finally {
    safeRmDir(tmpDir);
  }
});
