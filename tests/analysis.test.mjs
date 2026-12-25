import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AnalysisRunner, buildAnalysisInstruction, parseAnalysisOutput } from '../server/analysis.mjs';
import { getAnalysisOutputText, resolveGenerateInputs, validateEdge } from '../server/dag.mjs';
import { auxReferenceRule } from '../server/providers/utils.mjs';
import { BoardStorage } from '../server/storage.mjs';

const DIMS = [
  { key: 'pose', label: '人物动作', prompt: '人物侧身回眸，单手扶额' },
  { key: 'style', label: '画面风格', prompt: '日系赛璐璐动画插画' },
  { key: 'lighting', label: '光影效果', prompt: '黄昏逆光轮廓光' },
];

test('analysis instruction demands subject-agnostic transferable attributes', () => {
  const text = buildAnalysisInstruction('/tmp/x.png');
  for (const key of ['pose', 'style', 'linework', 'composition', 'lighting', 'color']) {
    assert.ok(text.includes(`"${key}"`), `missing dimension ${key}`);
  }
  assert.ok(!text.includes('"subject"') && !text.includes('"scene"'));
  assert.match(text, /主体零泄露/);
  assert.match(text, /不是复刻/);
});

test('parseAnalysisOutput extracts last valid JSON from noisy CLI text', () => {
  const noisy = [
    'Sure: {"note": "draft"}',
    '```json',
    '{"dimensions":[{"key":"style","prompt":"赛博霓虹, 高对比"},{"key":"pose","prompt":"人物蹲坐"},{"key":"subject","prompt":"旧维度应被丢弃"}]}',
    '```',
  ].join('\n');
  assert.deepEqual(parseAnalysisOutput(noisy), [
    { key: 'pose', label: '人物动作', prompt: '人物蹲坐' },
    { key: 'style', label: '画面风格', prompt: '赛博霓虹, 高对比' },
  ]);
  assert.deepEqual(parseAnalysisOutput('{"dimensions":{"linework":"粗细变化勾线"}}'), [
    { key: 'linework', label: '线条笔触', prompt: '粗细变化勾线' },
  ]);
  assert.equal(parseAnalysisOutput('no json here'), null);
});

test('image node emits tagged auxiliary text per analysis handle', () => {
  const node = { id: 'img', type: 'generate', data: { analysis: { status: 'done', dimensions: DIMS } } };
  assert.equal(getAnalysisOutputText(node, 'prompt-out-style'), '[画风参考] 日系赛璐璐动画插画');
  assert.equal(
    getAnalysisOutputText(node, 'prompt-out-all'),
    '[动作参考] 人物侧身回眸，单手扶额\n[画风参考] 日系赛璐璐动画插画\n[光影参考] 黄昏逆光轮廓光'
  );
  assert.equal(getAnalysisOutputText(node, 'prompt-out-missing'), '');
  assert.equal(getAnalysisOutputText(node, 'image-out'), '');
});

test('single dimension from image A + subject image B: A contributes text only, B is the reference', () => {
  const nodes = [
    {
      id: 'A',
      type: 'generate',
      position: { x: 0, y: 0 },
      data: {
        versions: [{ id: 'v1', assetId: 'asset-A', provider: 'upload' }],
        activeVersionId: 'v1',
        analysis: { status: 'done', dimensions: DIMS },
      },
    },
    { id: 'cat', type: 'generate', position: { x: 0, y: 600 }, data: { role: 'subject', versions: [{ id: 'v2', assetId: 'asset-cat', provider: 'upload' }], activeVersionId: 'v2' } },
    { id: 'g1', type: 'generate', position: { x: 450, y: 0 }, data: { versions: [] } },
  ];
  const edges = [
    { id: 'e1', source: 'A', sourceHandle: 'prompt-out-style', target: 'g1', targetHandle: 'any-in' },
    { id: 'e2', source: 'A', sourceHandle: 'prompt-out-pose', target: 'g1', targetHandle: 'any-in' },
    { id: 'e3', source: 'cat', sourceHandle: 'image-out', target: 'g1', targetHandle: 'any-in' },
  ];
  assert.equal(validateEdge(nodes, [], { source: 'A', sourceHandle: 'prompt-out-lighting', target: 'g1', targetHandle: 'any-in' }).valid, true);

  const resolved = resolveGenerateInputs(nodes, edges, 'g1', (id) => ({ filePath: `/tmp/${id}.png` }));
  // A's image must NOT leak in as a reference — only its analysis text
  assert.deepEqual(resolved.referenceImages.map((r) => r.assetId), ['asset-cat']);
  assert.ok(resolved.mergedPrompt.includes('[画风参考] 日系赛璐璐动画插画'));
  assert.ok(resolved.mergedPrompt.includes('[动作参考] 人物侧身回眸，单手扶额'));
  assert.ok(!resolved.mergedPrompt.includes('黄昏'));

  const rule = auxReferenceRule(resolved.mergedPrompt, resolved.referenceImages);
  assert.match(rule, /main subject comes from the attached reference image/);
  assert.equal(auxReferenceRule('普通提示词', resolved.referenceImages), null);
});

test('AnalysisRunner stores analysis on the image node itself and broadcasts', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-analysis-'));
  const storage = new BoardStorage(dir, { name: 't' });
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
  );
  const asset = storage.saveAssetFromBuffer(png, { filename: 'a.png', mimeType: 'image/png' });
  const canvas = storage.loadCanvas();
  canvas.nodes = [
    {
      id: 'img',
      type: 'generate',
      position: { x: 0, y: 0 },
      data: {
        provider: 'antigravity-cli',
        versions: [{ id: 'v1', assetId: asset.assetId, file: asset.file }],
        activeVersionId: 'v1',
        analysis: { expanded: true },
      },
    },
    { id: 'empty', type: 'generate', position: { x: 0, y: 500 }, data: { versions: [] } },
  ];
  canvas.edges = [];
  storage.saveCanvas(canvas);

  const events = [];
  let calledWith = null;
  const runner = new AnalysisRunner({
    storage,
    broadcast: (event, data) => events.push({ event, data }),
    analyze: async (args) => {
      calledWith = args;
      return { dimensions: DIMS, engine: 'agy', model: '' };
    },
  });

  assert.equal(runner.start({ nodeId: 'img' }).status, 'analyzing');
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(calledWith.imagePath, asset.filePath);
  const node = storage.loadCanvas().nodes.find((n) => n.id === 'img');
  assert.equal(node.data.analysis.status, 'done');
  assert.equal(node.data.analysis.dimensions.length, 3);
  assert.equal(node.data.analysis.assetId, asset.assetId);
  assert.equal(node.data.analysis.expanded, true, 'UI collapse state is preserved');
  assert.ok(events.length >= 2 && events.every((e) => e.event === 'canvas:updated' && e.data.source === 'analysis'));

  assert.throws(() => runner.start({ nodeId: 'empty' }), /还没有图片/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('AnalysisRunner prioritizes configStore analysisProvider and analysisModel over node settings', async () => {
  const { ConfigStore } = await import('../server/config-store.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nc-analysis-cfg-'));
  try {
    const configStore = new ConfigStore(dir, { persistPointer: false });
    configStore.updateConfig({
      analysisProvider: 'codex-cli',
      analysisModel: 'gpt-6.1-terra',
    });
    const storage = new BoardStorage(path.join(dir, 'board'), { name: 'cfg-test' });
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64'
    );
    const asset = storage.saveAssetFromBuffer(png, { filename: 'b.png', mimeType: 'image/png' });
    const canvas = storage.loadCanvas();
    canvas.nodes = [
      {
        id: 'img-cfg',
        type: 'generate',
        position: { x: 0, y: 0 },
        data: {
          provider: 'antigravity-cli',
          model: 'gemini-4-neon-high',
          versions: [{ id: 'v1', assetId: asset.assetId, file: asset.file }],
          activeVersionId: 'v1',
        },
      },
    ];
    canvas.edges = [];
    storage.saveCanvas(canvas);

    let calledWith = null;
    const runner = new AnalysisRunner({
      storage,
      configStore,
      broadcast: () => {},
      analyze: async (args) => {
        calledWith = args;
        return { dimensions: DIMS, engine: 'Codex', model: 'gpt-6.1-terra' };
      },
    });

    runner.start({ nodeId: 'img-cfg' });
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(calledWith.provider, 'codex-cli');
    assert.equal(calledWith.model, 'gpt-6.1-terra');
    const saved = storage.loadCanvas().nodes.find((n) => n.id === 'img-cfg');
    assert.equal(saved.data.analysis.engine, 'Codex');
    assert.equal(saved.data.analysis.model, 'gpt-6.1-terra');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
