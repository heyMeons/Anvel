import assert from 'node:assert/strict';
import test from 'node:test';
import { parseAgyModelsOutput } from '../server/providers/antigravity-cli.mjs';
import { discoverProviderCatalog } from '../server/providers/index.mjs';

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

test('discoverProviderCatalog discovers full local AGY and Codex model lists', async () => {
  const providers = await discoverProviderCatalog({ forceRefresh: true });
  const agy = providers.find((p) => p.id === 'antigravity-cli');
  const codex = providers.find((p) => p.id === 'codex-cli');

  assert.ok(agy, 'antigravity-cli provider exists');
  assert.ok(codex, 'codex-cli provider exists');

  if (agy.available) {
    assert.ok(agy.models.length >= 10, `expected >= 10 AGY models, got ${agy.models.length}`);
    assert.equal(agy.modelCount, agy.models.length);
    assert.ok(typeof agy.version === 'string' && agy.version.length > 0, `expected agy version string, got ${agy.version}`);
  }
  if (codex.available) {
    assert.ok(codex.models.length >= 4, `expected >= 4 Codex models, got ${codex.models.length}`);
    assert.equal(codex.modelCount, codex.models.length);
    assert.ok(typeof codex.version === 'string' && codex.version.length > 0, `expected codex version string, got ${codex.version}`);
  }
});
