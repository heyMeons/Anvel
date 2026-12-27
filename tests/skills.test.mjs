import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  buildPersonDetectionInstruction,
  createVisionProxyImage,
  downgradeToFastModel,
  parsePersonDetectionOutput,
} from '../server/analysis.mjs';
import { resolveGenerateInputs, validateEdge } from '../server/dag.mjs';
import { hydrateCanvasUrls } from '../server/graph-mutations.mjs';
import { JobRunner } from '../server/job-runner.mjs';
import {
  decodeImageFile,
  decodePng,
  encodeImageFile,
  encodePng,
} from '../server/pixel-codec.mjs';
import {
  demazeRgbaImage,
  fixBananaColorDriftRgba,
  lockColorAndCleanArtifactsRgba,
} from '../server/pixel-repair.mjs';
import {
  MATERIAL_REGEN_PERSON_CLAUSE,
  MATERIAL_REGEN_PRODUCT_CLAUSE,
  MATERIAL_REGEN_STYLE_LOCK_CLAUSE,
  buildMaterialRegenAnalysisInstruction,
  buildPromptSkillDirectives,
  compileMaterialRegenPrompt,
  discoverSkillCatalog,
  parseMaterialRegenAnalysis,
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

    const catalog = discoverSkillCatalog({ workspaceDir: tmpDir });
    assert.equal(catalog.skills.length, 6, 'must expose ONLY the 6 curated built-in skills');
    for (const s of catalog.skills) {
      assert.equal(s.source, 'builtin');
      assert.equal(s.installed, true);
      assert.equal(s.installHint, null);
    }
    assert.ok(catalog.skills.some((s) => s.id === 'material-regen-denoise' && s.mode === 'analyze-then-generate'));
    assert.ok(catalog.skills.some((s) => s.id === 'hd-upscale' && s.category === 'repair'));
    assert.ok(catalog.skills.some((s) => s.id === 'character-turnaround' && s.category === 'enhance'));
    assert.equal(
      catalog.skills.some((s) => s.id.startsWith('local:') || s.name === 'Demo Film Polish'),
      false,
      'must never auto-scan or inject local SKILL.md files'
    );

    const hdDir = buildPromptSkillDirectives(
      catalog.skills.find((s) => s.id === 'hd-upscale'),
      { clarity: 'ultra', lockColor: true },
      ''
    );
    assert.match(hdDir.prompt, /高清修复/);
    assert.match(hdDir.prompt, /商业印刷级超清/);

    const turnDir = buildPromptSkillDirectives(
      catalog.skills.find((s) => s.id === 'character-turnaround'),
      { bgStyle: 'white', poseStyle: 'a-pose' },
      ''
    );
    assert.match(turnDir.prompt, /三视图/);
    assert.match(turnDir.prompt, /A-Pose/);
    assert.match(turnDir.prompt, /纯白色/);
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
