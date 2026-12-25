import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  SUBJECT_REF_RULE,
  auxReferenceRule,
  buildAugmentedPath,
  extractImagePathsFromText,
  findNewestImageInDir,
  probeCliVersion,
  resolveBinary,
  spawnCliProcess,
  stripAnsiControl,
} from './utils.mjs';

export const ANTIGRAVITY_CLI_MODELS = [
  { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
];

const AGY_MODEL_SLUG_RE = /^[a-z0-9][a-z0-9._:-]{1,95}$/i;

export { stripAnsiControl };

/**
 * Parse `agy models` output (`<slug>\t<Display Name>` when piped, `<slug>   <Display Name>` on TTY).
 */
export function parseAgyModelsOutput(raw) {
  const cleaned = stripAnsiControl(raw);
  const lines = cleaned.split(/\r?\n/);
  const seen = new Set();
  const models = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏✓✗-]/.test(line)) continue;
    if (/^(?:fetching|available\s+models|model\s+slug|error:)/i.test(line)) continue;

    // Match slug + optional display name separated by tab or 2+ spaces
    const tabOrSpace = line.match(/^([a-z0-9][a-z0-9._:-]{1,95})(?:(?:\t+|\s{2,})(.+))?$/i);
    if (!tabOrSpace) continue;
    const slug = tabOrSpace[1].trim();
    if (!AGY_MODEL_SLUG_RE.test(slug) || !slug.includes('-')) continue;
    if (seen.has(slug)) continue;
    seen.add(slug);

    const displayName = tabOrSpace[2]?.trim() || slug;
    models.push({ id: slug, label: displayName });
  }
  return models;
}

function readAntigravityLocalHints() {
  const settingsPath = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'settings.json');
  try {
    if (!fs.existsSync(settingsPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(settingsPath, 'utf8'));
    if (typeof parsed?.model === 'string' && parsed.model.trim()) {
      return { defaultModel: parsed.model.trim() };
    }
  } catch {
    // ignore optional hint file
  }
  return {};
}

function prioritizeAgyModels(models, defaultModel) {
  const preferredOrder = [
    'gemini-4-carbon-medium',
    'gemini-4-carbon-high',
    'gemini-4-neon-medium',
    'gemini-4-neon-high',
    'gemini-4-hydrogen-medium',
    'gemini-4-hydrogen-high',
    'claude-sonnet-5-5-medium',
    'claude-sonnet-5-5-high',
    'claude-opus-5-5-medium',
    'claude-opus-5-5-high',
  ];
  const score = (id) => {
    if (defaultModel && id === defaultModel) return -1;
    const idx = preferredOrder.indexOf(id);
    return idx >= 0 ? idx : 500;
  };
  return [...models].sort((a, b) => score(a.id) - score(b.id));
}

export async function discoverAgyModels({ timeoutMs = 10_000, binaryPath = null, customPath = null } = {}) {
  const bin = binaryPath || findAgyBinary(customPath);
  if (!bin) return ANTIGRAVITY_CLI_MODELS;

  const hints = readAntigravityLocalHints();
  return new Promise((resolve) => {
    execFile(
      bin,
      ['models'],
      {
        timeout: timeoutMs,
        windowsHide: true,
        shell: process.platform === 'win32' && /\.(cmd|bat)$/i.test(bin),
        env: {
          ...process.env,
          PATH: buildAugmentedPath(),
        },
      },
      (err, stdout, stderr) => {
        const parsed = parseAgyModelsOutput(`${stdout || ''}\n${stderr || ''}`);
        if (!err && parsed.length > 0) {
          resolve(prioritizeAgyModels(parsed, hints.defaultModel));
        } else if (parsed.length > 0) {
          resolve(prioritizeAgyModels(parsed, hints.defaultModel));
        } else {
          resolve(ANTIGRAVITY_CLI_MODELS);
        }
      }
    );
  });
}

export function findAgyBinary(customPath = null) {
  const home = os.homedir();
  const candidates = [customPath, process.env.AGY_BIN];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity-cli', 'agy.exe'),
        path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'agy.exe'),
        path.join(process.env.LOCALAPPDATA, 'antigravity-cli', 'agy.exe'),
        path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'agy.exe')
      );
    }
    if (process.env.APPDATA) {
      candidates.push(
        path.join(process.env.APPDATA, 'npm', 'agy.cmd'),
        path.join(process.env.APPDATA, 'npm', 'agy.exe')
      );
    }
    candidates.push(path.join(home, '.local', 'bin', 'agy.exe'));
  } else {
    candidates.push(
      path.join(home, '.local', 'bin', 'agy'),
      '/usr/local/bin/agy',
      '/opt/homebrew/bin/agy'
    );
  }
  return resolveBinary(candidates, ['agy']);
}

export async function probeAgyVersion(bin = findAgyBinary()) {
  return probeCliVersion(bin, ['--version'], 3_500);
}

function buildAgyInstruction({ prompt, negativePrompt, aspectRatio, referenceImages, outputPath }) {
  const lines = [
    'Use your built-in `image-generator` subagent to generate exactly ONE image matching the specification below.',
    'Do not ask clarifying questions. Immediately invoke `image-generator` with a concise, vivid brief.',
    '',
    `Prompt:\n${prompt || 'Create a high-quality visual artwork.'}`,
  ];
  const auxRule = auxReferenceRule(prompt, referenceImages);
  if (auxRule) lines.push('', auxRule);
  if (negativePrompt) {
    lines.push('', `Negative constraints (avoid): ${negativePrompt}`);
  }
  if (aspectRatio && aspectRatio !== 'auto') {
    lines.push('', `Aspect ratio: ${aspectRatio}`);
  }
  if (Array.isArray(referenceImages) && referenceImages.length > 0) {
    lines.push(
      '',
      'Numbered reference images (user prompt may cite @图1/@图2 or Image 1/Image 2 — follow each role carefully):'
    );
    referenceImages.forEach((ref, i) => {
      if (ref.filePath) {
        const idx = ref.index || i + 1;
        lines.push(`- 图${idx} / Image ${idx} [${ref.role || 'reference'}] ${ref.title || ''}: ${ref.filePath}`);
      }
    });
    if (referenceImages.some((r) => r.role === 'subject')) {
      lines.push(SUBJECT_REF_RULE);
    }
  }
  lines.push(
    '',
    `After image-generator returns the generated image path, copy that file to: ${outputPath} (keeping its image content intact).`,
    `Finally, respond with ONLY a single JSON line: {"path": "${outputPath}"}`
  );
  return lines.join('\n');
}

export async function generateWithAntigravityCli({
  binaryPath,
  customPath,
  jobDir,
  assetsDir,
  prompt,
  negativePrompt,
  aspectRatio,
  referenceImages,
  model = 'gemini-4-carbon-medium',
  signal,
  onProgress,
}) {
  const bin = binaryPath || findAgyBinary(customPath);
  if (!bin) {
    throw new Error('未找到本地 agy CLI 可执行文件');
  }

  fs.mkdirSync(jobDir, { recursive: true });
  const outputPath = path.join(jobDir, 'result.png');
  const instruction = buildAgyInstruction({
    prompt,
    negativePrompt,
    aspectRatio,
    referenceImages,
    outputPath,
  });

  const args = [
    '-p',
    instruction,
    '--dangerously-skip-permissions',
    '--disable-slash-commands',
    '--output-format',
    'stream-json',
    '--add-dir',
    jobDir,
  ];
  if (assetsDir && fs.existsSync(assetsDir)) {
    args.push('--add-dir', assetsDir);
  }
  if (model) {
    args.push('--model', model);
  }

  const startedAt = Date.now();
  const textFragments = [];
  onProgress?.('正在启动 Antigravity CLI 后台生图...');

  const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
    cwd: jobDir,
    timeoutMs: 240_000,
    signal,
    onLine: (line) => {
      try {
        const evt = JSON.parse(line);
        if (evt.event === 'step_update' && evt.step_update) {
          const su = evt.step_update;
          if (su.text_delta) textFragments.push(String(su.text_delta));
          const st = String(su.step_type || '');
          if (st && st !== 'user_input' && st !== 'agent_response') {
            onProgress?.('Antigravity 正在调用 image-generator 生成图片...');
          }
        } else if (evt.event === 'result' && evt.result?.response) {
          textFragments.push(String(evt.result.response));
        } else if (evt.type === 'assistant' && evt.message?.content) {
          for (const item of evt.message.content) {
            if (item.type === 'text' && item.text) textFragments.push(item.text);
          }
          onProgress?.('Antigravity 正在调用 image-generator 生成图片...');
        } else if (evt.type === 'result' && evt.result) {
          textFragments.push(String(evt.result));
        }
      } catch {
        textFragments.push(line);
      }
    },
  });

  const afterMs = startedAt - 2500;
  // Layer 1: file inside jobDir
  let foundPath = findNewestImageInDir(jobDir, { afterMs, recursive: true });
  // Layer 2: absolute image path in stdout / parsed fragments
  if (!foundPath) {
    const candidates = extractImagePathsFromText([stdout, ...textFragments].join('\n'), { afterMs });
    foundPath = candidates[0] || null;
  }

  if (!foundPath) {
    const errPreview = (stderr || stdout || '').trim().slice(-400);
    throw new Error(
      `Antigravity CLI 未产出有效图片 (exit=${code})${errPreview ? `: ${errPreview}` : ''}`
    );
  }

  return {
    filePath: foundPath,
    modelLabel: model || 'gemini-4-carbon-medium',
    rawOutput: textFragments.join('\n').slice(0, 1000),
  };
}
