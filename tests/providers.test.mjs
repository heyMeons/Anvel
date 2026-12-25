import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ConfigStore } from '../server/config-store.mjs';
import { parseAgyModelsOutput } from '../server/providers/antigravity-cli.mjs';
import {
  discoverProviderCatalog,
  pickConnectedProvider,
} from '../server/providers/index.mjs';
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
      ['antigravity-cli', 'codex-cli', 'claude-cli', 'gemini-cli']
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
