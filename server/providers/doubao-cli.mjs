import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { detectImageMime, detectImageMimeFromFile, isValidImageFile } from '../storage.mjs';
import {
  SUBJECT_REF_RULE,
  auxReferenceRule,
  buildCleanChildEnv,
  extractImagePathsFromText,
  findNewestImageInDir,
  getManagedNpmBinDir,
  probeCliVersion,
  resolveBinary,
  resolveWindowsShimInvocation,
  spawnCliProcess,
  stripAnsiControl,
} from './utils.mjs';

export const DOUBAO_DISPATCH_MODEL = 'seed-lite-7b';

export const DOUBAO_CLI_MODELS = [
  {
    id: 'seedream_5.5',
    label: 'Seedream 5.5 (推荐)',
    description: '旗舰视觉模型，中文排版与写实细节最强（原生约 1.5K 无水印）',
  },
  {
    id: 'seedream_5.0_pro',
    label: 'Seedream 5.0 Pro',
    description: '高质感商业摄影与设计海报（原生约 1.5K 无水印）',
  },
  {
    id: 'seedream_5.0_flash',
    label: 'Seedream 5.0 Flash',
    description: '高响应快速出图（原生约 1.5K 无水印）',
  },
  {
    id: 'seedream_4.5',
    label: 'Seedream 4.5',
    description: '经典稳健版本，适合风格化与改图',
  },
];

const VALID_SEEDREAM_VERSIONS = new Set(DOUBAO_CLI_MODELS.map((m) => m.id));

const DOUBAO_MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
};

const DOUBAO_CDN_URL_RE = /https:\/\/aka\.doubaocdn\.com\/s\/[A-Za-z0-9_-]{6,64}/g;
const SAFE_SESSION_ID_RE = /^[a-z0-9][a-z0-9_-]{4,80}$/i;

export function getDoubaoNativeBinaryPath() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    return path.join(localAppData, 'doubao_cli', 'app', 'current', 'doubao.exe');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'doubao_cli', 'app', 'current', 'doubao');
  }
  const xdgData = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(xdgData, 'doubao_cli', 'app', 'current', 'doubao');
}

export function findDoubaoBinary(customPath = null) {
  const home = os.homedir();
  const managedNpmBin = getManagedNpmBinDir();
  const candidates = [
    customPath,
    process.env.DOUBAO_BIN,
    getDoubaoNativeBinaryPath(),
  ];

  if (process.platform === 'win32') {
    candidates.push(
      path.join(managedNpmBin, 'doubao.cmd'),
      path.join(managedNpmBin, 'doubao.exe')
    );
    if (process.env.APPDATA) {
      candidates.push(
        path.join(process.env.APPDATA, 'npm', 'doubao.cmd'),
        path.join(process.env.APPDATA, 'npm', 'doubao.exe')
      );
    }
    candidates.push(path.join(home, '.local', 'bin', 'doubao.exe'));
  } else {
    candidates.push(
      path.join(managedNpmBin, 'doubao'),
      path.join(home, '.npm-global', 'bin', 'doubao'),
      path.join(home, '.local', 'bin', 'doubao'),
      '/opt/homebrew/bin/doubao',
      '/usr/local/bin/doubao'
    );
  }
  return resolveBinary(candidates, ['doubao']);
}

export async function probeDoubaoVersion(bin = findDoubaoBinary()) {
  return probeCliVersion(bin, ['--version'], 4_000);
}

/**
 * Check whether Doubao CLI has an authenticated account session (`doubao auth status`).
 */
export async function probeDoubaoAuth(bin = findDoubaoBinary(), { timeoutMs = 8_000 } = {}) {
  if (!bin) {
    return { authenticated: false, message: '未检测到 doubao CLI 可执行文件' };
  }
  const inv = resolveWindowsShimInvocation(bin, ['auth', 'status']);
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
        const combined = stripAnsiControl(`${stdout || ''}\n${stderr || ''}`).trim();
        if (/login_required|未登录|需要登录|not logged in/i.test(combined)) {
          resolve({
            authenticated: false,
            message: '尚未登录豆包账号，请扫码完成登录',
          });
          return;
        }
        if (!err && /登录成功|已通过验证|用户\s*ID|user\s*id/i.test(combined)) {
          const uidMatch = combined.match(/用户\s*ID[：:]\s*([A-Za-z0-9_-]+)/i);
          resolve({
            authenticated: true,
            userId: uidMatch?.[1] || null,
            message: uidMatch?.[1] ? `豆包账号已登录（ID ${uidMatch[1]}）` : '豆包账号已登录',
          });
          return;
        }
        if (err) {
          resolve({
            authenticated: false,
            message: combined.slice(0, 160) || '无法验证豆包登录状态，请重新扫码登录',
          });
          return;
        }
        resolve({
          authenticated: false,
          message: combined.slice(0, 160) || '尚未登录豆包账号，请扫码完成登录',
        });
      }
    );
  });
}

export function resolveDoubaoDimensions(aspectRatio = 'auto') {
  switch (String(aspectRatio || 'auto').trim()) {
    case '16:9':
      return { width: 2048, height: 1152, label: '16:9' };
    case '9:16':
      return { width: 1152, height: 2048, label: '9:16' };
    case '4:3':
      return { width: 1728, height: 1296, label: '4:3' };
    case '3:4':
      return { width: 1296, height: 1728, label: '3:4' };
    case '1:1':
      return { width: 1536, height: 1536, label: '1:1' };
    default:
      return { width: 1536, height: 1536, label: 'auto' };
  }
}

export function normalizeSeedreamVersion(model) {
  const raw = String(model || '').trim();
  if (VALID_SEEDREAM_VERSIONS.has(raw)) return raw;
  return 'seedream_5.5';
}

export function buildDoubaoInstruction({
  prompt,
  negativePrompt,
  aspectRatio = 'auto',
  referenceImages = [],
  model = 'seedream_5.5',
}) {
  const refs = (Array.isArray(referenceImages) ? referenceImages : []).filter((r) => r?.filePath);
  const seedreamVersion = normalizeSeedreamVersion(model);
  const dims = resolveDoubaoDimensions(aspectRatio);

  const corePromptLines = [prompt || 'Create a high-quality visual artwork.'];
  const auxRule = auxReferenceRule(prompt, refs);
  if (auxRule) corePromptLines.push(auxRule);
  if (negativePrompt) {
    corePromptLines.push(`Avoid / Negative constraints: ${negativePrompt}`);
  }
  if (refs.length > 0) {
    corePromptLines.push(
      'Reference image mapping (in exact image_reference_url_list order): ' +
        refs
          .map(
            (r, i) =>
              `图${r.index || i + 1} / Image ${r.index || i + 1} [${r.role || 'reference'}]${r.title ? ` ${r.title}` : ''}`
          )
          .join('; ')
    );
    if (refs.some((r) => r.role === 'subject')) {
      corePromptLines.push(SUBJECT_REF_RULE);
    }
  }

  const finalPrompt = corePromptLines.join('\n');

  if (refs.length === 0) {
    return [
      '极速生图透传模式：严禁调用 Bash、Read、Write 或任何本地脚本/超分工具，严禁下载图片或复核文件，严禁扩写或改写用户提示词。',
      `第 1 步：立即直接调用一次内置文生图工具 \`image_gen\`，传参 model_version="${seedreamVersion}"、width=${dims.width}、height=${dims.height}，并将下方提示词原样传入 prompt：`,
      '"""',
      finalPrompt,
      '"""',
      '第 2 步：拿到结果后不要做任何额外解释或总结，只输出一行标记：',
      'GENERATED_IMAGE_URL: <原始 https://aka.doubaocdn.com/s/... 链接>',
    ].join('\n');
  }

  const uploadPaths = refs.map((r) => r.filePath);
  const ratioLine =
    aspectRatio && aspectRatio !== 'auto'
      ? `目标宽高比：${dims.label}（width=${dims.width}, height=${dims.height}）`
      : '目标宽高比：保持与图1主体参考图一致（如提示词另有比例要求则遵照提示词）';

  return [
    '极速图生图透传模式：严禁调用 Bash、Read、Write 或任何本地脚本/图像处理工具，严禁下载或再次读取成图，严禁改写用户意图。',
    `第 1 步：立即调用一次 \`FileBatchUpload\` 批量上传以下本地参考图（严格保持顺序）：${JSON.stringify(uploadPaths)}`,
    `第 2 步：立即调用一次内置图生图工具 \`image_edit\`，将上传得到的 URL 按同样顺序放入 \`image_reference_url_list\`，model_version="${seedreamVersion}"，${ratioLine}，并将下方提示词原样传入：`,
    '"""',
    finalPrompt,
    '"""',
    '第 3 步：生成完成后，严禁输出参考图 URL，只输出最终生成结果的那一行标记：',
    'GENERATED_IMAGE_URL: <最终生成结果的 https://aka.doubaocdn.com/s/... 链接>',
  ].join('\n');
}

/**
 * Extract Doubao CDN short URLs ONLY from complete accumulated text (never from split stream_event deltas).
 */
export function extractDoubaoImageUrls(text) {
  if (!text) return [];
  const matches = String(text).match(DOUBAO_CDN_URL_RE) || [];
  return Array.from(new Set(matches));
}

/**
 * Pick the generated image URL from accumulated response text, preferring explicit `GENERATED_IMAGE_URL:`
 * markers and skipping known uploaded reference URLs.
 */
export function pickDoubaoGeneratedUrl(text, { excludedUrls = new Set() } = {}) {
  const raw = String(text || '');
  const markerMatches = Array.from(
    raw.matchAll(/GENERATED_IMAGE_URL\s*[:：]\s*(https:\/\/aka\.doubaocdn\.com\/s\/[A-Za-z0-9_-]{6,64})/gi)
  );
  for (let i = markerMatches.length - 1; i >= 0; i -= 1) {
    const candidate = markerMatches[i][1];
    if (candidate && !excludedUrls.has(candidate)) return candidate;
  }

  // Prefer URLs on lines labeled as generated/output result
  const resultLabelMatches = Array.from(
    raw.matchAll(/(?:生成结果|结果|最终|output|generated)[^\n]{0,30}(https:\/\/aka\.doubaocdn\.com\/s\/[A-Za-z0-9_-]{6,64})/gi)
  );
  for (let i = resultLabelMatches.length - 1; i >= 0; i -= 1) {
    const candidate = resultLabelMatches[i][1];
    if (candidate && !excludedUrls.has(candidate)) return candidate;
  }

  const all = extractDoubaoImageUrls(raw).filter((u) => !excludedUrls.has(u));
  if (all.length === 0) return null;
  // In multi-ref summaries, reference URLs appear before the generated result URL -> last URL wins.
  return all[all.length - 1];
}

function sha256Buffer(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function hashFileSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    return sha256Buffer(fs.readFileSync(filePath));
  } catch {
    return null;
  }
}

function copyLocalImageToJobDir(srcPath, jobDir) {
  const mime = detectImageMimeFromFile(srcPath);
  const ext = (mime && DOUBAO_MIME_TO_EXT[mime]) || path.extname(srcPath) || '.png';
  const destPath = path.join(jobDir, `result${ext}`);
  if (path.resolve(srcPath) === path.resolve(destPath)) return destPath;
  const tmpPath = `${destPath}.part-${process.pid}-${Date.now()}`;
  fs.copyFileSync(srcPath, tmpPath);
  fs.renameSync(tmpPath, destPath);
  return destPath;
}

/**
 * Download an image from `aka.doubaocdn.com` (must use GET + follow redirects; HEAD returns 404).
 */
export async function downloadDoubaoImage(
  url,
  jobDir,
  { signal, timeoutMs = 60_000, excludeHashes = new Set(), fetchImpl = globalThis.fetch } = {}
) {
  if (!url) throw new Error('缺少豆包生图结果 URL');
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) throw new Error('任务已取消');
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  timer.unref?.();

  try {
    const res = await fetchImpl(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`下载豆包生图失败（HTTP ${res.status}）`);
    }
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);
    if (buf.length === 0) {
      throw new Error('豆包返回空图片数据');
    }
    const mime = detectImageMime(buf);
    if (!mime) {
      throw new Error('豆包返回内容不是有效图片格式');
    }
    if (excludeHashes.size > 0 && excludeHashes.has(sha256Buffer(buf))) {
      throw new Error('下载到的图片与输入参考图完全相同，未能识别到新生成的图像');
    }
    const ext = DOUBAO_MIME_TO_EXT[mime] || '.png';
    const destPath = path.join(jobDir, `result${ext}`);
    const tmpPath = `${destPath}.part-${process.pid}-${Date.now()}`;
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, destPath);
    return destPath;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

function scheduleSessionCleanup(bin, sessionId) {
  if (!bin || !sessionId || !SAFE_SESSION_ID_RE.test(sessionId)) return;
  try {
    const inv = resolveWindowsShimInvocation(bin, ['delete', sessionId, '--yes']);
    const child = spawn(inv.command, inv.args, {
      stdio: 'ignore',
      detached: true,
      windowsHide: true,
      shell: inv.shell,
      env: buildCleanChildEnv(inv),
    });
    child.on('error', () => {});
    child.unref?.();
  } catch {
    // non-fatal cleanup error
  }
}

export async function generateWithDoubaoCli({
  binaryPath,
  customPath,
  jobDir,
  prompt,
  negativePrompt,
  aspectRatio = 'auto',
  resolution = 'auto',
  referenceImages = [],
  model = 'seedream_5.5',
  signal,
  onProgress,
  fetchImpl = globalThis.fetch,
  cleanupSession = true,
}) {
  const bin = binaryPath || findDoubaoBinary(customPath);
  if (!bin) {
    throw new Error('未找到本地 doubao CLI 可执行文件，请先在设置中一键接入豆包 CLI');
  }

  fs.mkdirSync(jobDir, { recursive: true });
  const seedreamVersion = normalizeSeedreamVersion(model);
  const instruction = buildDoubaoInstruction({
    prompt,
    negativePrompt,
    aspectRatio,
    resolution,
    referenceImages,
    model: seedreamVersion,
  });

  const args = [
    '-C',
    jobDir,
    '--model',
    DOUBAO_DISPATCH_MODEL,
    '--effort',
    'low',
    '--permission-mode',
    'always_allow',
    '--output-format',
    'stream-json',
    '-p',
    instruction,
  ];

  const startedAt = Date.now();
  const afterMs = startedAt - 2500;
  const refs = (Array.isArray(referenceImages) ? referenceImages : []).filter((r) => r?.filePath);
  const excludedPaths = new Set(refs.map((r) => path.resolve(r.filePath)));
  const excludedHashes = new Set(refs.map((r) => hashFileSafe(r.filePath)).filter(Boolean));

  let sessionId = null;
  let streamedDelta = '';
  const assistantTexts = [];
  let finalResultText = '';
  const nonJsonLines = [];

  onProgress?.(
    refs.length > 0
      ? `正在通过豆包 CLI (${seedreamVersion}) 上传参考图并改图...`
      : `正在通过豆包 CLI (${seedreamVersion}) 生成图像...`
  );

  const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
    cwd: jobDir,
    timeoutMs: 240_000,
    signal,
    onLine: (line) => {
      try {
        const evt = JSON.parse(line);
        if (!sessionId && evt.session_id && SAFE_SESSION_ID_RE.test(String(evt.session_id))) {
          sessionId = String(evt.session_id).trim();
        }
        if (evt.type === 'stream_event' && evt.event?.delta?.text) {
          streamedDelta += String(evt.event.delta.text);
        } else if (evt.type === 'assistant' && Array.isArray(evt.message?.content)) {
          for (const item of evt.message.content) {
            if (item.type === 'tool_use') {
              if (item.name === 'FileBatchUpload') {
                onProgress?.('正在向豆包上传本地参考图...');
              } else if (item.name === 'Bash') {
                onProgress?.('正在拉取豆包生成图片...');
              }
            } else if (item.type === 'text' && item.text) {
              assistantTexts.push(String(item.text));
            }
          }
        } else if (evt.type === 'result') {
          if (evt.session_id && SAFE_SESSION_ID_RE.test(String(evt.session_id))) {
            sessionId = String(evt.session_id).trim();
          }
          if (typeof evt.result?.content === 'string' && evt.result.content) {
            finalResultText = evt.result.content;
          } else if (typeof evt.result === 'string' && evt.result) {
            finalResultText = evt.result;
          }
        }
      } catch {
        nonJsonLines.push(line);
      }
    },
  });

  // Always prefer complete, non-chunked message text so URLs are never cut mid-token.
  const completeText = (
    finalResultText ||
    assistantTexts.join('\n') ||
    streamedDelta ||
    nonJsonLines.join('\n')
  ).trim();

  if (/login_required|当前未登录|请运行.*doubao login/i.test(`${completeText}\n${stderr || ''}`)) {
    throw new Error('豆包 CLI 尚未登录或登录态已失效，请在设置 → CLI 接入中扫码重新登录');
  }

  let outputPath = null;

  // Layer 1: Extract generated aka.doubaocdn.com URL from complete text & download directly via GET
  const candidateUrl = pickDoubaoGeneratedUrl(completeText);
  if (candidateUrl) {
    onProgress?.('图片已生成，正在下载高清原图...');
    try {
      outputPath = await downloadDoubaoImage(candidateUrl, jobDir, {
        signal,
        excludeHashes: excludedHashes,
        fetchImpl,
      });
    } catch (downloadErr) {
      // Try other URLs from newest to oldest if the first one failed (e.g., matched a ref URL)
      const fallbackUrls = extractDoubaoImageUrls(completeText)
        .filter((u) => u !== candidateUrl)
        .reverse();
      for (const fallbackUrl of fallbackUrls) {
        try {
          outputPath = await downloadDoubaoImage(fallbackUrl, jobDir, {
            signal,
            excludeHashes: excludedHashes,
            fetchImpl,
          });
          break;
        } catch {
          // continue
        }
      }
      if (!outputPath) {
        // Fall through to local file layers before throwing
        const localHit = findNewestImageInDir(jobDir, {
          afterMs,
          recursive: true,
          excludePaths: excludedPaths,
        });
        if (localHit && isValidImageFile(localHit)) {
          outputPath = copyLocalImageToJobDir(localHit, jobDir);
        } else {
          throw downloadErr;
        }
      }
    }
  }

  // Layer 2: Fallback to any newly saved image inside jobDir
  if (!outputPath) {
    const localHit = findNewestImageInDir(jobDir, {
      afterMs,
      recursive: true,
      excludePaths: excludedPaths,
    });
    if (localHit) {
      outputPath = copyLocalImageToJobDir(localHit, jobDir);
    }
  }

  // Layer 3: Fallback to absolute image paths mentioned in output text
  if (!outputPath) {
    const pathCandidates = extractImagePathsFromText([completeText, stdout].join('\n'), {
      afterMs,
      excludePaths: excludedPaths,
    });
    if (pathCandidates[0]) {
      outputPath = copyLocalImageToJobDir(pathCandidates[0], jobDir);
    }
  }

  if (cleanupSession && sessionId) {
    scheduleSessionCleanup(bin, sessionId);
  }

  if (!outputPath) {
    const errPreview = (completeText || stripAnsiControl(stderr || '') || stripAnsiControl(stdout || ''))
      .trim()
      .slice(-400);
    throw new Error(
      `豆包 CLI 未产出有效图片 (exit=${code})${errPreview ? `: ${errPreview}` : ''}`
    );
  }

  return {
    filePath: outputPath,
    modelLabel: seedreamVersion,
    rawOutput: completeText.slice(0, 1000),
  };
}
