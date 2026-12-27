import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectImageMimeFromFile, isValidImageFile } from '../storage.mjs';
import {
  SUBJECT_REF_RULE,
  auxReferenceRule,
  extractImagePathsFromText,
  findNewestImageInDir,
  probeCliVersion,
  resolveBinary,
  spawnCliProcess,
} from './utils.mjs';

const CODEX_MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const SAFE_THREAD_ID_RE = /^[a-z0-9][a-z0-9_-]{7,96}$/i;

export function isSafeCodexThreadId(id) {
  return typeof id === 'string' && SAFE_THREAD_ID_RE.test(id.trim());
}

function copyCodexImageWithRealExt(srcPath, jobDir) {
  const mime = detectImageMimeFromFile(srcPath);
  const ext = (mime && CODEX_MIME_TO_EXT[mime]) || path.extname(srcPath) || '.png';
  const destPath = path.join(jobDir, `result${ext}`);
  if (path.resolve(srcPath) === path.resolve(destPath)) return destPath;
  const tmpPath = `${destPath}.part-${process.pid}-${Date.now()}`;
  fs.copyFileSync(srcPath, tmpPath);
  fs.renameSync(tmpPath, destPath);
  return destPath;
}

export const CODEX_CLI_MODELS = [
  { id: 'gpt-6-astra', label: 'GPT-6 Astra (默认)' },
  { id: 'gpt-6.2-astra', label: 'GPT-6.2 Astra' },
  { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol' },
  { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
];

export function discoverCodexModels() {
  const codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex');
  let defaultModel = null;
  try {
    const tomlPath = path.join(codexHome, 'config.toml');
    if (fs.existsSync(tomlPath)) {
      const toml = fs.readFileSync(tomlPath, 'utf8');
      const topSection = toml.split(/^\s*\[/m)[0] || '';
      const match = topSection.match(/^\s*model\s*=\s*["']([^"']+)["']/m);
      if (match?.[1]?.trim()) {
        defaultModel = match[1].trim();
      }
    }
  } catch {
    // ignore optional config
  }

  try {
    const cachePath = path.join(codexHome, 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const list = Array.isArray(parsed?.models) ? parsed.models : [];
      const visible = list
        .filter((item) => !item?.visibility || item.visibility === 'list')
        .sort((a, b) => {
          const pa = Number.isFinite(Number(a?.priority)) ? Number(a.priority) : 999;
          const pb = Number.isFinite(Number(b?.priority)) ? Number(b.priority) : 999;
          return pa - pb;
        });

      const seen = new Set();
      const models = [];

      const defaultEntry = defaultModel
        ? visible.find((item) => String(item.slug || item.id || '').trim() === defaultModel)
        : null;
      if (defaultModel) {
        seen.add(defaultModel);
        const displayName = defaultEntry?.display_name
          ? String(defaultEntry.display_name)
          : defaultModel;
        models.push({
          id: defaultModel,
          label: `${displayName} (默认)`,
          ...(defaultEntry?.description ? { description: String(defaultEntry.description) } : {}),
        });
      }
      for (const item of visible) {
        const slug = String(item.slug || item.id || '').trim();
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        models.push({
          id: slug,
          label: item.display_name ? String(item.display_name) : slug,
          ...(item.description ? { description: String(item.description) } : {}),
        });
      }
      if (models.length > 0) return models;
    }
  } catch {
    // fallback below
  }

  if (defaultModel) {
    const rest = CODEX_CLI_MODELS.filter((m) => m.id !== defaultModel);
    return [{ id: defaultModel, label: `${defaultModel} (默认)` }, ...rest];
  }
  return CODEX_CLI_MODELS;
}

export function findCodexBinary(customPath = null) {
  const home = os.homedir();
  const candidates = [customPath, process.env.CODEX_BIN];
  if (process.platform === 'win32') {
    if (process.env.LOCALAPPDATA) {
      candidates.push(
        path.join(process.env.LOCALAPPDATA, 'Programs', 'codex', 'codex.exe'),
        path.join(process.env.LOCALAPPDATA, 'Programs', 'OpenAI', 'Codex', 'codex.exe'),
        path.join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'codex.exe')
      );
    }
    if (process.env.APPDATA) {
      candidates.push(
        path.join(process.env.APPDATA, 'npm', 'codex.cmd'),
        path.join(process.env.APPDATA, 'npm', 'codex.exe')
      );
    }
    candidates.push(path.join(home, '.local', 'bin', 'codex.exe'));
  } else {
    candidates.push(
      '/Applications/ChatGPT.app/Contents/Resources/codex-cli/CodexCLI.app/Contents/MacOS/codex',
      path.join(home, '.local', 'bin', 'codex'),
      '/usr/local/bin/codex',
      '/opt/homebrew/bin/codex'
    );
  }
  return resolveBinary(candidates, ['codex']);
}

export async function probeCodexVersion(bin = findCodexBinary()) {
  return probeCliVersion(bin, ['--version'], 3_500);
}

const CODEX_RESOLUTION_HINTS = {
  '1K': '1K standard resolution (~1024px)',
  '2K': '2K high resolution (~2048px, crisp fine detail)',
  '4K': '4K ultra-high resolution (~4096px, maximum micro-detail)',
};

export function buildCodexInstruction({
  prompt,
  negativePrompt,
  aspectRatio,
  resolution = 'auto',
  referenceImages,
}) {
  const lines = [
    'FAST IMAGE PASSTHROUGH: Do NOT think at length, do NOT rewrite or expand the user prompt.',
    'On your very first step, immediately call your built-in `image_generation` tool once with the user prompt below.',
    'Do NOT run any shell commands, do NOT copy/save files to the working directory, and do NOT write a summary after generating — simply reply "OK".',
    '',
    `Prompt:\n${prompt || 'Create a clean, detailed high-quality artwork.'}`,
  ];
  const auxRule = auxReferenceRule(prompt, referenceImages);
  if (auxRule) lines.push('', auxRule);
  if (negativePrompt) {
    lines.push('', `Avoid / Negative constraints: ${negativePrompt}`);
  }
  if (aspectRatio && aspectRatio !== 'auto') {
    lines.push('', `Preferred aspect ratio: ${aspectRatio}`);
  }
  if (resolution && resolution !== 'auto') {
    lines.push('', `Target output resolution: ${CODEX_RESOLUTION_HINTS[resolution] || resolution}`);
  }
  if (Array.isArray(referenceImages) && referenceImages.length > 0) {
    lines.push(
      '',
      'Attached reference images in exact order (user prompt may cite @图1/@图2 or Image 1/Image 2 — follow each role carefully):'
    );
    referenceImages.forEach((ref, i) => {
      const idx = ref.index || i + 1;
      lines.push(`- 图${idx} / Image ${idx} [${ref.role || 'reference'}] ${ref.title || ref.filename || ref.filePath}`);
    });
    if (referenceImages.some((r) => r.role === 'subject')) {
      lines.push(SUBJECT_REF_RULE);
    }
  }
  return lines.join('\n');
}

let activeCodexJobs = 0;
const claimedCodexImages = new Set();

function rememberClaimedImage(filePath) {
  if (!filePath) return;
  claimedCodexImages.add(filePath);
  if (claimedCodexImages.size > 200) {
    const first = claimedCodexImages.values().next().value;
    claimedCodexImages.delete(first);
  }
}

const SAFE_MCP_NAME_RE = /^[a-zA-Z0-9_-]+$/;

/**
 * List MCP servers enabled in `~/.codex/config.toml` so image generation can disable
 * unrelated slow MCPs (e.g. `node_repl` with 120s startup timeout) without discarding proxy settings.
 */
export function readEnabledCodexMcpServers(codexHome = process.env.CODEX_HOME?.trim() || path.join(os.homedir(), '.codex')) {
  const tomlPath = path.join(codexHome, 'config.toml');
  try {
    if (!fs.existsSync(tomlPath)) return [];
    const txt = fs.readFileSync(tomlPath, 'utf8');
    const names = [];
    const seen = new Set();
    const sectionRe = /^\[mcp_servers\.([a-zA-Z0-9_-]+)\]([\s\S]*?)(?=^\[|(?![\s\S]))/gm;
    let m;
    while ((m = sectionRe.exec(txt)) !== null) {
      const name = m[1];
      if (!SAFE_MCP_NAME_RE.test(name) || seen.has(name)) continue;
      const body = m[2] || '';
      if (/^\s*enabled\s*=\s*false\b/m.test(body)) continue;
      seen.add(name);
      names.push(name);
    }
    return names;
  } catch {
    return [];
  }
}

export function buildCodexExecArgs({ jobDir, lastMsgPath, model, referenceImages, instruction, disabledMcps = [] }) {
  const args = [
    'exec',
    '--ephemeral',
    '--skip-git-repo-check',
    '--enable',
    'image_generation',
    '-c',
    'model_reasoning_effort="low"',
    '-c',
    'notify=[]',
    '-s',
    'workspace-write',
    '--json',
    '-C',
    jobDir,
    '-o',
    lastMsgPath,
  ];
  for (const mcpName of disabledMcps) {
    if (SAFE_MCP_NAME_RE.test(mcpName)) {
      args.push('-c', `mcp_servers.${mcpName}.enabled=false`);
    }
  }
  if (model) {
    args.push('-m', model);
  }
  if (Array.isArray(referenceImages)) {
    for (const ref of referenceImages) {
      if (ref.filePath && fs.existsSync(ref.filePath)) {
        args.push('-i', ref.filePath);
      }
    }
  }
  // `-i <FILE>...` is variadic: terminate options so the instruction isn't swallowed as an image path
  args.push('--', instruction);
  return args;
}

export async function generateWithCodexCli({
  binaryPath,
  customPath,
  jobDir,
  prompt,
  negativePrompt,
  aspectRatio,
  resolution = 'auto',
  referenceImages,
  model = 'gpt-6.1-terra',
  codexGenRoot = path.join(os.homedir(), '.codex', 'generated_images'),
  signal,
  onProgress,
}) {
  const bin = binaryPath || findCodexBinary(customPath);
  if (!bin) {
    throw new Error('未找到本地 codex CLI 可执行文件');
  }

  fs.mkdirSync(jobDir, { recursive: true });
  const lastMsgPath = path.join(jobDir, 'last_message.txt');
  const instruction = buildCodexInstruction({
    prompt,
    negativePrompt,
    aspectRatio,
    resolution,
    referenceImages,
  });

  const args = buildCodexExecArgs({
    jobDir,
    lastMsgPath,
    model,
    referenceImages,
    instruction,
    disabledMcps: readEnabledCodexMcpServers(),
  });

  const startedAt = Date.now();
  const afterMs = startedAt - 2500;
  const excludedPaths = new Set(
    (Array.isArray(referenceImages) ? referenceImages : [])
      .map((r) => (r?.filePath ? path.resolve(r.filePath) : ''))
      .filter(Boolean)
  );
  let threadId = null;
  const textFragments = [];
  let earlyCapturedPath = null;
  let earlySourcePath = null;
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

  const tryCaptureCandidate = (candidatePath) => {
    if (earlyCapturedPath || userAborted || !candidatePath) return;
    const resolved = path.resolve(candidatePath);
    if (excludedPaths.has(resolved) || claimedCodexImages.has(candidatePath)) return;
    try {
      const st = fs.statSync(candidatePath);
      if (st.size <= 0 || st.mtimeMs < afterMs) return;
      if (!isValidImageFile(candidatePath)) return;
      const isStable =
        lastCandidate &&
        lastCandidate.path === candidatePath &&
        lastCandidate.size === st.size &&
        lastCandidate.mtimeMs === st.mtimeMs;
      lastCandidate = { path: candidatePath, size: st.size, mtimeMs: st.mtimeMs };
      if (!isStable) return;
      earlyCapturedPath = copyCodexImageWithRealExt(candidatePath, jobDir);
      earlySourcePath = candidatePath;
      rememberClaimedImage(candidatePath);
      onProgress?.('图片已生成，正在快速收尾...');
      captureController.abort();
    } catch {
      // Wait for next poll tick if image is still flushing
    }
  };

  const pollTimer = setInterval(() => {
    if (earlyCapturedPath || userAborted) return;
    if (threadId && isSafeCodexThreadId(threadId) && codexGenRoot) {
      const threadImg = findNewestImageInDir(path.join(codexGenRoot, threadId), {
        afterMs,
        recursive: true,
      });
      if (threadImg) {
        tryCaptureCandidate(threadImg);
        return;
      }
    }
    const jobImg = findNewestImageInDir(jobDir, {
      afterMs,
      recursive: true,
      excludePaths: excludedPaths,
    });
    if (jobImg) {
      tryCaptureCandidate(jobImg);
    }
  }, 250);
  pollTimer.unref?.();

  activeCodexJobs += 1;
  let spawnResult = { code: 0, stdout: '', stderr: '' };
  try {
    onProgress?.('正在启动 Codex CLI 生图...');

    try {
      spawnResult = await spawnCliProcess(bin, args, {
        cwd: jobDir,
        timeoutMs: 240_000,
        signal: captureController.signal,
        onLine: (line) => {
          try {
            const evt = JSON.parse(line);
            if (evt.thread_id && !threadId && isSafeCodexThreadId(evt.thread_id)) {
              threadId = String(evt.thread_id).trim();
            }
            if (evt.type === 'thread.started' && evt.thread_id) {
              if (isSafeCodexThreadId(evt.thread_id)) {
                threadId = String(evt.thread_id).trim();
              }
              onProgress?.('Codex 会话已建立，准备生图...');
            } else if (evt.type === 'item.started' && evt.item?.type) {
              if (String(evt.item.type).includes('image')) {
                onProgress?.('Codex 正在生成图像...');
              }
            } else if (evt.type === 'item.completed' && evt.item?.text) {
              textFragments.push(String(evt.item.text));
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
    }

    if (earlyCapturedPath && !userAborted) {
      return {
        filePath: earlyCapturedPath,
        modelLabel: model || 'gpt-6.1-terra',
        rawOutput: textFragments.join('\n').slice(0, 1000),
      };
    }

    const { code, stdout, stderr } = spawnResult;
    const lastMessage = fs.existsSync(lastMsgPath) ? fs.readFileSync(lastMsgPath, 'utf8') : '';

    // Layer 1: file inside jobDir (strictly excluding input reference / guide files)
    let foundPath = findNewestImageInDir(jobDir, {
      afterMs,
      recursive: true,
      excludePaths: excludedPaths,
    });

    // Layer 2: thread-specific generated_images folder
    if (!foundPath && threadId && isSafeCodexThreadId(threadId)) {
      foundPath = findNewestImageInDir(path.join(codexGenRoot, threadId), {
        afterMs,
        recursive: true,
        excludePaths: excludedPaths,
      });
    }

    // Layer 3: explicit text path match first, then global generated_images only when
    // no other Codex job is running concurrently and the image has not already been claimed.
    if (!foundPath) {
      const candidates = extractImagePathsFromText([lastMessage, stdout, ...textFragments].join('\n'), {
        afterMs,
        excludePaths: excludedPaths,
      });
      foundPath = candidates.find((p) => !claimedCodexImages.has(p)) || null;
    }
    if (!foundPath && activeCodexJobs === 1) {
      const candidate = findNewestImageInDir(codexGenRoot, {
        afterMs,
        recursive: true,
        excludePaths: excludedPaths,
      });
      if (candidate && !claimedCodexImages.has(candidate)) {
        foundPath = candidate;
      }
    }

    if (!foundPath) {
      const errPreview = (stderr || lastMessage || stdout || '').trim().slice(-400);
      throw new Error(
        `Codex CLI 未产出有效图片 (exit=${code})${errPreview ? `: ${errPreview}` : ''}`
      );
    }

    rememberClaimedImage(earlySourcePath || foundPath);
    return {
      filePath: foundPath,
      modelLabel: model || 'gpt-6.1-terra',
      rawOutput: (lastMessage || textFragments.join('\n')).slice(0, 1000),
    };
  } finally {
    clearInterval(pollTimer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
    activeCodexJobs = Math.max(0, activeCodexJobs - 1);
  }
}
