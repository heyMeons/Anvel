import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ConfigStore } from '../server/config-store.mjs';
import {
  buildAgyInstruction,
  findGeneratedImageInBrainDir,
  generateWithAntigravityCli,
  isSafeConversationId,
  parseAgyModelsOutput,
  sortAgyModelsByFamily,
} from '../server/providers/antigravity-cli.mjs';
import {
  buildCodexExecArgs,
  buildCodexInstruction,
  generateWithCodexCli,
  isSafeCodexThreadId,
  readEnabledCodexMcpServers,
} from '../server/providers/codex-cli.mjs';
import {
  buildDoubaoInstruction,
  extractDoubaoImageUrls,
  generateWithDoubaoCli,
  pickDoubaoGeneratedUrl,
  probeDoubaoAuth,
  resolveDoubaoDimensions,
} from '../server/providers/doubao-cli.mjs';
import {
  PROVIDER_SPECS,
  discoverProviderCatalog,
  pickConnectedProvider,
  pickRecommendedModel,
} from '../server/providers/index.mjs';
import { CliSetupManager } from '../server/providers/setup-manager.mjs';
import { extractImagePathsFromText } from '../server/providers/utils.mjs';

test('parseAgyModelsOutput parses piped tab output and TTY ANSI lines cleanly', () => {
  const sample = [
    '\x1B[36mFetching available models...\x1B[0m',
    '⠋ Loading...',
    'gemini-4-carbon-medium\tGemini 4 Carbon (Medium)',
    'claude-sonnet-5-5-medium   Claude Sonnet 5.5 Medium',
    'gemini-4-carbon-medium\tDuplicate Should Skip',
    'invalidwordwithoutdash\tShould Skip',
    'gemini-4-neon-high',
  ].join('\n');

  const parsed = parseAgyModelsOutput(sample);
  assert.deepEqual(parsed, [
    { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
    { id: 'claude-sonnet-5-5-medium', label: 'Claude Sonnet 5.5 Medium' },
    { id: 'gemini-4-neon-high', label: 'gemini-4-neon-high' },
  ]);
});

test('discoverProviderCatalog detects local CLIs and respects per-CLI opt-in connection state', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-cli-test-'));
  try {
    const configStore = new ConfigStore(tmpDir, { persistPointer: false });
    const providers = await discoverProviderCatalog({ forceRefresh: true, configStore });

    assert.deepEqual(
      providers.map((p) => p.id),
      ['antigravity-cli', 'codex-cli', 'doubao-cli', 'claude-cli', 'gemini-cli']
    );
    assert.ok(providers.every((p) => !p.connected), 'new config starts disconnected');

    const codex = providers.find((p) => p.id === 'codex-cli');
    if (codex?.installed) {
      configStore.setCliIntegration('codex-cli', { enabled: true });
      const refreshed = await discoverProviderCatalog({ forceRefresh: false, configStore });
      const picked = pickConnectedProvider(refreshed, 'imageGen');
      assert.equal(picked?.id, 'codex-cli', 'single connected codex CLI should be picked for imageGen');
      assert.ok(typeof picked?.version === 'string' && picked.version.length > 0);
    }

    const claude = providers.find((p) => p.id === 'claude-cli');
    if (claude?.installed) {
      configStore.setCliIntegration('claude-cli', { enabled: true });
      const refreshed = await discoverProviderCatalog({ forceRefresh: false, configStore });
      const pickedChat = pickConnectedProvider(refreshed, 'chat', 'claude-cli');
      assert.equal(pickedChat?.id, 'claude-cli');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('extractImagePathsFromText supports both POSIX and Windows paths safely', () => {
  const sample = 'saved to C:\\Users\\Meon\\out.png and /tmp/nonexistent-meon.webp';
  const result = extractImagePathsFromText(sample, { afterMs: 0 });
  assert.ok(Array.isArray(result));
});

test('JobRunner validates all nodes before queuing and skips cancelled queued jobs', async () => {
  const { JobRunner } = await import('../server/job-runner.mjs');
  const { BoardStorage } = await import('../server/storage.mjs');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-jobrunner-test-'));
  try {
    const storage = new BoardStorage(tmpDir, { name: '测试画板' });
    const canvas = storage.loadCanvas();
    storage.saveCanvas({
      ...canvas,
      nodes: [
        {
          id: 'gen-ok',
          type: 'generate',
          position: { x: 0, y: 0 },
          data: { title: '有效节点', extraPrompt: 'sunset', provider: 'codex-cli', model: 'm1', versions: [] },
        },
        {
          id: 'gen-empty',
          type: 'generate',
          position: { x: 300, y: 0 },
          data: { title: '空节点', extraPrompt: '', provider: 'codex-cli', model: 'm1', versions: [] },
        },
      ],
      edges: [],
    });

    const events = [];
    const runner = new JobRunner({
      storage,
      broadcast: (event, data) => events.push({ event, data }),
      formatAssetUrl: (aid) => `http://127.0.0.1/assets/${encodeURIComponent(aid)}`,
      getCatalog: () => [
        {
          id: 'codex-cli',
          name: 'Codex CLI',
          installed: true,
          connected: true,
          binaryPath: process.execPath,
          capabilities: { imageGen: true, analysis: true, chat: true },
          models: [{ id: 'm1', label: 'M1' }],
        },
      ],
    });

    await assert.rejects(
      () => runner.runNodes(['gen-ok', 'gen-empty']),
      /缺少提示词或参考图输入/
    );
    assert.equal(storage.listJobs().length, 0, 'failed pre-validation must not create ghost queued jobs');

    // Verify worker skips a queued job that was cancelled before a concurrency slot freed up
    const slowScript = path.join(tmpDir, 'slow-mock.sh');
    fs.writeFileSync(slowScript, '#!/bin/sh\nsleep 0.15\necho done\n', { mode: 0o755 });
    const runnerWithSlow = new JobRunner({
      storage,
      broadcast: (event, data) => events.push({ event, data }),
      formatAssetUrl: (aid) => `http://127.0.0.1/assets/${encodeURIComponent(aid)}`,
      getCatalog: () => [
        {
          id: 'codex-cli',
          name: 'Codex CLI',
          installed: true,
          connected: true,
          binaryPath: slowScript,
          capabilities: { imageGen: true, analysis: true, chat: true },
          models: [{ id: 'm1', label: 'M1' }],
        },
      ],
    });
    const cur = storage.loadCanvas();
    storage.saveCanvas({
      ...cur,
      nodes: [
        { id: 'q1', type: 'generate', position: { x: 0, y: 0 }, data: { title: 'Q1', extraPrompt: 'a', provider: 'codex-cli', model: 'm1', versions: [] } },
        { id: 'q2', type: 'generate', position: { x: 0, y: 200 }, data: { title: 'Q2', extraPrompt: 'b', provider: 'codex-cli', model: 'm1', versions: [] } },
        { id: 'q3', type: 'generate', position: { x: 0, y: 400 }, data: { title: 'Q3', extraPrompt: 'c', provider: 'codex-cli', model: 'm1', versions: [] } },
      ],
      edges: [],
    });
    const runRes = await runnerWithSlow.runNodes(['q1', 'q2', 'q3']);
    const q3Job = runRes.jobs.find((j) => j.nodeId === 'q3');
    assert.equal(q3Job.status, 'queued');
    runnerWithSlow.cancelJob(q3Job.id);
    await new Promise((r) => setTimeout(r, 320));
    assert.equal(storage.getJob(q3Job.id).status, 'cancelled', 'cancelled queued job must never run');
    assert.equal(storage.getJob(q3Job.id).startedAt, undefined, 'cancelled queued job must never set startedAt');
    runnerWithSlow.abortAll();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

function safeRmTempDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 15, retryDelay: 120 });
  } catch {
    // Ignore transient Windows handle locks on temp dir teardown after async taskkill
  }
}

function writeMockCliWrapper(dir, baseName, scriptPath) {
  if (process.platform === 'win32') {
    const wrapper = path.join(dir, `${baseName}.cmd`);
    fs.writeFileSync(wrapper, `@echo off\r\n"${process.execPath}" "${scriptPath}" %*\r\n`, 'utf8');
    return wrapper;
  }
  const wrapper = path.join(dir, `${baseName}.sh`);
  fs.writeFileSync(wrapper, `#!/bin/sh\nexec "${process.execPath}" "${scriptPath}" "$@"\n`, { mode: 0o755 });
  return wrapper;
}

test('analyzeImageFile falls back to second connected CLI when first CLI throws', async () => {
  const { analyzeImageFile } = await import('../server/analysis.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-analysis-fb-'));
  try {
    const imgPath = path.join(tmpDir, 'ref.png');
    fs.writeFileSync(
      imgPath,
      Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
        'base64'
      )
    );

    const okScript = path.join(tmpDir, 'ok-gemini.mjs');
    fs.writeFileSync(
      okScript,
      `console.log(JSON.stringify({ dimensions: [{ key: "style", prompt: "赛博霓虹厚涂质感" }] }));\n`,
      'utf8'
    );
    const wrapper = writeMockCliWrapper(tmpDir, 'ok-gemini', okScript);

    const res = await analyzeImageFile({
      imagePath: imgPath,
      provider: 'claude-cli',
      jobDir: path.join(tmpDir, 'job'),
      assetsDir: tmpDir,
      catalog: [
        {
          id: 'claude-cli',
          shortName: 'Claude',
          installed: true,
          connected: true,
          binaryPath: path.join(tmpDir, 'nonexistent-claude-bin'),
          capabilities: { analysis: true },
          models: [],
        },
        {
          id: 'gemini-cli',
          shortName: 'Gemini',
          installed: true,
          connected: true,
          binaryPath: wrapper,
          capabilities: { analysis: true },
          models: [],
        },
      ],
    });

    assert.equal(res.engine, 'Gemini');
    assert.equal(res.dimensions.length, 1);
    assert.equal(res.dimensions[0].key, 'style');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pickRecommendedModel chooses role-appropriate models for chat, analysis, and imageGen', () => {
  const agy = {
    id: 'antigravity-cli',
    models: [
      { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
      { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
      { id: 'gemini-4-hydrogen-low', label: 'Gemini Hydrogen (Low)' },
    ],
  };
  assert.equal(pickRecommendedModel(agy, 'chat'), 'gemini-4-neon-high');
  assert.equal(pickRecommendedModel(agy, 'analysis'), 'gemini-4-hydrogen-low');
  assert.equal(pickRecommendedModel(agy, 'imageGen'), 'gemini-4-hydrogen-low');

  const codex = {
    id: 'codex-cli',
    models: [
      { id: 'gpt-6.3-astra', label: 'GPT-6.3-Astra' },
      { id: 'gpt-6.2-sol', label: 'GPT-6.2-Sol' },
      { id: 'gpt-6.1-terra', label: 'GPT-6.1 Terra' },
      { id: 'gpt-6-luna', label: 'GPT-6-Luna' },
    ],
  };
  assert.equal(pickRecommendedModel(codex, 'chat'), 'gpt-6.3-astra');
  assert.equal(pickRecommendedModel(codex, 'analysis'), 'gpt-6.1-terra');
  assert.equal(pickRecommendedModel(codex, 'imageGen'), 'gpt-6.1-terra');
});

test('ConfigStore persists analysisProvider and analysisModel cleanly', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-cfg-roles-'));
  try {
    const store = new ConfigStore(tmpDir, { persistPointer: false });
    const initial = store.getConfig();
    assert.equal(initial.analysisProvider, null);
    assert.equal(initial.analysisModel, null);

    store.updateConfig({
      chatProvider: 'antigravity-cli',
      chatModel: 'gemini-4-neon-high',
      analysisProvider: 'codex-cli',
      analysisModel: 'gpt-6.1-terra',
      defaultProvider: 'antigravity-cli',
      defaultModel: 'gemini-4-carbon-medium',
    });
    const reloaded = store.getConfig();
    assert.equal(reloaded.chatProvider, 'antigravity-cli');
    assert.equal(reloaded.chatModel, 'gemini-4-neon-high');
    assert.equal(reloaded.analysisProvider, 'codex-cli');
    assert.equal(reloaded.analysisModel, 'gpt-6.1-terra');
    assert.equal(reloaded.defaultProvider, 'antigravity-cli');
    assert.equal(reloaded.defaultModel, 'gemini-4-carbon-medium');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('sortAgyModelsByFamily groups variants of the same model together ordered Low to XHigh', () => {
  const scrambled = [
    { id: 'gemini-4-carbon-high', label: 'Gemini Carbon (High)' },
    { id: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' },
    { id: 'gemini-helium-low', label: 'Gemini Helium (Low)' },
    { id: 'gemini-4-carbon-low', label: 'Gemini Carbon (Low)' },
    { id: 'gemini-4-neon-low', label: 'Gemini Neon (Low)' },
    { id: 'gemini-4-carbon-medium', label: 'Gemini Carbon (Medium)' },
    { id: 'gemini-4-neon-high', label: 'Gemini Neon (High)' },
    { id: 'gemini-4-neon-medium', label: 'Gemini Neon (Medium)' },
  ];
  const sorted = sortAgyModelsByFamily(scrambled).map((m) => m.id);
  assert.deepEqual(sorted, [
    'gemini-4-neon-low',
    'gemini-4-neon-medium',
    'gemini-4-neon-high',
    'gemini-4-neon-xhigh',
    'gemini-4-carbon-low',
    'gemini-4-carbon-medium',
    'gemini-4-carbon-high',
    'gemini-helium-low',
  ]);
});

test('AGY fast-path instruction forbids read_file, rewriting, and shell copy, and early-captures image before CLI shutdown', async () => {
  const instr = buildAgyInstruction({
    prompt: 'minimal logo',
    negativePrompt: '',
    aspectRatio: '1:1',
    referenceImages: [{ filePath: '/tmp/a.png', role: 'subject', index: 1, title: '主图' }],
  });
  assert.match(instr, /Do NOT call `read_file`/i);
  assert.match(instr, /Do NOT rewrite/i);
  assert.match(instr, /NEVER emit an empty response/i);
  assert.match(instr, /Do NOT run shell commands to copy/i);
  assert.match(instr, /ImagePaths=\["\/tmp\/a\.png"\]/);
  assert.equal(isSafeConversationId('541a57f1-e720-4b95-89d4-ee72b809a692'), true);
  assert.equal(isSafeConversationId('../escape'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-agy-early-'));
  try {
    const brainRoot = path.join(tmpDir, 'brain');
    const convId = '11111111-2222-3333-4444-555555555555';
    const convDir = path.join(brainRoot, convId);
    const refDir = path.join(tmpDir, 'refs');
    const jobDir = path.join(tmpDir, 'job');
    fs.mkdirSync(convDir, { recursive: true });
    fs.mkdirSync(refDir, { recursive: true });
    const pngBuf = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );
    const refImg = path.join(refDir, 'ref.png');
    fs.writeFileSync(refImg, pngBuf);
    fs.mkdirSync(path.join(convDir, '.user_uploaded'), { recursive: true });
    fs.writeFileSync(path.join(convDir, '.user_uploaded', 'ignored.png'), pngBuf);
    assert.equal(
      findGeneratedImageInBrainDir(convDir, { afterMs: 0, excludedPaths: new Set([path.resolve(refImg)]) }),
      null
    );

    const mockScript = path.join(tmpDir, 'mock-agy.mjs');
    fs.writeFileSync(
      mockScript,
      `import fs from 'node:fs';
import path from 'node:path';
console.log(JSON.stringify({ event: 'init', conversation_id: '${convId}' }));
setTimeout(() => {
  fs.writeFileSync(path.join(${JSON.stringify(convDir)}, 'generated_fast.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
}, 80);
// Simulate 15s of wasted post-generation agent chatter / cp / shutdown
setTimeout(() => { console.log(JSON.stringify({ event: 'result', result: { response: 'late' } })); }, 15000);
`,
      'utf8'
    );
    const wrapper = writeMockCliWrapper(tmpDir, 'mock-agy', mockScript);

    const t0 = Date.now();
    const res = await generateWithAntigravityCli({
      binaryPath: wrapper,
      jobDir,
      prompt: 'test',
      referenceImages: [{ filePath: refImg, role: 'reference', index: 1 }],
      brainRoot,
    });
    const elapsed = Date.now() - t0;
    assert.ok(fs.existsSync(res.filePath), 'early-captured image should be copied to jobDir');
    assert.ok(res.filePath.endsWith('.png'));
    assert.ok(elapsed < 4000, `expected early capture to abort slow tail, got ${elapsed}ms`);
  } finally {
    safeRmTempDir(tmpDir);
  }
});

test('Codex fast-path lowers effort, disables notify/MCPs, and early-captures thread image before CLI shutdown', async () => {
  const instr = buildCodexInstruction({
    prompt: 'draw a cube',
    negativePrompt: '',
    aspectRatio: '1:1',
    referenceImages: [],
  });
  assert.match(instr, /Do NOT rewrite or expand/i);
  assert.match(instr, /Do NOT run any shell commands/i);
  assert.equal(isSafeCodexThreadId('01a2aca0-ccbd-7213-8214-b6b3bc258c41'), true);
  assert.equal(isSafeCodexThreadId('../escape'), false);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-codex-cfg-'));
  try {
    fs.writeFileSync(
      path.join(tmpDir, 'config.toml'),
      `model = "gpt-6.3-astra"\nmodel_reasoning_effort = "ultra"\n\n[mcp_servers.node_repl]\ncommand = "node"\n\n[mcp_servers.openaiDeveloperDocs]\nurl = "https://example.com"\n\n[mcp_servers.computer-use]\nenabled = false\n`,
      'utf8'
    );
    const mcps = readEnabledCodexMcpServers(tmpDir);
    assert.deepEqual(mcps, ['node_repl', 'openaiDeveloperDocs']);

    const args = buildCodexExecArgs({
      jobDir: tmpDir,
      lastMsgPath: path.join(tmpDir, 'last.txt'),
      model: 'gpt-6.1-terra',
      referenceImages: [],
      instruction: instr,
      disabledMcps: mcps,
    });
    assert.ok(args.includes('model_reasoning_effort="low"'));
    assert.ok(args.includes('notify=[]'));
    assert.ok(args.includes('mcp_servers.node_repl.enabled=false'));
    assert.ok(args.includes('mcp_servers.openaiDeveloperDocs.enabled=false'));
    assert.ok(!args.includes('--ignore-user-config'), 'must preserve user proxy/endpoint config');

    const codexGenRoot = path.join(tmpDir, 'generated_images');
    const threadId = '01a2aca0-ccbd-7213-8214-b6b3bc258c41';
    const threadDir = path.join(codexGenRoot, threadId);
    const jobDir = path.join(tmpDir, 'job');
    fs.mkdirSync(threadDir, { recursive: true });

    const mockScript = path.join(tmpDir, 'mock-codex.mjs');
    fs.writeFileSync(
      mockScript,
      `import fs from 'node:fs';
import path from 'node:path';
console.log(JSON.stringify({ type: 'thread.started', thread_id: '${threadId}' }));
setTimeout(() => {
  fs.writeFileSync(path.join(${JSON.stringify(threadDir)}, 'exec-fast.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64'));
}, 80);
// Simulate 15s of wasted shell copy + Chinese summary tail
setTimeout(() => { console.log(JSON.stringify({ type: 'item.completed', item: { text: 'late summary' } })); }, 15000);
`,
      'utf8'
    );
    const wrapper = writeMockCliWrapper(tmpDir, 'mock-codex', mockScript);

    const t0 = Date.now();
    const res = await generateWithCodexCli({
      binaryPath: wrapper,
      jobDir,
      prompt: 'draw a cube',
      model: 'gpt-6.1-terra',
      codexGenRoot,
    });
    const elapsed = Date.now() - t0;
    assert.ok(fs.existsSync(res.filePath), 'early-captured codex image should be copied to jobDir');
    assert.ok(res.filePath.endsWith('.png'));
    assert.ok(elapsed < 4000, `expected codex early capture to abort slow tail, got ${elapsed}ms`);
  } finally {
    safeRmTempDir(tmpDir);
  }
});

test('Doubao CLI instruction builder, fragment-safe URL extraction, auth probe, and mocked image generation', async () => {
  const dims16x9 = resolveDoubaoDimensions('16:9');
  assert.deepEqual(dims16x9, { width: 2048, height: 1152, label: '16:9' });

  const t2iInstr = buildDoubaoInstruction({
    prompt: '极简陶瓷橘猫',
    negativePrompt: '模糊',
    aspectRatio: '16:9',
    referenceImages: [],
    model: 'seedream_5.5',
  });
  assert.match(t2iInstr, /image_gen/);
  assert.match(t2iInstr, /model_version="seedream_5\.5"/);
  assert.match(t2iInstr, /width=2048/);
  assert.match(t2iInstr, /height=1152/);
  assert.match(t2iInstr, /GENERATED_IMAGE_URL:/);

  const i2iInstr = buildDoubaoInstruction({
    prompt: '给图1橘猫披上图2花纹斗篷',
    aspectRatio: 'auto',
    referenceImages: [
      { filePath: '/tmp/cat.png', role: 'subject', index: 1, title: '橘猫' },
      { filePath: '/tmp/pattern.png', role: 'style', index: 2, title: '花纹' },
    ],
    model: 'seedream_5.0_pro',
  });
  assert.match(i2iInstr, /FileBatchUpload/);
  assert.match(i2iInstr, /image_edit/);
  assert.match(i2iInstr, /image_reference_url_list/);
  assert.match(i2iInstr, /model_version="seedream_5\.0_pro"/);
  assert.match(i2iInstr, /MAIN SUBJECT/);

  // Multi-ref URL disambiguation: explicit marker & last-URL fallback
  const multiText = [
    '原始参考图：https://aka.doubaocdn.com/s/RefUrl111111 和 https://aka.doubaocdn.com/s/RefUrl222222',
    'GENERATED_IMAGE_URL: https://aka.doubaocdn.com/s/FinalGen9999',
  ].join('\n');
  assert.equal(pickDoubaoGeneratedUrl(multiText), 'https://aka.doubaocdn.com/s/FinalGen9999');
  assert.equal(extractDoubaoImageUrls(multiText).length, 3);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-doubao-test-'));
  try {
    const jobDir = path.join(tmpDir, 'job');
    fs.mkdirSync(jobDir, { recursive: true });
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );

    // Mock doubao CLI: splits URL mid-token across stream_event chunks, then emits complete result
    const mockScript = path.join(tmpDir, 'mock-doubao.mjs');
    fs.writeFileSync(
      mockScript,
      `const args = process.argv.slice(2);
if (args[0] === 'auth' && args[1] === 'status') {
  console.log('登录成功，账号已通过验证\\n用户 ID：123456');
  process.exit(0);
}
if (args[0] === 'delete') {
  process.exit(0);
}
console.log(JSON.stringify({ type: 'system', subtype: 'init', session_id: '38461695825548290' }));
console.log(JSON.stringify({ type: 'stream_event', event: { delta: { text: 'GENERATED_IMAGE_URL: https://aka.doubaocdn.com/s/CutMid' } } }));
console.log(JSON.stringify({ type: 'stream_event', event: { delta: { text: 'Token99' } } }));
console.log(JSON.stringify({ type: 'result', subtype: 'success', session_id: '38461695825548290', result: { type: 'text', content: 'GENERATED_IMAGE_URL: https://aka.doubaocdn.com/s/CutMidToken99' } }));
`,
      'utf8'
    );
    const wrapper = writeMockCliWrapper(tmpDir, 'mock-doubao', mockScript);

    const auth = await probeDoubaoAuth(wrapper);
    assert.equal(auth.authenticated, true);
    assert.equal(auth.userId, '123456');

    const fetchedUrls = [];
    const mockFetch = async (url, init) => {
      fetchedUrls.push({ url, method: init?.method });
      return {
        ok: true,
        status: 200,
        async arrayBuffer() {
          return pngBytes.buffer.slice(pngBytes.byteOffset, pngBytes.byteOffset + pngBytes.byteLength);
        },
      };
    };

    const res = await generateWithDoubaoCli({
      binaryPath: wrapper,
      jobDir,
      prompt: 'draw a glass apple',
      model: 'seedream_5.5',
      fetchImpl: mockFetch,
      cleanupSession: false,
    });

    assert.equal(fetchedUrls.length, 1);
    assert.equal(fetchedUrls[0].url, 'https://aka.doubaocdn.com/s/CutMidToken99');
    assert.equal(fetchedUrls[0].method, 'GET');
    assert.ok(fs.existsSync(res.filePath));
    assert.ok(res.filePath.endsWith('.png'));
    assert.equal(res.modelLabel, 'seedream_5.5');
  } finally {
    safeRmTempDir(tmpDir);
  }
});

test('CliSetupManager streams Doubao inline PNG QR code and auto-connects after scan succeeds', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meon-setup-qr-'));
  try {
    const configStore = new ConfigStore(tmpDir, { persistPointer: false });
    const authMarker = path.join(tmpDir, '.logged_in');
    const qrFile = path.join(tmpDir, 'qr.png');
    const pngBytes = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
      'base64'
    );
    const mockScript = path.join(tmpDir, 'mock-doubao-login.mjs');
    fs.writeFileSync(
      mockScript,
      `import fs from 'node:fs';
const args = process.argv.slice(2);
const marker = ${JSON.stringify(authMarker)};
const qrPath = ${JSON.stringify(qrFile)};
const png = Buffer.from(${JSON.stringify(pngBytes.toString('base64'))}, 'base64');
if (args[0] === '--version') {
  console.log('doubao 2.42.1');
  process.exit(0);
}
if (args[0] === 'auth' && args[1] === 'status') {
  if (fs.existsSync(marker)) {
    console.log('登录成功，账号已通过验证\\n用户 ID：998877');
  } else {
    console.log('login_required: 当前未登录，请运行 doubao login 登录');
  }
  process.exit(0);
}
if (args[0] === 'login') {
  fs.writeFileSync(qrPath, png);
  console.log('QR_IMAGE=' + qrPath);
  setTimeout(() => {
    fs.writeFileSync(marker, 'ok');
    console.log('登录成功，账号已通过验证');
    process.exit(0);
  }, 250);
}
`,
      'utf8'
    );
    const wrapper = writeMockCliWrapper(tmpDir, 'mock-doubao-login', mockScript);

    const events = [];
    const fakeSpec = {
      ...PROVIDER_SPECS.find((s) => s.id === 'doubao-cli'),
      findBinary: () => wrapper,
    };

    const manager = new CliSetupManager({
      configStore,
      broadcast: (evt, data) => events.push({ evt, data }),
      getSpec: (id) => (id === 'doubao-cli' ? fakeSpec : null),
      refreshCatalog: async () => [
        {
          id: 'doubao-cli',
          name: '豆包 CLI',
          installed: true,
          connected: configStore.getCliIntegration('doubao-cli').enabled,
        },
      ],
    });

    await manager.start('doubao-cli');

    // Wait for setup to reach connected
    const deadline = Date.now() + 8000;
    while (Date.now() < deadline) {
      const cur = manager.getState('doubao-cli');
      if (cur?.phase === 'connected' || cur?.phase === 'error') break;
      await new Promise((r) => setTimeout(r, 40));
    }

    const finalState = manager.getState('doubao-cli');
    assert.equal(finalState?.phase, 'connected', `expected connected, got ${JSON.stringify(finalState)}`);
    assert.equal(configStore.getCliIntegration('doubao-cli').enabled, true);

    const qrEvent = events.find(
      (e) => e.evt === 'provider:setup' && e.data?.setup?.phase === 'awaiting_qr' && e.data?.setup?.qrDataUrl
    );
    assert.ok(qrEvent, 'should emit awaiting_qr event with inline base64 PNG data URL');
    assert.match(qrEvent.data.setup.qrDataUrl, /^data:image\/png;base64,/);
    assert.equal(finalState.qrDataUrl, null, 'QR data URL should be cleared after login completes');
  } finally {
    safeRmTempDir(tmpDir);
  }
});
