import assert from 'node:assert/strict';
import test from 'node:test';
import {
  autoLayoutNodes,
  resolveGenerateInputs,
  topoSortGenerateNodes,
  validateEdge,
} from '../server/dag.mjs';
import { buildAgyInstruction } from '../server/providers/antigravity-cli.mjs';
import { buildCodexInstruction } from '../server/providers/codex-cli.mjs';
import { PROVIDER_SPECS } from '../server/providers/index.mjs';

test('validateEdge enforces channel types and rejects cycles', () => {
  const nodes = [
    { id: 'p1', type: 'prompt', position: { x: 0, y: 0 }, data: { text: 'a' } },
    { id: 'i1', type: 'image', position: { x: 0, y: 200 }, data: {} },
    { id: 'c1', type: 'concat', position: { x: 200, y: 0 }, data: {} },
    { id: 'g1', type: 'generate', position: { x: 400, y: 0 }, data: {} },
    { id: 'g2', type: 'generate', position: { x: 800, y: 0 }, data: {} },
  ];
  const edges = [
    { id: 'e1', source: 'p1', sourceHandle: 'prompt-out', target: 'c1', targetHandle: 'prompt-in' },
    { id: 'e2', source: 'c1', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'prompt-in' },
    { id: 'e3', source: 'g1', sourceHandle: 'image-out', target: 'g2', targetHandle: 'image-in' },
  ];

  // Valid image -> generate
  assert.equal(
    validateEdge(nodes, edges, {
      source: 'i1',
      sourceHandle: 'image-out',
      target: 'g1',
      targetHandle: 'image-in',
    }).valid,
    true
  );

  // Type mismatch: prompt -> image-in
  const mismatch = validateEdge(nodes, edges, {
    source: 'p1',
    sourceHandle: 'prompt-out',
    target: 'g1',
    targetHandle: 'image-in',
  });
  assert.equal(mismatch.valid, false);
  assert.match(mismatch.reason, /类型不匹配/);

  // Cycle: g2 -> g1
  const cycle = validateEdge(nodes, edges, {
    source: 'g2',
    sourceHandle: 'image-out',
    target: 'g1',
    targetHandle: 'image-in',
  });
  assert.equal(cycle.valid, false);
  assert.match(cycle.reason, /循环/);
});

test('resolveGenerateInputs merges prompt chains, negative prompts, and upstream generate image', () => {
  const nodes = [
    { id: 'p1', type: 'prompt', position: { x: 0, y: 10 }, data: { title: '主体', role: 'main', text: '赛博猫' } },
    { id: 'p2', type: 'prompt', position: { x: 0, y: 120 }, data: { title: '风格', role: 'style', text: '霓虹赛博朋克' } },
    { id: 'p-neg', type: 'prompt', position: { x: 0, y: 240 }, data: { title: '负向', role: 'negative', text: '模糊, 水印' } },
    { id: 'c1', type: 'concat', position: { x: 250, y: 50 }, data: { separator: ', ', extraText: '高细节' } },
    { id: 'i1', type: 'image', position: { x: 250, y: 300 }, data: { title: '线稿', role: 'composition', assetId: 'a1' } },
    {
      id: 'g1',
      type: 'generate',
      position: { x: 520, y: 100 },
      data: {
        title: '初稿',
        provider: 'codex-cli',
        model: 'gpt-6-astra',
        aspectRatio: '16:9',
        extraPrompt: '柔光',
        versions: [{ id: 'v1', assetId: 'a-gen1', url: 'http://127.0.0.1/a-gen1' }],
        activeVersionId: 'v1',
      },
    },
    {
      id: 'g2',
      type: 'generate',
      position: { x: 900, y: 100 },
      data: {
        title: '精修',
        provider: 'antigravity-chat',
        aspectRatio: '1:1',
        extraPrompt: '加上雨滴反光',
      },
    },
  ];
  const edges = [
    { id: 'e1', source: 'p1', sourceHandle: 'prompt-out', target: 'c1', targetHandle: 'prompt-in' },
    { id: 'e2', source: 'p2', sourceHandle: 'prompt-out', target: 'c1', targetHandle: 'prompt-in' },
    { id: 'e3', source: 'c1', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'prompt-in' },
    { id: 'e4', source: 'p-neg', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'prompt-in' },
    { id: 'e5', source: 'i1', sourceHandle: 'image-out', target: 'g1', targetHandle: 'image-in' },
    { id: 'e6', source: 'g1', sourceHandle: 'image-out', target: 'g2', targetHandle: 'image-in' },
  ];

  const assets = {
    a1: { filePath: '/tmp/sketch.png', url: 'http://127.0.0.1/a1', mimeType: 'image/png' },
    'a-gen1': { filePath: '/tmp/gen1.png', url: 'http://127.0.0.1/a-gen1', mimeType: 'image/png' },
  };

  const res1 = resolveGenerateInputs(nodes, edges, 'g1', (id) => assets[id]);
  assert.equal(res1.mergedPrompt, '赛博猫, [风格] 霓虹赛博朋克, 高细节\n柔光');
  assert.equal(res1.negativePrompt, '模糊, 水印');
  assert.equal(res1.referenceImages.length, 1);
  assert.equal(res1.referenceImages[0].filePath, '/tmp/sketch.png');

  const res2 = resolveGenerateInputs(nodes, edges, 'g2', (id) => assets[id]);
  assert.equal(res2.mergedPrompt, '加上雨滴反光');
  assert.equal(res2.referenceImages.length, 1);
  assert.equal(res2.referenceImages[0].assetId, 'a-gen1');
  assert.equal(res2.referenceImages[0].role, 'upstream-output');
});

test('topoSortGenerateNodes batches independent nodes and orders dependencies', () => {
  const nodes = [
    { id: 'g1', type: 'generate', position: { x: 0, y: 0 }, data: {} },
    { id: 'g2', type: 'generate', position: { x: 0, y: 300 }, data: {} },
    { id: 'g3', type: 'generate', position: { x: 400, y: 150 }, data: {} },
  ];
  const edges = [
    { id: 'e1', source: 'g1', sourceHandle: 'image-out', target: 'g3', targetHandle: 'image-in' },
  ];
  const levels = topoSortGenerateNodes(nodes, edges, ['g3', 'g2', 'g1']);
  assert.deepEqual(levels, [['g1', 'g2'], ['g3']]);
});

test('autoLayoutNodes places layered columns without overlapping Y coordinates', () => {
  const nodes = [
    { id: 'p1', type: 'prompt', position: { x: 0, y: 0 }, data: {} },
    { id: 'p2', type: 'prompt', position: { x: 0, y: 0 }, data: {} },
    { id: 'g1', type: 'generate', position: { x: 0, y: 0 }, data: {} },
  ];
  const edges = [
    { id: 'e1', source: 'p1', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'prompt-in' },
    { id: 'e2', source: 'p2', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'prompt-in' },
  ];
  const laid = autoLayoutNodes(nodes, edges);
  const p1 = laid.find((n) => n.id === 'p1');
  const p2 = laid.find((n) => n.id === 'p2');
  const g1 = laid.find((n) => n.id === 'g1');
  assert.equal(p1.position.x, p2.position.x);
  assert.ok(g1.position.x > p1.position.x + 250);
  assert.ok(p2.position.y >= p1.position.y + 210);
});

test('autoLayoutNodes respects real measured tall portrait heights and joined panels without overlapping', () => {
  const nodes = [
    { id: 'tall-1', type: 'image', position: { x: 0, y: 0 }, measured: { width: 360, height: 640 }, data: {} },
    { id: 'tall-2', type: 'generate', position: { x: 0, y: 50 }, measured: { width: 360, height: 820 }, data: {} },
    { id: 'tall-3', type: 'generate', position: { x: 0, y: 100 }, measured: { width: 360, height: 500 }, data: {} },
    { id: 'wide-child', type: 'generate', position: { x: 0, y: 0 }, measured: { width: 420, height: 300 }, data: {} },
  ];
  const edges = [
    { id: 'e1', source: 'tall-1', sourceHandle: 'image-out', target: 'wide-child', targetHandle: 'any-in' },
  ];

  const laid = autoLayoutNodes(nodes, edges);
  const t1 = laid.find((n) => n.id === 'tall-1');
  const t2 = laid.find((n) => n.id === 'tall-2');
  const t3 = laid.find((n) => n.id === 'tall-3');
  const child = laid.find((n) => n.id === 'wide-child');

  assert.equal(t1.position.x, t2.position.x);
  assert.equal(t2.position.x, t3.position.x);
  // Each portrait node must clear the previous card's full measured height + floating label breathing gap
  assert.ok(t2.position.y >= t1.position.y + 640 + 60, `tall-2 overlapped tall-1: ${t1.position.y} vs ${t2.position.y}`);
  assert.ok(t3.position.y >= t2.position.y + 820 + 60, `tall-3 overlapped tall-2: ${t2.position.y} vs ${t3.position.y}`);
  assert.ok(child.position.x >= t1.position.x + 360 + 80, 'child column must clear parent column width');

  // External measuredSizes map overrides stale node.measured
  const overrideSizes = new Map([['tall-1', { width: 360, height: 950 }]]);
  const laidOverride = autoLayoutNodes(nodes, edges, { measuredSizes: overrideSizes });
  const o1 = laidOverride.find((n) => n.id === 'tall-1');
  const o2 = laidOverride.find((n) => n.id === 'tall-2');
  assert.ok(o2.position.y >= o1.position.y + 950 + 60);
});

test('validateEdge allows multi-source any-in channel on generate nodes while blocking cycles', () => {
  const nodes = [
    { id: 'p1', type: 'prompt', position: { x: 0, y: 0 }, data: { text: '氛围' } },
    { id: 'i1', type: 'image', position: { x: 0, y: 150 }, data: { assetId: 'a1' } },
    { id: 'i2', type: 'image', position: { x: 0, y: 300 }, data: { assetId: 'a2' } },
    { id: 'g1', type: 'generate', position: { x: 400, y: 120 }, data: {} },
    { id: 'g2', type: 'generate', position: { x: 800, y: 120 }, data: {} },
  ];
  const edges = [
    { id: 'e1', source: 'p1', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'any-in' },
    { id: 'e2', source: 'g1', sourceHandle: 'image-out', target: 'g2', targetHandle: 'any-in' },
  ];

  assert.equal(
    validateEdge(nodes, edges, {
      source: 'i1',
      sourceHandle: 'image-out',
      target: 'g1',
      targetHandle: 'any-in',
    }).valid,
    true
  );
  assert.equal(
    validateEdge(nodes, edges, {
      source: 'i2',
      sourceHandle: 'image-out',
      target: 'g1',
      targetHandle: 'any-in',
    }).valid,
    true
  );

  const cycle = validateEdge(nodes, edges, {
    source: 'g2',
    sourceHandle: 'image-out',
    target: 'g1',
    targetHandle: 'any-in',
  });
  assert.equal(cycle.valid, false);
  assert.match(cycle.reason, /循环/);
});

test('resolveGenerateInputs combines inlineRefs and multi-edge any-in reference images in order', () => {
  const nodes = [
    { id: 'p1', type: 'prompt', position: { x: 0, y: 0 }, data: { title: '风格', role: 'style', text: '黑金玻璃' } },
    { id: 'i1', type: 'image', position: { x: 0, y: 140 }, data: { title: '主体参考', role: 'subject', assetId: 'a-up1' } },
    { id: 'i2', type: 'image', position: { x: 0, y: 280 }, data: { title: '构图参考', role: 'composition', assetId: 'a-up2' } },
    {
      id: 'g1',
      type: 'generate',
      position: { x: 420, y: 120 },
      data: {
        title: '多图融合',
        extraPrompt: '把 @图1 的材质应用到 @图2 上，参考 @图3 构图',
        inlineRefs: [{ assetId: 'a-inline', url: 'http://127.0.0.1/inline', filename: 'mat.png', role: 'reference' }],
      },
    },
  ];
  const edges = [
    { id: 'e1', source: 'p1', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'any-in' },
    { id: 'e2', source: 'i1', sourceHandle: 'image-out', target: 'g1', targetHandle: 'any-in' },
    { id: 'e3', source: 'i2', sourceHandle: 'image-out', target: 'g1', targetHandle: 'any-in' },
  ];
  const assets = {
    'a-inline': { filePath: '/tmp/mat.png', url: 'http://127.0.0.1/inline', mimeType: 'image/png' },
    'a-up1': { filePath: '/tmp/subj.png', url: 'http://127.0.0.1/up1', mimeType: 'image/png' },
    'a-up2': { filePath: '/tmp/comp.png', url: 'http://127.0.0.1/up2', mimeType: 'image/png' },
  };

  const resolved = resolveGenerateInputs(nodes, edges, 'g1', (id) => assets[id]);
  assert.match(resolved.mergedPrompt, /黑金玻璃/);
  assert.match(resolved.mergedPrompt, /@图1/);
  assert.equal(resolved.count, 1);
  assert.equal(resolved.referenceImages.length, 3);
  assert.deepEqual(
    resolved.referenceImages.map((r) => ({ index: r.index, assetId: r.assetId })),
    [
      { index: 1, assetId: 'a-up1' },
      { index: 2, assetId: 'a-up2' },
      { index: 3, assetId: 'a-inline' },
    ]
  );

  nodes[3].data.count = 4;
  assert.equal(resolveGenerateInputs(nodes, edges, 'g1', (id) => assets[id]).count, 4);
  nodes[3].data.count = 9;
  assert.equal(resolveGenerateInputs(nodes, edges, 'g1', (id) => assets[id]).count, 4);
});

test('ConcatNode slotOrder controls mergedPrompt priority and appends new upstream prompts by Y position', () => {
  const nodes = [
    { id: 'p-a', type: 'prompt', position: { x: 0, y: 10 }, data: { title: '第一条', role: 'main', text: '赛博狐狸' } },
    { id: 'p-b', type: 'prompt', position: { x: 0, y: 120 }, data: { title: '第二条', role: 'style', text: '胶片颗粒' } },
    { id: 'p-c', type: 'prompt', position: { x: 0, y: 240 }, data: { title: '第三条', role: 'detail', text: '湿润霓虹地面' } },
    {
      id: 'c1',
      type: 'concat',
      position: { x: 300, y: 100 },
      data: { separator: ', ', extraText: '', slotOrder: ['p-b', 'p-a'] },
    },
    {
      id: 'g1',
      type: 'generate',
      position: { x: 650, y: 100 },
      data: { extraPrompt: '' },
    },
  ];
  const edges = [
    { id: 'e1', source: 'p-a', sourceHandle: 'prompt-out', target: 'c1', targetHandle: 'prompt-in' },
    { id: 'e2', source: 'p-b', sourceHandle: 'prompt-out', target: 'c1', targetHandle: 'prompt-in' },
    { id: 'e3', source: 'p-c', sourceHandle: 'prompt-out', target: 'c1', targetHandle: 'prompt-in' },
    { id: 'e4', source: 'c1', sourceHandle: 'prompt-out', target: 'g1', targetHandle: 'any-in' },
  ];

  const resolved = resolveGenerateInputs(nodes, edges, 'g1');
  assert.equal(resolved.mergedPrompt, '[风格] 胶片颗粒, 赛博狐狸, [细节] 湿润霓虹地面');
});

test('unified generate node preserves role downstream and acts as in-place uploaded img2img ref', () => {
  const nodes = [
    {
      id: 'g-up',
      type: 'generate',
      position: { x: 0, y: 80 },
      data: {
        title: '上传角色图',
        role: 'subject',
        extraPrompt: '换成冬季夜景穿搭',
        versions: [{ id: 'ver-u1', assetId: 'a-up', url: 'http://127.0.0.1/up', provider: 'upload' }],
        activeVersionId: 'ver-u1',
      },
    },
    {
      id: 'g-down',
      type: 'generate',
      position: { x: 420, y: 80 },
      data: { title: '下游融合', extraPrompt: '全身景别' },
    },
  ];
  const edges = [
    { id: 'e1', source: 'g-up', sourceHandle: 'image-out', target: 'g-down', targetHandle: 'any-in' },
  ];
  const assets = {
    'a-up': { filePath: '/tmp/up.png', url: 'http://127.0.0.1/up', mimeType: 'image/png' },
  };

  // Self img2img fallback uses uploaded activeVersion
  const selfResolved = resolveGenerateInputs(nodes, edges, 'g-up', (id) => assets[id]);
  assert.equal(selfResolved.referenceImages.length, 1);
  assert.equal(selfResolved.referenceImages[0].assetId, 'a-up');
  assert.equal(selfResolved.referenceImages[0].role, 'subject');

  // Downstream generate node receives upstream generate node's configured role
  const downResolved = resolveGenerateInputs(nodes, edges, 'g-down', (id) => assets[id]);
  assert.equal(downResolved.referenceImages.length, 1);
  assert.equal(downResolved.referenceImages[0].assetId, 'a-up');
  assert.equal(downResolved.referenceImages[0].role, 'subject');
});

test('slot-in-* target handle validates image channel and deterministically orders @图1 base before @图2 slot', () => {
  const nodes = [
    { id: 'p1', type: 'prompt', position: { x: 0, y: 0 }, data: { text: '提示词' } },
    {
      id: 'g-replace',
      type: 'generate',
      position: { x: 0, y: 40 }, // Higher on canvas than g-base, yet must STILL become @图2 because it connects to slot-in-replace
      data: {
        title: '新人物',
        versions: [{ id: 'v-rep', assetId: 'a-rep', url: 'http://127.0.0.1/rep', provider: 'upload' }],
        activeVersionId: 'v-rep',
      },
    },
    {
      id: 'g-base',
      type: 'generate',
      position: { x: 0, y: 400 },
      data: {
        title: '原图',
        versions: [{ id: 'v-base', assetId: 'a-base', url: 'http://127.0.0.1/base', provider: 'upload' }],
        activeVersionId: 'v-base',
      },
    },
    {
      id: 'g-target',
      type: 'generate',
      position: { x: 460, y: 200 },
      data: {
        title: '替换人物',
        extraPrompt: '将 @图1 中的核心人物替换为 @图2 中的人物主体',
        inputSlot: {
          kind: 'replace-character',
          handleId: 'slot-in-replace',
          label: '新人物图',
          hint: '连入或上传替换人物图',
        },
      },
    },
  ];
  const edges = [
    { id: 'e-base', source: 'g-base', sourceHandle: 'image-out', target: 'g-target', targetHandle: 'any-in' },
    { id: 'e-slot', source: 'g-replace', sourceHandle: 'image-out', target: 'g-target', targetHandle: 'slot-in-replace' },
  ];
  const assets = {
    'a-base': { filePath: '/tmp/base.png', url: 'http://127.0.0.1/base', mimeType: 'image/png' },
    'a-rep': { filePath: '/tmp/rep.png', url: 'http://127.0.0.1/rep', mimeType: 'image/png' },
  };

  // Prompt cannot connect to image replacement slot
  const badEdge = validateEdge(nodes, edges, {
    source: 'p1',
    sourceHandle: 'prompt-out',
    target: 'g-target',
    targetHandle: 'slot-in-replace',
  });
  assert.equal(badEdge.valid, false);
  assert.match(badEdge.reason, /类型不匹配/);

  // Image can connect to replacement slot
  const okEdge = validateEdge(nodes, [], {
    source: 'g-replace',
    sourceHandle: 'image-out',
    target: 'g-target',
    targetHandle: 'slot-in-replace',
  });
  assert.equal(okEdge.valid, true);

  // Ordering: any-in base image is ALWAYS @图1, slot-in-replace is ALWAYS @图2 with slot role
  const resolved = resolveGenerateInputs(nodes, edges, 'g-target', (id) => assets[id]);
  assert.equal(resolved.referenceImages.length, 2);
  assert.deepEqual(
    resolved.referenceImages.map((r) => ({
      index: r.index,
      assetId: r.assetId,
      slotHandle: r.slotHandle,
      role: r.role,
    })),
    [
      { index: 1, assetId: 'a-base', slotHandle: null, role: 'upstream-output' },
      { index: 2, assetId: 'a-rep', slotHandle: 'slot-in-replace', role: '新人物图' },
    ]
  );
});

test('resolveGenerateInputs and CLI builders propagate image resolution (1K/2K/4K) cleanly', () => {
  const nodes = [
    {
      id: 'g-res',
      type: 'generate',
      position: { x: 0, y: 0 },
      data: {
        title: '高清测试',
        extraPrompt: 'minimalist lamp',
        aspectRatio: '16:9',
        resolution: '2K',
        count: 2,
      },
    },
  ];
  const resolved = resolveGenerateInputs(nodes, [], 'g-res', () => null);
  assert.equal(resolved.resolution, '2K');
  assert.equal(resolved.aspectRatio, '16:9');
  assert.equal(resolved.count, 2);

  const agy2k = buildAgyInstruction({
    prompt: 'minimalist lamp',
    aspectRatio: '16:9',
    resolution: '2K',
    referenceImages: [],
  });
  assert.match(agy2k, /Target output resolution: 2K high resolution/);
  const agyAuto = buildAgyInstruction({
    prompt: 'minimalist lamp',
    aspectRatio: 'auto',
    resolution: 'auto',
    referenceImages: [],
  });
  assert.doesNotMatch(agyAuto, /Target output resolution/);

  const codex4k = buildCodexInstruction({
    prompt: 'minimalist lamp',
    aspectRatio: '16:9',
    resolution: '4K',
    referenceImages: [],
  });
  assert.match(codex4k, /Target output resolution: 4K ultra-high resolution/);

  // Provider capability specs accurately advertise native CLI max resolutions so UI hides unsupported 2K/4K
  const agySpec = PROVIDER_SPECS.find((s) => s.id === 'antigravity-cli');
  const codexSpec = PROVIDER_SPECS.find((s) => s.id === 'codex-cli');
  assert.deepEqual(agySpec?.capabilities?.supportedResolutions, ['1K']);
  assert.deepEqual(codexSpec?.capabilities?.supportedResolutions, ['1K']);
});
