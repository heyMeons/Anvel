import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectImageMimeFromFile, isValidImageFile } from '../storage.mjs';
import {
  SUBJECT_REF_RULE,
  auxReferenceRule,
  buildCleanChildEnv,
  extractImagePathsFromText,
  findNewestImageInDir,
  probeCliVersion,
  resolveBinary,
  resolveWindowsShimInvocation,
  spawnCliProcess,
  stripAnsiControl,
} from './utils.mjs';

export const ANTIGRAVITY_CLI_MODELS = [
  { id: 'gemini-4-hydrogen-low', label: 'Gemini 4 Hydrogen (Low)' },
  { id: 'gemini-4-carbon-medium', label: 'Gemini 4 Carbon (Medium)' },
  { id: 'gemini-4-neon-medium', label: 'Gemini 4 Neon (Medium)' },
  { id: 'gemini-4-hydrogen-medium', label: 'Gemini 4 Hydrogen (Medium)' },
];

const MIME_TO_FILE_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const SAFE_CONV_ID_RE = /^[a-z0-9][a-z0-9-]{7,80}$/i;

export function isSafeConversationId(id) {
  return typeof id === 'string' && SAFE_CONV_ID_RE.test(id.trim());
}

/**
 * Scan ONLY the top-level non-hidden files inside this turn's own agy brain directory
 * so parallel jobs never steal each other's images and `.user_uploaded` is ignored.
 */
export function findGeneratedImageInBrainDir(brainConvDir, { afterMs = 0, excludedPaths = new Set() } = {}) {
  if (!brainConvDir || !fs.existsSync(brainConvDir)) return null;
  let entries;
  try {
    entries = fs.readdirSync(brainConvDir, { withFileTypes: true });
  } catch {
    return null;
  }
  let best = null;
  for (const entry of entries) {
    if (!entry.isFile() || entry.name.startsWith('.')) continue;
    const full = path.join(brainConvDir, entry.name);
    const resolved = path.resolve(full);
    if (excludedPaths.has(resolved)) continue;
    try {
      const st = fs.statSync(full);
      if (st.size <= 0 || st.mtimeMs < afterMs) continue;
      if (!isValidImageFile(full)) continue;
      if (!best || st.mtimeMs > best.mtimeMs) {
        best = { path: full, size: st.size, mtimeMs: st.mtimeMs };
      }
    } catch {
      // file may still be flushing
    }
  }
  return best;
}

function copyImageWithRealExt(srcPath, jobDir) {
  const mime = detectImageMimeFromFile(srcPath);
  const ext = (mime && MIME_TO_FILE_EXT[mime]) || path.extname(srcPath) || '.png';
  const destPath = path.join(jobDir, `result${ext}`);
  if (path.resolve(srcPath) === path.resolve(destPath)) return destPath;
  const tmpPath = `${destPath}.part-${process.pid}-${Date.now()}`;
  fs.copyFileSync(srcPath, tmpPath);
  fs.renameSync(tmpPath, destPath);
  return destPath;
}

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

const AGY_FAMILY_ORDER = [
  'gemini neon',
  'gemini 4 neon',
  'gemini carbon',
  'gemini 4 carbon',
  'gemini hydrogen',
  'gemini 4 hydrogen',
  'gemini helium',
  'claude opus 5.5',
  'claude sonnet 5.5',
  'orchestrator (neon)',
  'orchestrator (carbon)',
];

const AGY_EFFORT_RANK = {
  low: 0,
  medium: 1,
  high: 2,
  xhigh: 3,
  max: 4,
};

function parseAgyFamilyAndEffort(model) {
  const label = String(model?.label || model?.id || '').trim();
  const id = String(model?.id || '').trim();
  const labelMatch = label.match(/^(.*?)\s*\((low|medium|high|xhigh|max)\)\s*$/i);
  if (labelMatch) {
    return {
      family: labelMatch[1].trim().toLowerCase(),
      effortRank: AGY_EFFORT_RANK[labelMatch[2].toLowerCase()] ?? 9,
    };
  }
  const idMatch = id.match(/^(.+?)-(low|medium|high|xhigh|max)$/i);
  if (idMatch) {
    return {
      family: label.toLowerCase(),
      effortRank: AGY_EFFORT_RANK[idMatch[2].toLowerCase()] ?? 9,
    };
  }
  return { family: label.toLowerCase(), effortRank: -1 };
}

export function sortAgyModelsByFamily(models) {
  const familyScore = (fam) => {
    const idx = AGY_FAMILY_ORDER.indexOf(fam);
    return idx >= 0 ? idx : 500;
  };
  return [...models].sort((a, b) => {
    const pa = parseAgyFamilyAndEffort(a);
    const pb = parseAgyFamilyAndEffort(b);
    const fa = familyScore(pa.family);
    const fb = familyScore(pb.family);
    if (fa !== fb) return fa - fb;
    if (pa.family !== pb.family) return pa.family.localeCompare(pb.family);
    if (pa.effortRank !== pb.effortRank) return pa.effortRank - pb.effortRank;
    return String(a.label || a.id).localeCompare(String(b.label || b.id));
  });
}

function prioritizeAgyModels(models) {
  return sortAgyModelsByFamily(models);
}

export async function discoverAgyModels({ timeoutMs = 10_000, binaryPath = null, customPath = null } = {}) {
  const bin = binaryPath || findAgyBinary(customPath);
  if (!bin) return ANTIGRAVITY_CLI_MODELS;

  const inv = resolveWindowsShimInvocation(bin, ['models']);
  return new Promise((resolve) => {
    execFile(
      inv.command,
      inv.args,
      {
        timeout: timeoutMs,
        windowsHide: true,
        shell: inv.shell,
        env: buildCleanChildEnv(inv),
      },
      (err, stdout, stderr) => {
        const parsed = parseAgyModelsOutput(`${stdout || ''}\n${stderr || ''}`);
        if (!err && parsed.length > 0) {
          resolve(prioritizeAgyModels(parsed));
        } else if (parsed.length > 0) {
          resolve(prioritizeAgyModels(parsed));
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

const RESOLUTION_HINTS = {
  '1K': '1K standard resolution (~1024px)',
  '2K': '2K high resolution (~2048px, crisp fine detail)',
  '4K': '4K ultra-high resolution (~4096px, maximum micro-detail)',
};

export function buildAgyInstruction({
  prompt,
  negativePrompt,
  aspectRatio,
  resolution = 'auto',
  referenceImages,
}) {
  const refs = (Array.isArray(referenceImages) ? referenceImages : []).filter((r) => r?.filePath);
  const imagePaths = refs.map((r) => r.filePath);

  const innerPromptLines = [prompt || 'Create a high-quality visual artwork.'];
  const auxRule = auxReferenceRule(prompt, refs);
  if (auxRule) innerPromptLines.push(auxRule);
  if (resolution && resolution !== 'auto') {
    innerPromptLines.push(`Target output resolution: ${RESOLUTION_HINTS[resolution] || resolution}`);
  }
  if (negativePrompt) innerPromptLines.push(`Avoid: ${negativePrompt}`);
  if (refs.length > 0) {
    innerPromptLines.push(
      'Reference image mapping (in exact ImagePaths order): ' +
        refs
          .map((r, i) => `Image ${r.index || i + 1} [图${r.index || i + 1}, ${r.role || 'reference'}]${r.title ? ` ${r.title}` : ''}`)
          .join('; ')
    );
    if (refs.some((r) => r.role === 'subject')) {
      innerPromptLines.push(SUBJECT_REF_RULE);
    }
  }

  const subagentLines = [
    'FAST PASSTHROUGH MODE — zero extra thinking, zero extra tools:',
    '- Do NOT call `read_file` or inspect any files. Pass `ImagePaths` directly to `generate_image`.',
    '- Do NOT rewrite, expand, or over-analyze the user prompt — pass it straight through to `generate_image` immediately on your VERY FIRST step.',
    `- Call \`generate_image\` with ImageName="out"${aspectRatio && aspectRatio !== 'auto' ? `, AspectRatio="${aspectRatio}"` : ''}${imagePaths.length > 0 ? `, ImagePaths=${JSON.stringify(imagePaths)}` : ''}, and this exact Prompt:`,
    '"""',
    innerPromptLines.join('\n'),
    '"""',
    '- Immediately after `generate_image` succeeds or fails, call `send_message` with the exact generated path or exact error text and stop.',
  ];

  const lines = [
    'FAST IMAGE DISPATCH ONLY. Do NOT think at length, do NOT read files, do NOT run shell commands.',
    'Step 1: On your very first step, immediately call `invoke_subagent` with TypeName="image-generator", Role="Fast Image Gen", and pass the EXACT instruction block below verbatim as `Prompt`:',
    '---SUBAGENT_PROMPT---',
    ...subagentLines,
    '---END_SUBAGENT_PROMPT---',
    'Step 2: Immediately after `invoke_subagent` returns, reply with ONLY "Waiting." and stop calling tools (NEVER emit an empty response).',
    'Step 3: Do NOT run shell commands to copy or verify the file. When image-generator replies with the path or an error (such as HTTP 503, quota exhausted, or safety block), do NOT schedule timers — immediately output ONLY that exact path or exact error line and stop.',
  ];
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
  resolution = 'auto',
  referenceImages,
  model = 'gemini-4-hydrogen-low',
  brainRoot = path.join(os.homedir(), '.gemini', 'antigravity-cli', 'brain'),
  signal,
  onProgress,
}) {
  const bin = binaryPath || findAgyBinary(customPath);
  if (!bin) {
    throw new Error('未找到本地 agy CLI 可执行文件');
  }

  fs.mkdirSync(jobDir, { recursive: true });
  const instruction = buildAgyInstruction({
    prompt,
    negativePrompt,
    aspectRatio,
    resolution,
    referenceImages,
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
  const afterMs = startedAt - 2500;
  const excludedPaths = new Set(
    (Array.isArray(referenceImages) ? referenceImages : [])
      .map((r) => (r?.filePath ? path.resolve(r.filePath) : ''))
      .filter(Boolean)
  );
  const textFragments = [];
  let deltaText = '';
  let finalResultText = '';
  let rootConvId = null;
  let earlyCapturedPath = null;
  let lastCandidate = null;
  let userAborted = false;

  const captureController = new AbortController();
  const onExternalAbort = () => {
    userAborted = true;
    captureController.abort();
  };
  if (signal) {
    if (signal.aborted) {
      throw new Error('任务已取消');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const tryCaptureCandidate = (candidate, requireStable) => {
    if (earlyCapturedPath || userAborted || !candidate) return;
    const isStable =
      !requireStable ||
      (lastCandidate &&
        lastCandidate.path === candidate.path &&
        lastCandidate.size === candidate.size &&
        lastCandidate.mtimeMs === candidate.mtimeMs);
    lastCandidate = candidate;
    if (!isStable) return;
    try {
      earlyCapturedPath = copyImageWithRealExt(candidate.path, jobDir);
      onProgress?.('图片已生成，正在快速收尾...');
      captureController.abort();
    } catch {
      // Wait for the next poll tick or normal CLI exit if copy races with flush
    }
  };

  const pollTimer = setInterval(() => {
    if (earlyCapturedPath || userAborted) return;
    const fromJobDir = findNewestImageInDir(jobDir, {
      afterMs,
      recursive: true,
      excludePaths: excludedPaths,
    });
    if (fromJobDir) {
      try {
        const st = fs.statSync(fromJobDir);
        if (st.size > 0) {
          tryCaptureCandidate({ path: fromJobDir, size: st.size, mtimeMs: st.mtimeMs }, true);
          return;
        }
      } catch {
        // ignore transient stat error
      }
    }
    if (rootConvId && brainRoot) {
      const convDir = path.join(brainRoot, rootConvId);
      const hit = findGeneratedImageInBrainDir(convDir, { afterMs, excludedPaths });
      if (hit) {
        tryCaptureCandidate(hit, true);
      }
    }
  }, 250);
  pollTimer.unref?.();

  onProgress?.('正在启动 Antigravity CLI 后台生图...');

  let spawnResult = { code: 0, stdout: '', stderr: '' };
  try {
    spawnResult = await spawnCliProcess(bin, args, {
      cwd: jobDir,
      timeoutMs: 240_000,
      signal: captureController.signal,
      onLine: (line) => {
        try {
          const evt = JSON.parse(line);
          if (!rootConvId && evt.event === 'init' && isSafeConversationId(evt.conversation_id)) {
            rootConvId = String(evt.conversation_id).trim();
          }
          if (evt.event === 'step_update' && evt.step_update) {
            const su = evt.step_update;
            if (su.text_delta) deltaText += String(su.text_delta);
            const st = String(su.step_type || '');
            if (st && st !== 'user_input' && st !== 'agent_response') {
              onProgress?.('Antigravity 正在调用 image-generator 生成图片...');
            }
          } else if (evt.event === 'result' && evt.result?.response) {
            finalResultText = String(evt.result.response);
          } else if (evt.type === 'assistant' && evt.message?.content) {
            for (const item of evt.message.content) {
              if (item.type === 'text' && item.text) textFragments.push(item.text);
            }
            onProgress?.('Antigravity 正在调用 image-generator 生成图片...');
          } else if (evt.type === 'result' && evt.result) {
            finalResultText = String(evt.result);
          }
        } catch {
          textFragments.push(line);
        }
      },
    });
  } catch (err) {
    if (!earlyCapturedPath || userAborted) {
      throw err;
    }
  } finally {
    clearInterval(pollTimer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }

  const combinedText = (finalResultText || [deltaText, ...textFragments].filter(Boolean).join('\n')).trim();

  if (earlyCapturedPath && !userAborted) {
    return {
      filePath: earlyCapturedPath,
      modelLabel: model || 'gemini-4-hydrogen-low',
      rawOutput: combinedText.slice(0, 1000),
    };
  }

  const { code, stdout, stderr } = spawnResult;
  // Layer 1: file inside jobDir (strictly excluding input reference / guide files)
  let foundPath = findNewestImageInDir(jobDir, {
    afterMs,
    recursive: true,
    excludePaths: excludedPaths,
  });
  // Layer 2: top-level file inside this turn's own brain directory
  if (!foundPath && rootConvId && brainRoot) {
    const hit = findGeneratedImageInBrainDir(path.join(brainRoot, rootConvId), {
      afterMs,
      excludedPaths,
    });
    if (hit) foundPath = hit.path;
  }
  // Layer 3: absolute image path in stdout / parsed fragments
  if (!foundPath) {
    const candidates = extractImagePathsFromText([stdout, combinedText].join('\n'), {
      afterMs,
      excludePaths: excludedPaths,
    });
    foundPath = candidates[0] || null;
  }

  if (!foundPath) {
    const modelText = combinedText;
    const cleanedStderr = (stderr || '')
      .split(/\r?\n/)
      .filter((line) => !/root agent idle;\s*waiting for \d+ background task/i.test(line))
      .join('\n')
      .trim();
    const errPreview = (modelText || cleanedStderr || stderr || stdout || '').trim().slice(-400);
    throw new Error(
      `Antigravity CLI 未产出有效图片 (exit=${code})${errPreview ? `: ${errPreview}` : ''}`
    );
  }

  return {
    filePath: foundPath,
    modelLabel: model || 'gemini-4-hydrogen-low',
    rawOutput: combinedText.slice(0, 1000),
  };
}
