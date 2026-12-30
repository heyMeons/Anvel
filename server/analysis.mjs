/**
 * Image analysis: extract transferable, subject-agnostic reference attributes from an image
 * (pose, art style, linework, composition, lighting, color) via any connected local CLI.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';
import { runClaudePrint } from './providers/claude-cli.mjs';
import { runGeminiPrint } from './providers/gemini-cli.mjs';
import { getProviderCatalog, pickRecommendedModel } from './providers/index.mjs';
import { spawnCliProcess } from './providers/utils.mjs';
import { buildReversePromptInstruction, parseReversePromptOutput } from './skills.mjs';

/**
 * Downscale a large image to a lightweight JPEG proxy (e.g. max 512px, ~30KB) in pure JS (~80ms)
 * so vision models don't waste seconds reading & encoding multi-megabyte 2K/4K files.
 */
export function createVisionProxyImage(imagePath, jobDir, maxSide = 512) {
  if (!imagePath || !maxSide || maxSide <= 0) return imagePath;
  try {
    const img = decodeImageFile(imagePath);
    const longest = Math.max(img.width, img.height);
    if (longest <= maxSide && img.format === 'jpeg') {
      return imagePath;
    }
    const scale = Math.min(1, maxSide / longest);
    const tw = Math.max(32, Math.round(img.width * scale));
    const th = Math.max(32, Math.round(img.height * scale));
    const out = new Uint8Array(tw * th * 4);
    const invScale = 1 / scale;
    for (let y = 0; y < th; y += 1) {
      const sy0 = Math.min(img.height - 1, Math.floor(y * invScale));
      const sy1 = Math.min(img.height - 1, Math.max(sy0, Math.floor((y + 1) * invScale) - 1));
      for (let x = 0; x < tw; x += 1) {
        const sx0 = Math.min(img.width - 1, Math.floor(x * invScale));
        const sx1 = Math.min(img.width - 1, Math.max(sx0, Math.floor((x + 1) * invScale) - 1));
        let r = 0;
        let g = 0;
        let b = 0;
        let count = 0;
        for (let sy = sy0; sy <= sy1; sy += 1) {
          const row = sy * img.width;
          for (let sx = sx0; sx <= sx1; sx += 1) {
            const si = (row + sx) * 4;
            r += img.data[si];
            g += img.data[si + 1];
            b += img.data[si + 2];
            count += 1;
          }
        }
        const di = (y * tw + x) * 4;
        out[di] = Math.round(r / count);
        out[di + 1] = Math.round(g / count);
        out[di + 2] = Math.round(b / count);
        out[di + 3] = 255;
      }
    }
    fs.mkdirSync(jobDir, { recursive: true });
    const proxyPath = path.join(jobDir, `vision-proxy-${maxSide}.jpg`);
    encodeImageFile(proxyPath, { data: out, width: tw, height: th, format: 'jpeg' }, { jpegQuality: 82 });
    return proxyPath;
  } catch {
    return imagePath;
  }
}

/**
 * Step down heavy reasoning tiers (`-xhigh`, `-high`, `-medium`) to the same family's `-low`
 * (or the lightest available vision model) for fast perception tasks like bounding-box detection.
 */
export function downgradeToFastModel(entry, requestedModel) {
  const models = Array.isArray(entry?.models) ? entry.models : [];
  if (models.length === 0) {
    if (!requestedModel) return undefined;
    return requestedModel.replace(/-(xhigh|high|medium)$/i, '-low');
  }
  const ids = models.map((m) => m.id);
  if (requestedModel && ids.includes(requestedModel)) {
    const lowCandidate = requestedModel.replace(/-(xhigh|high|medium)$/i, '-low');
    if (ids.includes(lowCandidate)) return lowCandidate;
    if (/-low$|flash|mini|fast/i.test(requestedModel)) return requestedModel;
  }
  const preferredFast = [
    'gemini-helium-low',
    'gemini-4-hydrogen-low',
    'gemini-4-carbon-low',
    'gemini-4-neon-low',
  ];
  for (const id of preferredFast) {
    if (ids.includes(id)) return id;
  }
  const anyLow = ids.find((id) => /-low$|flash|mini|fast/i.test(id));
  if (anyLow) return anyLow;
  return pickRecommendedModel(entry, 'analysis') || undefined;
}

export const ANALYSIS_DIMENSIONS = [
  {
    key: 'pose',
    label: '人物动作',
    tag: '动作参考',
    hint: '只写姿态与动作：身体朝向、躯干与四肢位置、重心、手势、头部角度、动态趋势。统一用「人物」指代；严禁写身份、性别年龄、发型、五官、表情以外的外貌、服饰配饰、手持物品、物种与颜色。画面无人物/动物时写「无人物动作」',
  },
  {
    key: 'style',
    label: '画面风格',
    tag: '画风参考',
    hint: '艺术流派与媒介、渲染方式、时代感、整体质感与完成度；只写「怎么画」，不写「画了什么」',
  },
  {
    key: 'linework',
    label: '线条笔触',
    tag: '线条参考',
    hint: '勾线有无与粗细变化、线条质感、笔触与涂抹方式、边缘硬软、色块与渐变处理、颗粒与纹理',
  },
  {
    key: 'composition',
    label: '构图布局',
    tag: '构图参考',
    hint: '画幅、景别、主体在画面中的位置与占比、视角与机位高度、透视与焦段、留白、景深、视觉引导线',
  },
  {
    key: 'lighting',
    label: '光影效果',
    tag: '光影参考',
    hint: '光源方向、类型与软硬、明暗对比、阴影形态、高光与反光、时段与氛围光',
  },
  {
    key: 'color',
    label: '色彩基调',
    tag: '色彩参考',
    hint: '主色与配色关系、各色大致占比、饱和度、明度、色温；用色彩关系表达，不绑定具体物体（写「大面积朱红为主色」，不写「红色车身」）',
  },
];

const DIMENSION_KEYS = new Set(ANALYSIS_DIMENSIONS.map((d) => d.key));

export function buildAnalysisInstruction(imagePath) {
  const dimLines = ANALYSIS_DIMENSIONS.map((d) => `- "${d.key}"（${d.label}）：${d.hint}`).join('\n');
  return [
    imagePath
      ? `Open and look carefully at the image file at: ${imagePath}`
      : 'Look carefully at the attached image.',
    'Do NOT generate, edit, copy or write any files. Do NOT call any image generation tool. Only analyze the image.',
    '',
    '请从以下维度提取这张图的「可迁移参考属性」，每个维度写一条中文提示词。',
    '这些提示词会被套用到另一张图的全新主体上（例如把这张图的画风套到一只小猫上），用途是辅助参考，不是复刻原图：',
    dimLines,
    '',
    '硬性要求：',
    '1. 主体零泄露（最重要）：所有维度都不得出现画面中的具体内容——人物身份与外貌、发型服饰、动物物种、车辆产品等物体、品牌文字、具体场景与地点。需要指代时只能写「主体」「人物」「背景」。',
    '2. 自检：把每条提示词套到一只小猫或一个杯子上仍然成立、且不会把原图的主体带进画面，才算合格。',
    '3. 每条 20-70 字，逗号分隔的短语，具体可视化，只描述该维度，不重复其他维度。',
    '',
    'Respond with ONLY one JSON object, no markdown fences, no extra text, exactly in this shape:',
    `{"dimensions":[${ANALYSIS_DIMENSIONS.map((d) => `{"key":"${d.key}","prompt":"..."}`).join(',')}]}`,
  ].join('\n');
}

function extractJsonCandidates(text) {
  const results = [];
  const src = String(text || '');
  for (let start = src.indexOf('{'); start >= 0; start = src.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < src.length; i++) {
      const ch = src[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const chunk = src.slice(start, i + 1);
          if (chunk.includes('dimensions')) {
            try {
              results.push(JSON.parse(chunk));
            } catch {
              // keep scanning
            }
          }
          break;
        }
      }
    }
  }
  return results;
}

export function parseAnalysisOutput(text) {
  const candidates = extractJsonCandidates(text);
  for (let i = candidates.length - 1; i >= 0; i--) {
    const raw = candidates[i]?.dimensions;
    const byKey = new Map();
    if (Array.isArray(raw)) {
      for (const item of raw) {
        const key = String(item?.key || '').trim();
        const prompt = String(item?.prompt || '').trim();
        if (DIMENSION_KEYS.has(key) && prompt) byKey.set(key, prompt);
      }
    } else if (raw && typeof raw === 'object') {
      for (const [key, value] of Object.entries(raw)) {
        const prompt = String(value || '').trim();
        if (DIMENSION_KEYS.has(key) && prompt) byKey.set(key, prompt);
      }
    }
    if (byKey.size > 0) {
      return ANALYSIS_DIMENSIONS.filter((d) => byKey.has(d.key)).map((d) => ({
        key: d.key,
        label: d.label,
        prompt: byKey.get(d.key),
      }));
    }
  }
  return null;
}

async function runAgyAnalysis({
  bin,
  imagePath,
  jobDir,
  assetsDir,
  model,
  signal,
  instruction,
  earlyParse = null,
}) {
  const args = [
    '-p',
    instruction || buildAnalysisInstruction(imagePath),
    '--dangerously-skip-permissions',
    '--disable-slash-commands',
    '--output-format',
    'stream-json',
    '--add-dir',
    jobDir,
  ];
  if (assetsDir && fs.existsSync(assetsDir)) args.push('--add-dir', assetsDir);
  if (model) args.push('--model', model);

  const deltas = [];
  const finals = [];
  let earlyParsed = null;
  const innerCtrl = new AbortController();
  const onOuterAbort = () => innerCtrl.abort();
  if (signal) {
    if (signal.aborted) innerCtrl.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    const res = await spawnCliProcess(bin, args, {
      cwd: jobDir,
      timeoutMs: 180_000,
      signal: innerCtrl.signal,
      onLine: (line) => {
        try {
          const evt = JSON.parse(line);
          if (evt.event === 'step_update' && evt.step_update?.text_delta) {
            deltas.push(String(evt.step_update.text_delta));
          } else if (evt.event === 'result' && evt.result?.response) {
            finals.push(String(evt.result.response));
          } else if (evt.type === 'result' && evt.result) {
            finals.push(String(evt.result));
          } else if (evt.type === 'assistant' && Array.isArray(evt.message?.content)) {
            for (const item of evt.message.content) {
              if (item.type === 'text' && item.text) deltas.push(item.text);
            }
          }
        } catch {
          deltas.push(line);
        }
        if (earlyParse && !earlyParsed) {
          const candidate = earlyParse(finals.join('\n') || deltas.join(''));
          if (candidate) {
            earlyParsed = candidate;
            innerCtrl.abort();
          }
        }
      },
    });
    code = res.code;
    stdout = res.stdout;
    stderr = res.stderr;
  } catch (err) {
    if (!earlyParsed) {
      if (signal) signal.removeEventListener('abort', onOuterAbort);
      throw err;
    }
  }
  if (signal) signal.removeEventListener('abort', onOuterAbort);
  return { code, stderr, texts: [finals.join('\n'), deltas.join(''), stdout], earlyParsed };
}

async function runCodexAnalysis({
  bin,
  imagePath,
  jobDir,
  model,
  signal,
  instruction,
  earlyParse = null,
}) {
  const lastMsgPath = path.join(jobDir, 'last_message.txt');
  const args = [
    'exec',
    '--ephemeral',
    '--skip-git-repo-check',
    '-s',
    'read-only',
    '-c',
    'model_reasoning_effort="low"',
    '-c',
    'mcp_servers={}',
    '-c',
    'notify=[]',
    '--json',
    '-C',
    jobDir,
    '-o',
    lastMsgPath,
  ];
  if (model) args.push('-m', model);
  args.push('-i', imagePath, '--', instruction || buildAnalysisInstruction(null));

  const fragments = [];
  let earlyParsed = null;
  const innerCtrl = new AbortController();
  const onOuterAbort = () => innerCtrl.abort();
  if (signal) {
    if (signal.aborted) innerCtrl.abort();
    else signal.addEventListener('abort', onOuterAbort, { once: true });
  }

  let code = 0;
  let stdout = '';
  let stderr = '';
  try {
    const res = await spawnCliProcess(bin, args, {
      cwd: jobDir,
      timeoutMs: 180_000,
      signal: innerCtrl.signal,
      onLine: (line) => {
        try {
          const evt = JSON.parse(line);
          if (evt.type === 'item.completed' && evt.item?.text) {
            fragments.push(String(evt.item.text));
          }
        } catch {
          fragments.push(line);
        }
        if (earlyParse && !earlyParsed) {
          const candidate = earlyParse(fragments.join('\n'));
          if (candidate) {
            earlyParsed = candidate;
            innerCtrl.abort();
          }
        }
      },
    });
    code = res.code;
    stdout = res.stdout;
    stderr = res.stderr;
  } catch (err) {
    if (!earlyParsed) {
      if (signal) signal.removeEventListener('abort', onOuterAbort);
      throw err;
    }
  }
  if (signal) signal.removeEventListener('abort', onOuterAbort);
  const lastMessage = fs.existsSync(lastMsgPath) ? fs.readFileSync(lastMsgPath, 'utf8') : '';
  return { code, stderr, texts: [lastMessage, fragments.join('\n'), stdout], earlyParsed };
}

async function runClaudeAnalysis({ bin, imagePath, jobDir, assetsDir, model, signal, instruction }) {
  const res = await runClaudePrint({
    bin,
    prompt: instruction || buildAnalysisInstruction(imagePath),
    cwd: jobDir,
    assetsDir,
    model,
    signal,
    timeoutMs: 180_000,
  });
  return { code: res.code, stderr: res.stderr, texts: [res.text, res.stdout] };
}

async function runGeminiAnalysis({ bin, imagePath, jobDir, assetsDir, model, signal, instruction }) {
  const res = await runGeminiPrint({
    bin,
    prompt: instruction || buildAnalysisInstruction(imagePath),
    cwd: jobDir,
    assetsDir,
    model,
    signal,
    timeoutMs: 180_000,
  });
  return { code: res.code, stderr: res.stderr, texts: [res.text, res.stdout] };
}

/**
 * Generic vision-analysis runner across connected local CLIs (AGY / Codex / Claude / Gemini)
 * with automatic fallback and caller-supplied instruction builder + parser.
 */
export async function runVisionInstructionOnImage({
  imagePath,
  buildInstruction,
  parseResult,
  provider,
  model,
  jobDir,
  assetsDir,
  signal,
  catalog = null,
  fastMode = false,
  maxImageSide = 0,
  preferDirectImageCli = false,
}) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('找不到待分析的图片文件');
  fs.mkdirSync(jobDir, { recursive: true });

  const effectiveImagePath =
    maxImageSide > 0 ? createVisionProxyImage(imagePath, jobDir, maxImageSide) : imagePath;

  const list = Array.isArray(catalog) ? catalog : getProviderCatalog();
  const connected = list.filter((p) => p.connected && p.installed && p.capabilities?.analysis);
  if (connected.length === 0) {
    throw new Error('尚未接入可用于画面识别的本地 CLI，请前往设置一键接入');
  }

  // Order providers: for fast direct-image tasks, prefer Codex `-i` (skips extra Agent read_file turn!)
  const ordered = [];
  const pushUnique = (entry) => {
    if (entry && !ordered.some((o) => o.id === entry.id)) ordered.push(entry);
  };
  if (preferDirectImageCli) {
    pushUnique(connected.find((p) => p.id === 'codex-cli'));
  }
  pushUnique(connected.find((p) => p.id === provider));
  for (const p of connected) pushUnique(p);

  const tryParse = (run) => {
    if (run.earlyParsed) return run.earlyParsed;
    for (const text of run.texts || []) {
      const parsed = parseResult(text);
      if (parsed) return parsed;
    }
    return null;
  };

  let lastRun = null;
  let lastError = null;
  for (const entry of ordered) {
    if (signal?.aborted) throw new Error('任务已取消');
    const models = Array.isArray(entry.models) ? entry.models : [];
    let useModel;
    if (fastMode) {
      if (entry.id === 'codex-cli') {
        useModel =
          entry.id === provider && model && (models.length === 0 || models.some((m) => m.id === model))
            ? model
            : undefined;
      } else {
        useModel = downgradeToFastModel(entry, entry.id === provider ? model : null);
      }
    } else {
      useModel =
        entry.id === provider && model && (models.length === 0 || models.some((m) => m.id === model))
          ? model
          : models.length > 0
            ? pickRecommendedModel(entry, 'analysis') || undefined
            : undefined;
    }

    const instructionForPath = buildInstruction(entry.id === 'codex-cli' ? null : effectiveImagePath);

    let run;
    try {
      if (entry.id === 'antigravity-cli') {
        run = await runAgyAnalysis({
          bin: entry.binaryPath,
          imagePath: effectiveImagePath,
          jobDir,
          assetsDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
          earlyParse: fastMode ? parseResult : null,
        });
      } else if (entry.id === 'codex-cli') {
        run = await runCodexAnalysis({
          bin: entry.binaryPath,
          imagePath: effectiveImagePath,
          jobDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
          earlyParse: fastMode ? parseResult : null,
        });
      } else if (entry.id === 'claude-cli') {
        run = await runClaudeAnalysis({
          bin: entry.binaryPath,
          imagePath: effectiveImagePath,
          jobDir,
          assetsDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
        });
      } else if (entry.id === 'gemini-cli') {
        run = await runGeminiAnalysis({
          bin: entry.binaryPath,
          imagePath: effectiveImagePath,
          jobDir,
          assetsDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
        });
      } else {
        continue;
      }
    } catch (err) {
      if (signal?.aborted) throw new Error('任务已取消');
      lastError = err;
      continue;
    }

    lastRun = run;
    const parsed = tryParse(run);
    if (parsed) {
      return { result: parsed, engine: entry.shortName || entry.id, providerId: entry.id, model: useModel || '' };
    }
  }

  if (!lastRun && lastError) {
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }
  const errTail = lastError ? ` (${lastError instanceof Error ? lastError.message : String(lastError)})` : '';
  const preview = (lastRun?.stderr || lastRun?.texts?.find(Boolean) || '').trim().slice(-300);
  throw new Error(`分析结果解析失败 (exit=${lastRun?.code ?? '?'})${preview ? `: ${preview}` : ''}${errTail}`);
}

export async function analyzeImageFile({
  imagePath,
  provider,
  model,
  jobDir,
  assetsDir,
  signal,
  catalog = null,
}) {
  const { result, engine, model: usedModel } = await runVisionInstructionOnImage({
    imagePath,
    buildInstruction: buildAnalysisInstruction,
    parseResult: (text) => {
      const dims = parseAnalysisOutput(text);
      return dims && dims.length > 0 ? dims : null;
    },
    provider,
    model,
    jobDir,
    assetsDir,
    signal,
    catalog,
  });
  return { dimensions: result, engine, model: usedModel };
}

/**
 * Reverse-engineer a maximally detailed image-generation prompt from an image via connected CLIs.
 */
export async function reversePromptFromImage({
  imagePath,
  params = {},
  provider,
  model,
  jobDir,
  assetsDir,
  signal,
  catalog = null,
}) {
  const { result, engine, model: usedModel } = await runVisionInstructionOnImage({
    imagePath,
    buildInstruction: (p) => buildReversePromptInstruction(p, params),
    parseResult: parseReversePromptOutput,
    provider,
    model,
    jobDir,
    assetsDir,
    signal,
    catalog,
    fastMode: false,
    maxImageSide: 0,
  });
  return { prompt: result, engine, model: usedModel };
}

function findIncomingImageForSkill(canvas, skillNodeId, preferredSourceId = null) {
  const nodes = canvas.nodes || [];
  const edges = canvas.edges || [];
  if (preferredSourceId) {
    const found = nodes.find((n) => n.id === preferredSourceId);
    if (found && (found.type === 'generate' || found.type === 'image')) return found;
  }
  const incoming = edges.filter((e) => {
    if (e.target !== skillNodeId) return false;
    const src = nodes.find((n) => n.id === e.source);
    return (
      src &&
      (src.type === 'generate' || src.type === 'image') &&
      !String(e.sourceHandle || '').startsWith('prompt')
    );
  });
  const lastEdge = incoming.at(-1);
  return lastEdge ? nodes.find((n) => n.id === lastEdge.source) || null : null;
}

function findFreePromptPos(nodes, baseX, baseY) {
  const spawnX = Math.round(baseX / 20) * 20;
  let spawnY = Math.round(baseY / 20) * 20;
  const col = nodes.filter((n) => Math.abs((n.position?.x ?? 0) - spawnX) < 260);
  const overlaps = (top) =>
    col.some(
      (n) =>
        (n.position?.y ?? 0) < top + 260 &&
        (n.position?.y ?? 0) + (n.measured?.height ?? 240) > top - 40
    );
  if (overlaps(spawnY)) {
    spawnY =
      Math.round(
        (Math.max(...col.map((n) => (n.position?.y ?? 0) + (n.measured?.height ?? 240))) + 40) / 20
      ) * 20;
  }
  return { x: spawnX, y: spawnY };
}

/**
 * Vision instruction to detect every replaceable person/character in an image with
 * normalized [0..1] full-body and face bounding boxes.
 */
export function buildPersonDetectionInstruction(imagePath) {
  return [
    imagePath
      ? `Read image ${imagePath} immediately (1 tool call only).`
      : 'Inspect the attached image directly.',
    'FAST DETECTION ONLY: Do not think at length or explain. Locate every distinct visible person/character (human, anime, 3D, fantasy) up to 6, ordered top-to-bottom then left-to-right.',
    'Return ONLY compact valid JSON (no markdown fences), normalized [0..1] coords (`bbox` = visible body/torso, `faceBbox` = head/face or null, `label` = 3-8字简短中文称呼, `region` = 方位). Empty image => {"subjects":[]}.',
    '{"subjects":[{"label":"...","region":"...","bbox":{"x":0.1,"y":0.1,"w":0.3,"h":0.4},"faceBbox":{"x":0.18,"y":0.12,"w":0.12,"h":0.12}}]}',
  ].join('\n');
}

function clampBox(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let x = Number(raw.x);
  let y = Number(raw.y);
  let w = Number(raw.w);
  let h = Number(raw.h);
  // Tolerate 0..100 percentage or 0..1000 Gemini coordinate scales automatically
  if (Math.max(x, y, w, h) > 1.5) {
    const div = Math.max(x, y, w, h) > 105 ? 1000 : 100;
    x /= div;
    y /= div;
    w /= div;
    h /= div;
  }
  if (![x, y, w, h].every((n) => Number.isFinite(n))) return null;
  x = Math.max(0, Math.min(0.95, x));
  y = Math.max(0, Math.min(0.95, y));
  w = Math.max(0.04, Math.min(1 - x, w));
  h = Math.max(0.04, Math.min(1 - y, h));
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    w: Number(w.toFixed(4)),
    h: Number(h.toFixed(4)),
  };
}

function extractSubjectJsonCandidates(text) {
  const results = [];
  const src = String(text || '');
  for (let start = src.indexOf('{'); start >= 0; start = src.indexOf('{', start + 1)) {
    let depth = 0;
    let inStr = false;
    let escaped = false;
    for (let i = start; i < src.length; i += 1) {
      const ch = src[i];
      if (inStr) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inStr = false;
        continue;
      }
      if (ch === '"') inStr = true;
      else if (ch === '{') depth += 1;
      else if (ch === '}') {
        depth -= 1;
        if (depth === 0) {
          const chunk = src.slice(start, i + 1);
          if (chunk.includes('subjects')) {
            try {
              results.push(JSON.parse(chunk));
            } catch {
              // keep scanning
            }
          }
          break;
        }
      }
    }
  }
  return results;
}

export function parsePersonDetectionOutput(text) {
  const candidates = extractSubjectJsonCandidates(text);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const rawList = candidates[i]?.subjects;
    if (!Array.isArray(rawList)) continue;
    const subjects = [];
    for (const item of rawList) {
      if (subjects.length >= 6) break;
      const bbox = clampBox(item?.bbox) || clampBox(item?.faceBbox);
      if (!bbox) continue;
      const faceBbox = clampBox(item?.faceBbox);
      const index = subjects.length + 1;
      const label = String(item?.label || `人物 ${index}`).trim().slice(0, 18) || `人物 ${index}`;
      const region = String(item?.region || '画面中').trim().slice(0, 24) || '画面中';
      subjects.push({
        id: `person-${index}`,
        index,
        handleId: `slot-in-character-${index}`,
        label,
        region,
        bbox,
        ...(faceBbox ? { faceBbox } : { faceBbox: null }),
      });
    }
    return { subjects };
  }
  return null;
}

export async function detectPeopleInImage({
  imagePath,
  provider,
  model,
  jobDir,
  assetsDir,
  signal,
  catalog = null,
}) {
  const { result, engine, model: usedModel } = await runVisionInstructionOnImage({
    imagePath,
    buildInstruction: buildPersonDetectionInstruction,
    parseResult: parsePersonDetectionOutput,
    provider,
    model,
    jobDir,
    assetsDir,
    signal,
    catalog,
    fastMode: true,
    maxImageSide: 512,
    preferDirectImageCli: true,
  });
  return {
    subjects: result.subjects || [],
    engine,
    model: usedModel,
  };
}

export function resolveNodeImageAsset(node) {
  if (!node) return null;
  if (node.type === 'image') return node.data?.file || node.data?.assetId || null;
  if (node.type === 'generate') {
    const versions = Array.isArray(node.data?.versions) ? node.data.versions : [];
    const active = versions.find((v) => v.id === node.data?.activeVersionId) || versions.at(-1);
    return active?.file || active?.assetId || null;
  }
  return null;
}

export class AnalysisRunner {
  constructor({
    storage,
    broadcast,
    formatAssetUrl,
    hydrate,
    configStore = null,
    getCatalog = null,
    analyze = analyzeImageFile,
    reversePrompt = reversePromptFromImage,
  }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.hydrate = hydrate;
    this.configStore = configStore;
    this.getCatalog = getCatalog || (() => getProviderCatalog(this.configStore));
    this.analyze = analyze;
    this.reversePrompt = reversePrompt;
    this.running = new Map();
    this.disposed = false;
  }

  getActiveCount() {
    return this.running.size;
  }

  abortAll() {
    this.disposed = true;
    for (const controller of this.running.values()) {
      controller.abort();
    }
    this.running.clear();
  }

  patchAnalysis(nodeId, patch) {
    if (this.disposed) return null;
    const canvas = this.storage.loadCanvas();
    if (!canvas) return null;
    const idx = canvas.nodes.findIndex((n) => n.id === nodeId);
    if (idx < 0) return null;
    const node = canvas.nodes[idx];
    canvas.nodes[idx] = {
      ...node,
      data: { ...node.data, analysis: { ...(node.data?.analysis || {}), ...patch } },
    };
    const saved = this.storage.saveCanvas(canvas);
    this.broadcast('canvas:updated', {
      canvas: this.hydrate ? this.hydrate(saved, this.formatAssetUrl) : saved,
      source: 'analysis',
      analysisStatus: patch.status || null,
      analysisError: patch.error || null,
    });
    return saved;
  }

  start({ nodeId, provider: reqProvider = '', model: reqModel = '' }) {
    const canvas = this.storage.loadCanvas();
    if (!canvas) throw new Error('找不到当前画板');
    const node = canvas.nodes.find((n) => n.id === nodeId);
    if (!node || (node.type !== 'generate' && node.type !== 'image')) {
      throw new Error(`图片节点不存在: ${nodeId}`);
    }
    const assetId = resolveNodeImageAsset(node);
    if (!assetId) throw new Error('该节点还没有图片');
    const asset = this.storage.getAsset(assetId);
    if (!asset?.filePath) throw new Error('源图片资源已丢失');

    this.running.get(nodeId)?.abort();
    const controller = new AbortController();
    this.running.set(nodeId, controller);

    const cfg = this.configStore?.getConfig() || null;
    let provider = '';
    let model = '';
    if (reqProvider) {
      provider = reqProvider;
      model = reqModel || '';
    } else if (cfg?.analysisProvider) {
      provider = cfg.analysisProvider;
      model = cfg.analysisModel || '';
    } else if (cfg) {
      provider = '';
      model = '';
    } else {
      provider = node.data?.provider || '';
      model = node.data?.model || '';
    }
    this.patchAnalysis(nodeId, { status: 'analyzing', error: null, assetId });

    const jobDir = path.join(this.storage.jobsDir, `analysis-${crypto.randomUUID().slice(0, 8)}`);
    (async () => {
      try {
        const result = await this.analyze({
          imagePath: asset.filePath,
          provider,
          model,
          jobDir,
          assetsDir: this.storage.assetsDir,
          signal: controller.signal,
          catalog: this.getCatalog(),
        });
        if (this.disposed || controller.signal.aborted) return;
        if (this.running.get(nodeId) === controller) this.running.delete(nodeId);
        this.patchAnalysis(nodeId, {
          status: 'done',
          error: null,
          legacy: false,
          dimensions: result.dimensions,
          analyzedAt: new Date().toISOString(),
          engine: result.engine,
          model: result.model || '',
        });
      } catch (err) {
        if (this.disposed || controller.signal.aborted) return;
        if (this.running.get(nodeId) === controller) this.running.delete(nodeId);
        this.patchAnalysis(nodeId, {
          status: 'error',
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        if (this.running.get(nodeId) === controller) this.running.delete(nodeId);
      }
    })();

    return { nodeId, status: 'analyzing' };
  }

  /**
   * Run the `reverse-prompt` Skill node against a connected image node and write
   * the exhaustive prompt output into a linked `prompt` node (auto-spawning one if omitted).
   */
  startReversePrompt({
    skillNodeId,
    sourceNodeId = null,
    outputNodeId = null,
    params = null,
    provider: reqProvider = '',
    model: reqModel = '',
  }) {
    const canvas = this.storage.loadCanvas();
    if (!canvas) throw new Error('找不到当前画板');
    const skillNode = (canvas.nodes || []).find((n) => n.id === skillNodeId);
    const isReverseSkill =
      skillNode &&
      skillNode.type === 'skill' &&
      (skillNode.data?.mode === 'image-to-prompt' || skillNode.data?.skillId === 'reverse-prompt');
    if (!isReverseSkill) {
      throw new Error(`反推提示词 Skill 节点不存在: ${skillNodeId}`);
    }

    const sourceNode = findIncomingImageForSkill(canvas, skillNodeId, sourceNodeId);
    if (!sourceNode) throw new Error('请先将一张图片连入「反推提示词」左侧端口');
    const assetId = resolveNodeImageAsset(sourceNode);
    if (!assetId) throw new Error('源节点暂无图片，请先上传或生成图片后再运行反推');
    const asset = this.storage.getAsset(assetId);
    if (!asset?.filePath) throw new Error('源图片资源已丢失');

    let resolvedOutputId = outputNodeId || null;
    let outputNode = resolvedOutputId
      ? (canvas.nodes || []).find((n) => n.id === resolvedOutputId && n.type === 'prompt')
      : null;

    if (!outputNode) {
      resolvedOutputId = `prompt-${crypto.randomUUID().slice(0, 8)}`;
      const pos = findFreePromptPos(
        canvas.nodes,
        (skillNode.position?.x ?? 0) + 450,
        skillNode.position?.y ?? 0
      );
      outputNode = {
        id: resolvedOutputId,
        type: 'prompt',
        position: pos,
        selected: false,
        data: {
          title: `${sourceNode.data?.title || '图片'} · 反推提示词`,
          role: 'main',
          text: '',
          generating: true,
        },
      };
      canvas.nodes.push(outputNode);
      canvas.edges.push({
        id: `edge-${skillNodeId}-${resolvedOutputId}-${crypto.randomUUID().slice(0, 4)}`,
        source: skillNodeId,
        sourceHandle: 'skill-out',
        target: resolvedOutputId,
        targetHandle: 'prompt-in',
        type: 'typed',
      });
    } else {
      outputNode.data = { ...outputNode.data, generating: true };
    }

    const runKey = `skill:${skillNodeId}`;
    this.running.get(runKey)?.abort();
    const controller = new AbortController();
    this.running.set(runKey, controller);

    const cfg = this.configStore?.getConfig() || null;
    let provider = '';
    let model = '';
    if (reqProvider) {
      provider = reqProvider;
      model = reqModel || '';
    } else if (cfg?.analysisProvider) {
      provider = cfg.analysisProvider;
      model = cfg.analysisModel || '';
    }

    const mergedParams = {
      ...(skillNode.data?.params || {}),
      ...(params && typeof params === 'object' ? params : {}),
    };

    skillNode.data = {
      ...skillNode.data,
      reversePrompt: {
        ...(skillNode.data?.reversePrompt || {}),
        status: 'running',
        error: null,
        sourceNodeId: sourceNode.id,
        sourceAssetId: assetId,
        outputNodeId: resolvedOutputId,
      },
    };

    const savedStart = this.storage.saveCanvas(canvas);
    this.broadcast('canvas:updated', {
      canvas: this.hydrate ? this.hydrate(savedStart, this.formatAssetUrl) : savedStart,
      source: 'reverse-prompt',
      reversePromptStatus: 'running',
    });

    const jobDir = path.join(this.storage.jobsDir, `reverse-prompt-${crypto.randomUUID().slice(0, 8)}`);
    (async () => {
      try {
        const result = await this.reversePrompt({
          imagePath: asset.filePath,
          params: mergedParams,
          provider,
          model,
          jobDir,
          assetsDir: this.storage.assetsDir,
          signal: controller.signal,
          catalog: this.getCatalog(),
        });
        if (this.disposed || controller.signal.aborted) return;
        if (this.running.get(runKey) === controller) this.running.delete(runKey);

        const latest = this.storage.loadCanvas();
        if (!latest) return;
        const sNode = latest.nodes.find((n) => n.id === skillNodeId);
        const oNode = latest.nodes.find((n) => n.id === resolvedOutputId);
        if (oNode && oNode.type === 'prompt') {
          oNode.data = { ...oNode.data, text: result.prompt, generating: false };
        }
        if (sNode && sNode.type === 'skill') {
          sNode.data = {
            ...sNode.data,
            reversePrompt: {
              ...(sNode.data?.reversePrompt || {}),
              status: 'done',
              error: null,
              text: result.prompt,
              engine: result.engine || '',
              model: result.model || '',
              updatedAt: new Date().toISOString(),
            },
          };
        }
        const saved = this.storage.saveCanvas(latest);
        this.broadcast('canvas:updated', {
          canvas: this.hydrate ? this.hydrate(saved, this.formatAssetUrl) : saved,
          source: 'reverse-prompt',
          reversePromptStatus: 'done',
        });
      } catch (err) {
        if (this.disposed || controller.signal.aborted) return;
        if (this.running.get(runKey) === controller) this.running.delete(runKey);

        const latest = this.storage.loadCanvas();
        if (!latest) return;
        const sNode = latest.nodes.find((n) => n.id === skillNodeId);
        const oNode = latest.nodes.find((n) => n.id === resolvedOutputId);
        const errMsg = err instanceof Error ? err.message : String(err);
        if (oNode && oNode.type === 'prompt') {
          oNode.data = { ...oNode.data, generating: false };
        }
        if (sNode && sNode.type === 'skill') {
          sNode.data = {
            ...sNode.data,
            reversePrompt: {
              ...(sNode.data?.reversePrompt || {}),
              status: 'error',
              error: errMsg,
            },
          };
        }
        const saved = this.storage.saveCanvas(latest);
        this.broadcast('canvas:updated', {
          canvas: this.hydrate ? this.hydrate(saved, this.formatAssetUrl) : saved,
          source: 'reverse-prompt',
          reversePromptStatus: 'error',
          reversePromptError: errMsg,
        });
      } finally {
        if (this.running.get(runKey) === controller) this.running.delete(runKey);
      }
    })();

    return { skillNodeId, outputNodeId: resolvedOutputId, status: 'running' };
  }

  /** Cancel an in-flight `reverse-prompt` Skill run and clear generating indicators. */
  cancelReversePrompt({ skillNodeId }) {
    const runKey = `skill:${skillNodeId}`;
    const controller = this.running.get(runKey);
    if (controller) {
      this.running.delete(runKey);
      controller.abort();
    }
    const canvas = this.storage.loadCanvas();
    if (!canvas) return { skillNodeId, status: 'idle' };
    const sNode = (canvas.nodes || []).find((n) => n.id === skillNodeId);
    if (sNode && sNode.type === 'skill') {
      const outId = sNode.data?.reversePrompt?.outputNodeId;
      sNode.data = {
        ...sNode.data,
        reversePrompt: {
          ...(sNode.data?.reversePrompt || {}),
          status: 'idle',
          error: null,
        },
      };
      if (outId) {
        const oNode = (canvas.nodes || []).find((n) => n.id === outId);
        if (oNode && oNode.type === 'prompt' && oNode.data?.generating) {
          oNode.data = { ...oNode.data, generating: false };
        }
      }
      const saved = this.storage.saveCanvas(canvas);
      this.broadcast('canvas:updated', {
        canvas: this.hydrate ? this.hydrate(saved, this.formatAssetUrl) : saved,
        source: 'reverse-prompt',
        reversePromptStatus: 'idle',
      });
    }
    return { skillNodeId, status: 'idle' };
  }
}
