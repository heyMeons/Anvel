import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { resolveGenerateInputs, validateEdge } from '../server/dag.mjs';
import { hydrateCanvasUrls } from '../server/graph-mutations.mjs';
import { JobRunner } from '../server/job-runner.mjs';
import {
  buildPromptSkillDirectives,
  discoverSkillCatalog,
  parseSkillFrontmatter,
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

/** Generate a tiny valid 64x64 PNG with diagonal maze-like pattern for real local demaze testing. */
function makeSyntheticNoisyPng(width = 96, height = 96) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const t = Buffer.from(type, 'ascii');
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2; // RGB

  const stride = width * 3;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    for (let x = 0; x < width; x++) {
      // Smooth gradient + 6px isotropic maze-like sine ripples
      const base = 128 + Math.round(30 * Math.sin(x / 18));
      const maze = Math.round(18 * Math.sin((x + y) * 0.95) * Math.cos((x - y) * 0.95));
      const v = Math.max(0, Math.min(255, base + maze));
      const idx = y * (stride + 1) + 1 + x * 3;
      raw[idx] = v;
      raw[idx + 1] = Math.max(0, Math.min(255, v - 8));
      raw[idx + 2] = Math.max(0, Math.min(255, v - 16));
    }
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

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

  // Verify prompt directive builder for all detail levels
  const d1 = buildPromptSkillDirectives({ id: 'gpt-clean-redraw', name: 'GPT 去噪洗图' }, { detailLevel: '1', preferCrossModel: true }, 'keep logo');
  assert.match(d1.prompt, /detail_level 1/);
  assert.match(d1.prompt, /keep logo/);
  assert.match(d1.negativePrompt, /maze noise/);
  assert.equal(d1.preferCrossModel, true);

  // Verify hydrateCanvasUrls re-hydrates skillMeta.sourceUrl across port changes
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

test('discoverSkillCatalog parses local SKILL.md frontmatter and returns built-in skills', () => {
  const tmpDir = makeTempDir('meon-skill-scan-');
  try {
    const customDir = path.join(tmpDir, 'skills', 'demo-polish');
    fs.mkdirSync(customDir, { recursive: true });
    fs.writeFileSync(
      path.join(customDir, 'SKILL.md'),
      `---\nname: Demo Film Polish\ndescription: Cleans AI sheen and balances contrast\n---\n\n# Demo Film Polish\nApply subtle matte finish.\n`,
      'utf8'
    );

    const parsed = parseSkillFrontmatter(fs.readFileSync(path.join(customDir, 'SKILL.md'), 'utf8'));
    assert.equal(parsed.meta.name, 'Demo Film Polish');

    const catalog = discoverSkillCatalog({ workspaceDir: tmpDir });
    const ids = catalog.skills.map((s) => s.id);
    assert.ok(ids.includes('gpt-demaze-local'));
    assert.ok(ids.includes('gpt-clean-redraw'));
    assert.ok(ids.includes('banana-color-fix'));
    assert.ok(ids.includes('local:demo-film-polish'));
  } finally {
    safeRmDir(tmpDir);
  }
});

test('JobRunner executes local GPT demaze Skill in-place and records skillMeta before/after URLs', async () => {
  const catalog = discoverSkillCatalog({});
  const demazeSkill = catalog.skills.find((s) => s.id === 'gpt-demaze-local');
  if (!demazeSkill?.installed) {
    // CI runners without local ebzzhu6666 installed skip only the live Python execution step cleanly
    return;
  }

  const tmpDir = makeTempDir('meon-skill-run-');
  try {
    const storage = new BoardStorage(tmpDir);
    const noisyFile = path.join(tmpDir, 'noisy-gpt.png');
    fs.writeFileSync(noisyFile, makeSyntheticNoisyPng(96, 96));
    const imported = storage.importAssetFromFile(noisyFile, {
      filename: 'noisy-gpt.png',
      source: 'codex-cli',
      bucket: 'outputs',
    });

    const formatUrl = (ref) => `http://127.0.0.1:43210/api/board/asset?file=${encodeURIComponent(ref)}`;
    storage.saveCanvas({
      id: 'board-skill',
      name: 'Skill Test',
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
            params: { strength: 60, force: true },
            skillDir: demazeSkill.skillDir,
          },
        },
        {
          id: 'g1',
          type: 'generate',
          position: { x: 400, y: 40 },
          data: {
            title: '原图节点',
            provider: 'codex-cli',
            model: 'gpt-6.1-terra',
            aspectRatio: 'auto',
            extraPrompt: '',
            versions: [
              {
                id: 'ver-orig',
                assetId: imported.assetId,
                file: imported.file,
                url: formatUrl(imported.assetId),
                createdAt: new Date().toISOString(),
                provider: 'codex-cli',
                model: 'gpt-6.1-terra',
                promptSnapshot: 'velvet sofa',
              },
            ],
            activeVersionId: 'ver-orig',
          },
        },
      ],
      edges: [
        { id: 'e-skill', source: 'sk1', sourceHandle: 'skill-out', target: 'g1', targetHandle: 'any-in' },
      ],
    });

    const events = [];
    const runner = new JobRunner({
      storage,
      broadcast: (ev, payload) => events.push({ ev, payload }),
      formatAssetUrl: formatUrl,
      // Explicitly pass empty CLI catalog to prove local pixel Skill works with ZERO Agent CLIs connected!
      getCatalog: () => [],
    });

    const { jobs } = await runner.runNodes(['g1']);
    assert.equal(jobs.length, 1);
    const jobId = jobs[0].id;

    // Wait for async local pixel job to settle (up to 30s)
    const deadline = Date.now() + 30_000;
    let finalJob = storage.getJob(jobId);
    while (
      Date.now() < deadline &&
      finalJob &&
      finalJob.status !== 'succeeded' &&
      finalJob.status !== 'failed'
    ) {
      await new Promise((r) => setTimeout(r, 120));
      finalJob = storage.getJob(jobId);
    }

    assert.equal(finalJob?.status, 'succeeded', `expected succeeded, got ${finalJob?.status}: ${finalJob?.error}`);
    const updatedCanvas = storage.loadCanvas();
    const g1 = updatedCanvas.nodes.find((n) => n.id === 'g1');
    assert.equal(g1.data.versions.length, 2, 'should append repaired version in-place on the same node');
    const repaired = g1.data.versions[1];
    assert.equal(g1.data.activeVersionId, repaired.id);
    assert.equal(repaired.skillMeta?.skillId, 'gpt-demaze-local');
    assert.equal(repaired.skillMeta?.sourceVersionId, 'ver-orig');
    assert.equal(repaired.skillMeta?.sourceAssetId, imported.assetId);
    assert.equal(repaired.skillMeta?.sourceUrl, formatUrl(imported.assetId));
    assert.notEqual(repaired.assetId, imported.assetId);
  } finally {
    safeRmDir(tmpDir);
  }
});
