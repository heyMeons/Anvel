/**
 * Image analysis: extract transferable, subject-agnostic reference attributes from an image
 * (pose, art style, linework, composition, lighting, color) via any connected local CLI.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { runClaudePrint } from './providers/claude-cli.mjs';
import { runGeminiPrint } from './providers/gemini-cli.mjs';
import { getProviderCatalog, pickRecommendedModel } from './providers/index.mjs';
import { spawnCliProcess } from './providers/utils.mjs';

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

async function runAgyAnalysis({ bin, imagePath, jobDir, assetsDir, model, signal, instruction }) {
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
  const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
    cwd: jobDir,
    timeoutMs: 180_000,
    signal,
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
    },
  });
  return { code, stderr, texts: [finals.join('\n'), deltas.join(''), stdout] };
}

async function runCodexAnalysis({ bin, imagePath, jobDir, model, signal, instruction }) {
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
    '--json',
    '-C',
    jobDir,
    '-o',
    lastMsgPath,
  ];
  if (model) args.push('-m', model);
  args.push('-i', imagePath, '--', instruction || buildAnalysisInstruction(null));

  const fragments = [];
  const { code, stdout, stderr } = await spawnCliProcess(bin, args, {
    cwd: jobDir,
    timeoutMs: 180_000,
    signal,
    onLine: (line) => {
      try {
        const evt = JSON.parse(line);
        if (evt.type === 'item.completed' && evt.item?.text) fragments.push(String(evt.item.text));
      } catch {
        fragments.push(line);
      }
    },
  });
  const lastMessage = fs.existsSync(lastMsgPath) ? fs.readFileSync(lastMsgPath, 'utf8') : '';
  return { code, stderr, texts: [lastMessage, fragments.join('\n'), stdout] };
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
}) {
  if (!imagePath || !fs.existsSync(imagePath)) throw new Error('找不到待分析的图片文件');
  fs.mkdirSync(jobDir, { recursive: true });

  const list = Array.isArray(catalog) ? catalog : getProviderCatalog();
  const connected = list.filter((p) => p.connected && p.installed && p.capabilities?.analysis);
  if (connected.length === 0) {
    throw new Error('尚未接入可用于画面识别的本地 CLI，请前往设置一键接入');
  }

  // Put requested provider first, then remaining connected CLIs as automatic fallbacks
  const ordered = [
    ...connected.filter((p) => p.id === provider),
    ...connected.filter((p) => p.id !== provider),
  ];

  const tryParse = (run) => {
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
    const useModel =
      entry.id === provider && model && (models.length === 0 || models.some((m) => m.id === model))
        ? model
        : models.length > 0
          ? pickRecommendedModel(entry, 'analysis') || undefined
          : undefined;

    const instructionForPath = buildInstruction(entry.id === 'codex-cli' ? null : imagePath);

    let run;
    try {
      if (entry.id === 'antigravity-cli') {
        run = await runAgyAnalysis({
          bin: entry.binaryPath,
          imagePath,
          jobDir,
          assetsDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
        });
      } else if (entry.id === 'codex-cli') {
        run = await runCodexAnalysis({
          bin: entry.binaryPath,
          imagePath,
          jobDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
        });
      } else if (entry.id === 'claude-cli') {
        run = await runClaudeAnalysis({
          bin: entry.binaryPath,
          imagePath,
          jobDir,
          assetsDir,
          model: useModel,
          signal,
          instruction: instructionForPath,
        });
      } else if (entry.id === 'gemini-cli') {
        run = await runGeminiAnalysis({
          bin: entry.binaryPath,
          imagePath,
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
 * Vision instruction to detect every replaceable person/character in an image with
 * normalized [0..1] full-body and face bounding boxes.
 */
export function buildPersonDetectionInstruction(imagePath) {
  return [
    imagePath
      ? `Open and look carefully at the image file at: ${imagePath}`
      : 'Look carefully at the attached image.',
    'Do NOT generate, edit, copy or write any files. Do NOT call any image generation tool. Only locate people/characters in the image.',
    '',
    '请识别这张图片中所有清晰可见、可被替换的人物/角色主体（包括真人、二次元/插画角色、3D 角色、半身/特写/前景与后景人物）。',
    '对每一个识别到的人物，输出：',
    '- label：3-10 个中文字的简短称呼，方便区分（例如「上方光环男子」「前景黑衣牧师」「左侧穿白裙女孩」）。',
    '- region：人物在画面中的空间方位描述（例如「画面上方居中」「画面下方前景」「画面左侧」）。',
    '- bbox：该人物在画面中可见身体/轮廓的归一化矩形框 {"x":0~1,"y":0~1,"w":0~1,"h":0~1}，其中 x/y 为左上角占整图宽高的比例，w/h 为宽高比例。',
    '- faceBbox：该人物头部与人脸区域的紧致归一化矩形框 {"x":0~1,"y":0~1,"w":0~1,"h":0~1}（若看不清人脸可为 null）。',
    '',
    '要求：',
    '1. 准确数清人物数量（如果图里有 2 个人就必须标出 2 个，绝不漏标也绝不把同一个人拆成两个）。',
    '2. 按从上到下、从左到右的自然视觉顺序排列；最多返回 6 个主要人物。',
    '3. 若画面中完全没有任何人物或人形角色，返回 {"subjects":[]}。',
    '',
    'Respond with ONLY one valid JSON object, no markdown fences, no extra explanation:',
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
  }) {
    this.storage = storage;
    this.broadcast = broadcast;
    this.formatAssetUrl = formatAssetUrl;
    this.hydrate = hydrate;
    this.configStore = configStore;
    this.getCatalog = getCatalog || (() => getProviderCatalog(this.configStore));
    this.analyze = analyze;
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
}
