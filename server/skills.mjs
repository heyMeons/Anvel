import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPointerFilePath } from './config-store.mjs';
import { atomicWriteJson, readJsonSafe } from './fs-utils.mjs';
import { runLocalSuperResolution } from './local-upscaler.mjs';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';
import {
  demazeRgbaImage,
  fixBananaColorDriftRgba,
  lockColorAndCleanArtifactsRgba,
} from './pixel-repair.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');

export const MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR =
  'completely free of ChatGPT/GPT multi-turn maze noise, worm artifacts, diagonal crosshatch, glitter speckles and dirty grain, clean artifact-free surfaces';

export const MATERIAL_REGEN_STYLE_LOCK_CLAUSE =
  '风格、滤镜与光影绝对锁定（最高优先级）：100% 严格保留 @图1 原有的艺术风格与媒介画风、气氛滤镜、色彩分级与色温倾向、主光/轮廓光/环境氛围光、明暗反差、景深光晕与暗角；严禁将原图洗成平淡的普通写实、标准棚拍或中性白光。仅在不改变任何既有风格与光色参数的前提下，定向清除不和谐的杂质、涂抹脏感以及 ChatGPT/GPT 模型多轮生图特有的迷宫纹、蚯蚓纹、斜向交错网格与微碎亮斑噪点。';

export const MATERIAL_REGEN_PERSON_CLAUSE =
  '局部重新生成强制指令：不考虑参考图的主体（如人物皮肤、产品表面、物体材质）原有的劣质涂抹纹理与 GPT 迷宫纹噪点，严格按照提示词重新生成没有明显瑕疵的具有真实感且符合原画风的物理肌理，但生成的内容必须与原图滤镜、风格、色彩与光影质感完全一致，且保证光影、透视无缝融合。';

export const MATERIAL_REGEN_PRODUCT_CLAUSE =
  '产品精修，精准还原原图既定滤镜与色调下的产品真实颜色，展现产品真实材质质感，无杂质雾感。清除指纹、灰尘、划痕与瑕疵，让产品看起来崭新洁净；严格沿用原图的氛围滤镜、色彩分级与光影层次，仅清除不和谐的脏污阴影与 AI 噪点，高光自然通透，立体感强。';

const AUDITED_LOCAL_SCRIPT_IDS = new Set(['gpt-demaze-local', 'banana-color-fix', 'hd-upscale']);
const ALLOWED_CATEGORIES = new Set(['repair', 'enhance']);
const ALLOWED_MODES = new Set([
  'local-script',
  'prompt',
  'analyze-then-generate',
  'image-to-prompt',
]);

function compareSkillSemver(a, b) {
  const pa = String(a || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = String(b || '0.0.0')
    .replace(/^v/i, '')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0) ? 1 : -1;
  }
  return 0;
}

function isFileSafe(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function resolveGithubRepoFromPackage() {
  try {
    const raw = fs.readFileSync(path.join(PROJECT_ROOT, 'package.json'), 'utf8');
    const parsed = JSON.parse(raw);
    const repo = String(parsed?.meonUpdate?.githubRepo || '').trim();
    if (/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) return repo;
  } catch {
    // ignore
  }
  return 'heyMeons/Anvel';
}

export function getSkillCacheFilePath(overridePath = null) {
  if (overridePath && typeof overridePath === 'string') return path.resolve(overridePath);
  const envPath = process.env.MEON_SKILLS_CACHE_PATH?.trim();
  if (envPath) return path.resolve(envPath);
  return path.join(path.dirname(getPointerFilePath()), 'skills-registry-cache.json');
}

export function getDefaultSkillRegistryUrls(githubRepo = null) {
  const repo =
    typeof githubRepo === 'string' && /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(githubRepo.trim())
      ? githubRepo.trim()
      : resolveGithubRepoFromPackage();
  return [
    `https://raw.githubusercontent.com/${repo}/main/skills-registry/manifest.json`,
    `https://cdn.jsdelivr.net/gh/${repo}@main/skills-registry/manifest.json`,
  ];
}

function isAllowedRegistryUrl(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol === 'https:') return true;
    if (
      u.protocol === 'http:' &&
      (u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '::1')
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Curated, verified built-in Skills snapshot (offline-first baseline).
 * No local filesystem directory scanning and no untrusted external scripts.
 */
function buildBuiltinCatalog() {
  return [
    {
      id: 'gpt-demaze-local',
      version: '1.2.0',
      name: 'GPT 迷宫纹去噪',
      shortName: 'GPT 去噪',
      description:
        '零变色消除 ChatGPT 迷宫纹、玻璃碎纹与渐变色带，纯本地像素秒级处理，原封保留滤镜、五官与轮廓。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['0 变色', '极速离线'],
      paramsSchema: [
        {
          key: 'strength',
          label: '去噪强度',
          type: 'range',
          default: 60,
          min: 20,
          max: 100,
          step: 5,
        },
        {
          key: 'force',
          label: '强制处理',
          type: 'toggle',
          default: true,
        },
      ],
    },
    {
      id: 'material-regen-denoise',
      version: '1.3.0',
      name: '材质重生去噪',
      shortName: '材质重生',
      description:
        '先识图定制提示词再重构表面肌理，并用频率分离锁定原图滤镜与光影，深度清除脏感噪点与暗部颗粒。',
      category: 'repair',
      mode: 'analyze-then-generate',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['锁原图滤镜', '深度重绘'],
      paramsSchema: [
        {
          key: 'subjectMode',
          label: '主体策略',
          type: 'select',
          default: 'auto',
          options: [
            { value: 'auto', label: '自动' },
            { value: 'portrait', label: '人物' },
            { value: 'product', label: '产品' },
            { value: 'both', label: '人+物' },
          ],
        },
        {
          key: 'preferCrossModel',
          label: '优先跨模型',
          type: 'toggle',
          default: true,
        },
      ],
      analysisConfig: {
        bgAnchor: MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR,
        styleLockClause: MATERIAL_REGEN_STYLE_LOCK_CLAUSE,
        personClause: MATERIAL_REGEN_PERSON_CLAUSE,
        productClause: MATERIAL_REGEN_PRODUCT_CLAUSE,
        negativePrompt:
          'ChatGPT maze noise, GPT multi-turn worm artifacts, diagonal crosshatch grid, glitter bright pixel speckles, smudged waxy surface, dirty muddy artifacts, fingerprints, dust, scratches, oversharpening halos, compression artifacts, stripped atmospheric filter, flattened neutral studio lighting, desaturated color grading',
        colorLockStrength: 72,
      },
    },
    {
      id: 'expression-adjust',
      version: '1.0.0',
      name: '表情调节',
      shortName: '表情调节',
      description:
        '通过喜怒哀乐四轴精准调节人物表情；支持直连「识别人物」的指定插槽，单独改某一人且其余人物不动。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      supportsPersonSlot: true,
      tags: ['四轴权重', '可连人物槽'],
      paramsSchema: [
        {
          key: 'joy',
          label: '喜 · 欢喜',
          type: 'range',
          default: 40,
          min: 0,
          max: 100,
          step: 5,
        },
        {
          key: 'anger',
          label: '怒 · 愤怒',
          type: 'range',
          default: 0,
          min: 0,
          max: 100,
          step: 5,
        },
        {
          key: 'sorrow',
          label: '哀 · 哀伤',
          type: 'range',
          default: 0,
          min: 0,
          max: 100,
          step: 5,
        },
        {
          key: 'delight',
          label: '乐 · 开怀',
          type: 'range',
          default: 0,
          min: 0,
          max: 100,
          step: 5,
        },
      ],
      promptConfig: {
        negativePrompt:
          'altered identity, different person, changed face structure, changed hairstyle, changed clothing, changed background, distorted teeth, uncanny eyes, altered lighting, altered color grading',
        preferCrossModel: false,
        colorLockStrength: 0,
      },
    },
    {
      id: 'hd-upscale',
      version: '2.0.0',
      name: '高清修复',
      shortName: '高清修复',
      description:
        '本地 Real-ESRGAN 模型将图片真实放大至 2K 或 4K 无损输出，保留原图构图与色调，缓存后可离线运行。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['2K / 4K', '零额度'],
      paramsSchema: [
        {
          key: 'targetRes',
          label: '目标分辨率',
          type: 'select',
          default: '2K',
          options: [
            { value: '2K', label: '2K (2048px)' },
            { value: '4K', label: '4K (4096px)' },
          ],
        },
        {
          key: 'model',
          label: '超分模型',
          type: 'select',
          default: 'realesrgan-x4plus',
          options: [
            { value: 'realesrgan-x4plus', label: '通用写实' },
            { value: 'realesrgan-x4plus-anime', label: '插画动漫' },
            { value: 'realesr-animevideov3', label: '极速轻量' },
          ],
        },
      ],
    },
    {
      id: 'character-turnaround',
      version: '1.1.0',
      name: '角色三视图',
      shortName: '三视图',
      description:
        '根据参考角色横向并排生成正面、侧面、背面完整全身设定图，保持五官、发型、服饰与头身比例统一。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['正 / 侧 / 背', '全身设定'],
      paramsSchema: [
        {
          key: 'bgStyle',
          label: '设定背景',
          type: 'select',
          default: 'neutral',
          options: [
            { value: 'white', label: '纯白' },
            { value: 'neutral', label: '浅灰' },
            { value: 'dark', label: '深灰' },
          ],
        },
        {
          key: 'poseStyle',
          label: '站立姿态',
          type: 'select',
          default: 'standing',
          options: [
            { value: 'standing', label: '自然站立' },
            { value: 'a-pose', label: 'A-Pose' },
          ],
        },
      ],
      promptConfig: {
        template:
          '基于 @图1 中的角色生成标准角色设定三视图（Character Turnaround Sheet），在同一张横向宽画幅画面中清晰并排呈现「正面」「正侧面」「背面」三个完整全身视角（从头顶到鞋底完整入画），{{option:poseStyle}}，{{option:bgStyle}}；严格保持 @图1 角色的五官长相、发型发色、服装结构、材质纹理、配饰道具、配色与头身比例在三个视角下 100% 一致，无多余文字水印。',
        optionClauses: {
          bgStyle: {
            white: '干净纯白色无影棚背景',
            neutral: '简洁均匀浅中性灰纯色背景',
            dark: '干净均匀深灰色设定棚拍背景',
          },
          poseStyle: {
            standing: '自然端正全身站立姿势',
            'a-pose': '标准对称 A-Pose 全身站立姿势（双臂自然微张便于建模与服装观察）',
          },
        },
        negativePrompt:
          'cropped feet, cropped head, inconsistent outfit, different face across views, cluttered background, watermark, messy text labels, extra limbs',
        preferCrossModel: false,
        colorLockStrength: 0,
      },
    },
    {
      id: 'remove-background',
      version: '1.0.0',
      name: '移除背景',
      shortName: '移除背景',
      description:
        '精准抠出人物或商品主体，保留发丝边缘与原始质感，一键替换为纯白、浅灰或深灰纯色背景。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['精准抠图', '三色纯底'],
      paramsSchema: [
        {
          key: 'bgStyle',
          label: '目标底色',
          type: 'select',
          default: 'white',
          options: [
            { value: 'white', label: '纯白' },
            { value: 'light-gray', label: '浅灰' },
            { value: 'dark', label: '深灰' },
          ],
        },
        {
          key: 'keepShadow',
          label: '阴影处理',
          type: 'select',
          default: 'none',
          options: [
            { value: 'none', label: '完全去背' },
            { value: 'soft', label: '柔和接地影' },
          ],
        },
      ],
      promptConfig: {
        template:
          '精准识别并完整抠出 @图1 中的核心主体（人物、商品或视觉主体），严格 100% 保持主体的位置比例、五官长相、服饰配饰、发丝毛边、表面材质与原始色彩质感完全不变，彻底移除并清空原有复杂背景，{{option:bgStyle}}，{{option:keepShadow}}，边缘干净自然无白边、无杂色溢光与残缺。',
        optionClauses: {
          bgStyle: {
            white: '替换为均匀干净的纯白色背景（#FFFFFF）',
            'light-gray': '替换为柔和均匀的浅中性灰棚拍纯色背景',
            dark: '替换为干净均匀的深炭灰展陈纯色背景',
          },
          keepShadow: {
            none: '彻底移除原有地面投影与环境杂影，使主体干净悬浮隔离',
            soft: '仅在主体底部保留极柔和自然的接地接触阴影以增强立体感',
          },
        },
        negativePrompt:
          'residual background clutter, jagged cutout edge, white halo fringe, missing hair strands, altered subject identity, altered clothing, altered proportions, watermark',
        preferCrossModel: false,
        colorLockStrength: 0,
      },
    },
    {
      id: 'gpt-clean-redraw',
      version: '1.1.0',
      name: 'GPT 去噪洗图',
      shortName: '指令洗图',
      description:
        '按 3 档细节保留策略跨模型重绘洗图，清理 GPT 闪光噪点、微碎颗粒与过锐化边缘，避免同款噪点复发。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['3 档细节', '跨模型'],
      paramsSchema: [
        {
          key: 'detailLevel',
          label: '细节保留',
          type: 'select',
          default: '2',
          options: [
            { value: '1', label: '极简干净' },
            { value: '2', label: '均衡去噪' },
            { value: '3', label: '保留质感' },
          ],
        },
        {
          key: 'preferCrossModel',
          label: '优先跨模型',
          type: 'toggle',
          default: true,
        },
      ],
      promptConfig: {
        template:
          'STRICT STYLE & ATMOSPHERE LOCK: preserve 100% of @图1 original art style, atmospheric filter, color grading, tint, dramatic/colored lighting, contrast, bokeh, and vignette — NEVER normalize or flatten atmospheric lighting/filters into generic neutral studio photography. {{option:detailLevel}}',
        optionClauses: {
          detailLevel: {
            '1': 'Clean up and denoise @图1 at detail_level 1 (Clean Simplified): preserve exact composition, subject identity, pose, filter mood, lighting, and color grading, while strongly eliminating ChatGPT/GPT multi-turn diagonal maze/worm noise, tiny speckles, glitter-like bright dots, oversharpening halos, and dirty micro-shading. Render skin, fabric, gradients, and backgrounds cleanly within the original style.',
            '2': 'Clean up and denoise @图1 at detail_level 2 (Balanced Detail): preserve original composition, subject identity, art style, filter color grading, atmospheric lighting, and scene layout, while removing ONLY ChatGPT/GPT multi-turn maze/worm micro-texture noise, tiny bright speckles, dirty artifacts, and muddy smudging. Keep natural style texture readable with clean transitions.',
            '3': 'Clean up and denoise @图1 at detail_level 3 (Rich Detail): strictly preserve original composition, fine authentic material texture, art style, filter mood, subject identity, text, and lighting, while selectively removing ONLY artificial ChatGPT/GPT multi-turn labyrinth/maze artifacts, random bright pixel specks, and harsh oversharpened micro-grain.',
          },
        },
        negativePrompt:
          'ChatGPT maze noise, GPT worm artifacts, diagonal crosshatch, glitter speckles, oversharpened halos, dirty artifacts, flattened neutral lighting, stripped color filter',
        preferCrossModelParamKey: 'preferCrossModel',
        preferCrossModel: true,
        colorLockStrength: 72,
      },
    },
    {
      id: 'banana-color-fix',
      version: '1.1.0',
      name: 'Banana 偏粉校色',
      shortName: '偏粉校色',
      description:
        '修复 Nano Banana 多轮改图累积的偏粉与色温漂移；自动对齐原底图还原中性色调，不影响有意改色。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['去偏粉', '需底图'],
      paramsSchema: [
        {
          key: 'colorStrength',
          label: '校色力度',
          type: 'range',
          default: 100,
          min: 30,
          max: 100,
          step: 10,
        },
        {
          key: 'forceColor',
          label: '强力校色',
          type: 'toggle',
          default: false,
        },
      ],
    },
    {
      id: 'reverse-prompt',
      version: '1.0.0',
      name: '反推提示词',
      shortName: '反推提示词',
      description:
        '连入图片即可穷尽反推人数、主体、构图、镜头、完整配色与光影，自动新建文本节点输出全量提示词。',
      category: 'enhance',
      mode: 'image-to-prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['全量反推', '直出文本'],
      paramsSchema: [
        {
          key: 'language',
          label: '输出语言',
          type: 'select',
          default: 'zh',
          options: [
            { value: 'zh', label: '中文' },
            { value: 'en', label: 'English' },
          ],
        },
        {
          key: 'detailDepth',
          label: '详细程度',
          type: 'select',
          default: 'exhaustive',
          options: [
            { value: 'exhaustive', label: '穷尽全细节' },
            { value: 'structured', label: '分段精炼' },
          ],
        },
      ],
    },
  ];
}

function sanitizeParamSchemaItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const key = String(raw.key || '').trim();
  const label = String(raw.label || '').trim();
  const type = String(raw.type || '').trim();
  if (!key || !label || !['range', 'select', 'toggle'].includes(type)) return null;

  if (type === 'range') {
    const min = Number.isFinite(Number(raw.min)) ? Number(raw.min) : 0;
    const max = Number.isFinite(Number(raw.max)) ? Number(raw.max) : 100;
    const step = Number.isFinite(Number(raw.step)) && Number(raw.step) > 0 ? Number(raw.step) : 5;
    const def = Number.isFinite(Number(raw.default)) ? Number(raw.default) : min;
    return { key, label, type, default: Math.max(min, Math.min(max, def)), min, max, step };
  }
  if (type === 'toggle') {
    return { key, label, type, default: Boolean(raw.default) };
  }
  const options = Array.isArray(raw.options)
    ? raw.options
        .filter((o) => o && typeof o === 'object' && o.value !== undefined && o.label)
        .map((o) => ({ value: String(o.value), label: String(o.label).trim() }))
    : [];
  if (options.length === 0) return null;
  const def = options.some((o) => o.value === String(raw.default))
    ? String(raw.default)
    : options[0].value;
  return { key, label, type, default: def, options };
}

function sanitizePromptConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  if (typeof raw.template === 'string' && raw.template.trim()) {
    out.template = raw.template.trim();
  }
  if (raw.optionClauses && typeof raw.optionClauses === 'object') {
    const clauses = {};
    for (const [k, map] of Object.entries(raw.optionClauses)) {
      if (!map || typeof map !== 'object') continue;
      const cleanMap = {};
      for (const [optVal, text] of Object.entries(map)) {
        if (typeof text === 'string' && text.trim()) {
          cleanMap[String(optVal)] = text.trim();
        }
      }
      if (Object.keys(cleanMap).length > 0) clauses[String(k)] = cleanMap;
    }
    if (Object.keys(clauses).length > 0) out.optionClauses = clauses;
  }
  if (typeof raw.negativePrompt === 'string') {
    out.negativePrompt = raw.negativePrompt.trim();
  }
  if (typeof raw.preferCrossModel === 'boolean') {
    out.preferCrossModel = raw.preferCrossModel;
  }
  if (typeof raw.preferCrossModelParamKey === 'string' && raw.preferCrossModelParamKey.trim()) {
    out.preferCrossModelParamKey = raw.preferCrossModelParamKey.trim();
  }
  if (typeof raw.colorLockParamKey === 'string' && raw.colorLockParamKey.trim()) {
    out.colorLockParamKey = raw.colorLockParamKey.trim();
  }
  if (Number.isFinite(Number(raw.colorLockStrength))) {
    out.colorLockStrength = Math.max(0, Math.min(100, Number(raw.colorLockStrength)));
  }
  if (typeof raw.preserveHigherRes === 'boolean') {
    out.preserveHigherRes = raw.preserveHigherRes;
  }
  return Object.keys(out).length > 0 ? out : null;
}

function sanitizeAnalysisConfig(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const out = {};
  for (const field of [
    'bgAnchor',
    'styleLockClause',
    'personClause',
    'productClause',
    'negativePrompt',
  ]) {
    if (typeof raw[field] === 'string' && raw[field].trim()) {
      out[field] = raw[field].trim();
    }
  }
  if (Number.isFinite(Number(raw.colorLockStrength))) {
    out.colorLockStrength = Math.max(0, Math.min(100, Number(raw.colorLockStrength)));
  }
  return Object.keys(out).length > 0 ? out : null;
}

/**
 * Strictly validate a remote skill entry from `skills-registry/manifest.json`.
 * Never accepts arbitrary remote executable code or unknown local-script engines.
 */
function sanitizeRemoteSkill(raw, builtinMap) {
  if (!raw || typeof raw !== 'object') return null;
  const id = String(raw.id || '').trim();
  if (!/^[a-z0-9][a-z0-9-]{1,63}$/.test(id)) return null;

  const existing = builtinMap.get(id) || null;
  const mode = ALLOWED_MODES.has(String(raw.mode || ''))
    ? String(raw.mode)
    : existing?.mode || null;
  if (!mode) return null;

  // Security boundary: remote registry cannot introduce unaudited local-script engines
  if (mode === 'local-script' && !AUDITED_LOCAL_SCRIPT_IDS.has(id)) {
    return null;
  }

  const version = String(raw.version || existing?.version || '1.0.0').trim().slice(0, 32);

  // Prevent stale cached/remote manifests from downgrading a newer or local-script built-in engine
  if (existing) {
    if (existing.mode === 'local-script' && mode !== 'local-script') {
      return null;
    }
    if (compareSkillSemver(version, existing.version) < 0) {
      return null;
    }
  }

  const name = String(raw.name || existing?.name || '').trim().slice(0, 48);
  const shortName = String(raw.shortName || name || existing?.shortName || '').trim().slice(0, 24);
  const description = String(raw.description || existing?.description || '').trim().slice(0, 420);
  const category = ALLOWED_CATEGORIES.has(String(raw.category || ''))
    ? String(raw.category)
    : existing?.category || 'enhance';
  if (!name || !description) return null;

  const promptConfig = sanitizePromptConfig(raw.promptConfig) || existing?.promptConfig || null;
  const analysisConfig = sanitizeAnalysisConfig(raw.analysisConfig) || existing?.analysisConfig || null;

  // Brand-new remote prompt skills must provide a declarative template
  if (!existing && mode === 'prompt' && !promptConfig?.template && id !== 'expression-adjust') {
    return null;
  }

  const paramsSchema = Array.isArray(raw.paramsSchema)
    ? raw.paramsSchema.map(sanitizeParamSchemaItem).filter(Boolean)
    : existing?.paramsSchema || [];

  const tags = Array.isArray(raw.tags)
    ? raw.tags
        .map((t) => String(t || '').trim())
        .filter(Boolean)
        .slice(0, 5)
    : existing?.tags || ['云端同步'];

  return {
    id,
    version,
    name,
    shortName,
    description,
    category,
    mode,
    source: existing ? 'builtin' : 'remote',
    syncedFromCloud: true,
    installed: true,
    installHint: null,
    skillDir: null,
    supportsPersonSlot:
      typeof raw.supportsPersonSlot === 'boolean'
        ? raw.supportsPersonSlot
        : Boolean(existing?.supportsPersonSlot),
    tags,
    paramsSchema,
    ...(promptConfig ? { promptConfig } : {}),
    ...(analysisConfig ? { analysisConfig } : {}),
  };
}

function validateRemoteManifestPayload(payload) {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.skills)) {
    return null;
  }
  const builtins = buildBuiltinCatalog();
  const builtinMap = new Map(builtins.map((s) => [s.id, s]));
  const sanitized = [];
  const seen = new Set();
  for (const item of payload.skills) {
    const clean = sanitizeRemoteSkill(item, builtinMap);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    sanitized.push(clean);
  }
  if (sanitized.length === 0) return null;
  return {
    schemaVersion: Number(payload.schemaVersion) || 1,
    registryVersion: String(payload.registryVersion || '').trim() || 'cloud',
    updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : null,
    skills: sanitized,
  };
}

// In-memory cache of last loaded/synced remote skill manifest
let activeRemoteCache = null; // { cachePath, registryVersion, syncedAt, registryUrl, skills }

export function resetSkillRegistryCacheForTests() {
  activeRemoteCache = null;
}

function loadCachedRemoteManifest(cachePath) {
  if (activeRemoteCache && activeRemoteCache.cachePath === cachePath) {
    return activeRemoteCache;
  }
  const stored = readJsonSafe(cachePath, null);
  const validated = validateRemoteManifestPayload(stored);
  if (!validated) return null;
  activeRemoteCache = {
    cachePath,
    registryVersion: validated.registryVersion,
    updatedAt: validated.updatedAt,
    syncedAt: typeof stored?.syncedAt === 'string' ? stored.syncedAt : null,
    registryUrl: typeof stored?.registryUrl === 'string' ? stored.registryUrl : null,
    skills: validated.skills,
  };
  return activeRemoteCache;
}

function mergeCatalogWithRemote(remoteEntry) {
  const builtins = buildBuiltinCatalog();
  if (!remoteEntry || !Array.isArray(remoteEntry.skills) || remoteEntry.skills.length === 0) {
    return {
      skills: builtins,
      source: 'builtin',
      registryVersion: 'builtin',
      syncedAt: null,
      registryUrl: null,
    };
  }

  const remoteById = new Map(remoteEntry.skills.map((s) => [s.id, s]));
  const merged = [];
  const added = new Set();

  // Preserve remote order first (so online curation can reorder or spotlight new Skills),
  // while guaranteeing every audited built-in Skill always remains available offline.
  for (const rSkill of remoteEntry.skills) {
    merged.push(rSkill);
    added.add(rSkill.id);
  }
  for (const bSkill of builtins) {
    if (!added.has(bSkill.id)) {
      merged.push(bSkill);
      added.add(bSkill.id);
    }
  }

  return {
    skills: merged,
    source: remoteEntry.live ? 'remote' : 'cache',
    registryVersion: remoteEntry.registryVersion || 'cloud',
    syncedAt: remoteEntry.syncedAt || remoteEntry.updatedAt || null,
    registryUrl: remoteEntry.registryUrl || null,
  };
}

/**
 * Return the curated verified Skill catalog (merging built-in baseline + cached cloud manifest).
 * Zero local directory scanning and 100% instant offline availability.
 */
export function discoverSkillCatalog({ cachePath = null } = {}) {
  const resolvedCachePath = getSkillCacheFilePath(cachePath);
  const cached = loadCachedRemoteManifest(resolvedCachePath);
  return mergeCatalogWithRemote(cached);
}

/**
 * Fetch latest declarative `skills-registry/manifest.json` from GitHub (or custom URL),
 * validate strictly, cache to disk, and immediately activate without requiring an app restart/update.
 */
export async function refreshSkillCatalogFromRemote({
  registryUrl = null,
  githubRepo = null,
  cachePath = null,
  timeoutMs = 8000,
  fetchImpl = globalThis.fetch,
} = {}) {
  const resolvedCachePath = getSkillCacheFilePath(cachePath);
  const prevCatalog = discoverSkillCatalog({ cachePath: resolvedCachePath });
  const prevMap = new Map(prevCatalog.skills.map((s) => [s.id, s]));

  const candidateUrls = registryUrl
    ? [String(registryUrl).trim()]
    : getDefaultSkillRegistryUrls(githubRepo);

  const safeUrls = candidateUrls.filter(isAllowedRegistryUrl);
  if (safeUrls.length === 0) {
    return {
      ok: false,
      error: '无效的 Skill 清单地址（仅支持 HTTPS）',
      ...prevCatalog,
      addedIds: [],
      updatedIds: [],
    };
  }

  let lastError = null;
  for (const url of safeUrls) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const sep = url.includes('?') ? '&' : '?';
      const bustUrl = `${url}${sep}t=${Date.now()}`;
      const res = await fetchImpl(bustUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-cache',
        },
        signal: controller.signal,
      });
      clearTimeout(timer);
      if (!res.ok) {
        lastError = new Error(`HTTP ${res.status} ${res.statusText || ''}`.trim());
        continue;
      }
      const rawJson = await res.json();
      const validated = validateRemoteManifestPayload(rawJson);
      if (!validated) {
        lastError = new Error('云端 Skill 清单格式校验失败');
        continue;
      }

      const syncedAt = new Date().toISOString();
      const cachePayload = {
        schemaVersion: validated.schemaVersion,
        registryVersion: validated.registryVersion,
        updatedAt: validated.updatedAt,
        syncedAt,
        registryUrl: url,
        skills: validated.skills,
      };
      try {
        atomicWriteJson(resolvedCachePath, cachePayload);
      } catch {
        // Non-fatal: still activate in memory even if disk cache path is read-only
      }
      activeRemoteCache = {
        cachePath: resolvedCachePath,
        ...cachePayload,
        live: true,
      };

      const merged = mergeCatalogWithRemote(activeRemoteCache);
      const addedIds = [];
      const updatedIds = [];
      for (const s of merged.skills) {
        const old = prevMap.get(s.id);
        if (!old) {
          addedIds.push(s.id);
        } else if (
          old.version !== s.version ||
          old.description !== s.description ||
          JSON.stringify(old.promptConfig || null) !== JSON.stringify(s.promptConfig || null) ||
          JSON.stringify(old.analysisConfig || null) !== JSON.stringify(s.analysisConfig || null)
        ) {
          updatedIds.push(s.id);
        }
      }

      return {
        ok: true,
        error: null,
        addedIds,
        updatedIds,
        ...merged,
      };
    } catch (err) {
      clearTimeout(timer);
      lastError = err;
    }
  }

  return {
    ok: false,
    error: lastError instanceof Error ? lastError.message : '无法连接云端 Skill 清单',
    addedIds: [],
    updatedIds: [],
    ...prevCatalog,
  };
}

export function findSkillInCatalog(skillId, options = {}) {
  const { skills } = discoverSkillCatalog(options);
  return skills.find((s) => s.id === skillId) || null;
}

/**
 * Compile 4-axis (喜 / 怒 / 哀 / 乐) Expression Adjust weights into nuanced Chinese facial directives.
 */
export function formatExpressionAxesDirective(params = {}) {
  const clamp = (v) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const joy = clamp(params?.joy);
  const anger = clamp(params?.anger);
  const sorrow = clamp(params?.sorrow);
  const delight = clamp(params?.delight);

  const axes = [
    {
      key: 'joy',
      name: '喜（欢喜）',
      short: '喜',
      val: joy,
      low: '轻度含蓄愉悦，嘴角微扬、眼神柔和',
      mid: '温和舒展的喜悦微笑，眉眼弯起带笑意',
      high: '明显欣喜明朗的笑容，眼眸明亮充满欢愉',
    },
    {
      key: 'anger',
      name: '怒（愤怒）',
      short: '怒',
      val: anger,
      low: '轻微蹙眉，神情冷峻略带不悦',
      mid: '明显怒意，双眉下压紧锁、眼神凌厉克制',
      high: '强烈愤怒，眉峰紧蹙、目光锐利张力十足、唇线绷紧或怒斥感',
    },
    {
      key: 'sorrow',
      name: '哀（哀伤）',
      short: '哀',
      val: sorrow,
      low: '淡淡忧郁落寞，眼神略微低垂',
      mid: '明显哀伤愁绪，眉心微聚、眼尾下垂低落',
      high: '深切悲伤哀婉，眉眼低垂含蓄脆弱、情绪感染力强',
    },
    {
      key: 'delight',
      name: '乐（开怀）',
      short: '乐',
      val: delight,
      low: '轻松爽朗的笑意，唇角放松微张上扬',
      mid: '灿烂开怀的露齿笑，眼角呈现自然笑纹',
      high: '极其尽兴畅快的大笑，眉飞色舞极具感染力',
    },
  ].filter((a) => a.val > 0);

  if (axes.length === 0) {
    return {
      shortBadge: '平静自然',
      summary: '将面部表情调整为自然平静放松的中性神态，眉眼与嘴角柔和松弛',
      prompt:
        '严格保持 @图1 中人物的五官骨相、身份长相、发型发色、服装配饰、肢体姿态、场景背景、光线氛围与色彩滤镜 100% 不变，仅将人物面部表情微调为自然平静放松的中性神态，眉眼与唇线柔和松弛，不要改变任何其他区域。',
    };
  }

  axes.sort((a, b) => b.val - a.val);
  const shortBadge = axes.map((a) => `${a.short}${a.val}`).join(' · ');
  const detailParts = axes.map((a) => {
    const cue = a.val <= 30 ? a.low : a.val <= 65 ? a.mid : a.high;
    return `${a.name} ${a.val}%（${cue}）`;
  });
  const blendNote =
    axes.length > 1
      ? '；请按以上情绪权重自然融合出真实细腻的复合微表情，切勿僵硬拼凑'
      : '';
  const summary = `按四轴情绪权重【${detailParts.join(' + ')}】精细调整面部表情、眉眼与嘴角肌肉动态${blendNote}`;

  const prompt = `严格保持 @图1 的构图机位、场景背景、光影氛围、色彩滤镜以及人物的五官骨相、身份长相、发型发色、服装配饰与肢体姿态 100% 不变，仅精准修改人物的面部表情：${summary}。保证面部皮肤质感、受光与透视自然融入原画面，绝不改变人物身份或其余画面内容。`;

  return { shortBadge, summary, prompt };
}

/**
 * Stage-1 instruction for `material-regen-denoise`:
 * Universal Structural Parsing + Material Regeneration Strategy -> Modular Chinese Img2Img Prompt.
 */
export function buildMaterialRegenAnalysisInstruction(imagePath, params = {}, skillItem = null) {
  const bgAnchor =
    skillItem?.analysisConfig?.bgAnchor || MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR;
  const subjectMode = String(params?.subjectMode || 'auto');
  const modeHint =
    subjectMode === 'portrait'
      ? '用户已指定主体策略：人物精修（hasPerson 应为 true）。'
      : subjectMode === 'product'
        ? '用户已指定主体策略：产品精修（hasProduct 应为 true）。'
        : subjectMode === 'both'
          ? '用户已指定主体策略：人物+产品精修（hasPerson 与 hasProduct 均应为 true）。'
          : '请根据画面真实内容准确判断 hasPerson（是否含人物主体）与 hasProduct（是否含商业产品主体）。';

  return [
    imagePath
      ? `请打开并仔细观察图片文件：${imagePath}`
      : '请仔细观察附带的目标图片。',
    '严禁生图、改图、复制或写入任何文件，严禁调用任何图片生成工具；只执行画面识别与提示词编写。',
    '',
    '你现在是一位世界顶级的 AI 图像生成专家与材质逆向工程大师。我将发给你一张需要去噪修复的图片（它可能是人物肖像、商业产品、室内外场景、风格化插画或任何物体；它目前存在不和谐的杂质、涂抹感，尤其是 ChatGPT/GPT 模型多轮生图后累积产生的独特迷宫纹/蚯蚓纹/斜向网格/闪光微碎噪点）。你需要帮我生成一个专用于 Img2Img（全局图生图）的定向去噪重构提示词。',
    '',
    '【最高优先级红线 — 严禁把原图氛围洗普通】',
    '- 必须严格区分「原图用来装点气氛的创作参数」与「不和谐的 AI 噪点杂质」：',
    '- 绝对保留：原图已有的滤镜质感、艺术风格/媒介画风、色彩分级与色温偏色、戏剧化光影与氛围色光、明暗反差、景深光晕、暗角与构图。严禁擅自把风格化/有滤镜的图改写成“普通写实摄影、85mm 中画幅、中性白光、光线均匀柔和”！',
    '- 定向清除：只剥离并清除不和谐的脏乱杂质、塑料涂抹感以及 ChatGPT/GPT 多轮生图特有的 4-10px 迷宫纹、蚯蚓纹、斜向交错微网格与微碎亮斑噪点。',
    '',
    '请严格按照以下步骤执行：',
    '第一步：全场景结构与氛围参数解析 (Universal Structural & Atmosphere Parsing)',
    '观察图片，提取以下核心信息（无视劣质噪点伪影，但忠实提取原图的风格、滤镜、色彩与光影）：',
    '- 图像类别：明确这是人物肖像（portrait）、产品静物（product）、自然风景或建筑空间（scene）、人物+产品（mixed）还是其他物体（object）。',
    '- 主体结构：核心主体的骨架、姿态、形状、轮廓、特殊结构（如人物配饰、产品按键、建筑细节）。',
    '- 场景与空间：背景元素、前后景透视关系、所处环境。',
    '- 既有滤镜与氛围参数：原图真实使用的艺术风格与媒介、滤镜色调与色温倾向、主光/轮廓光/环境氛围光颜色与方向、明暗对比度。',
    '',
    '第二步：保风格材质重生与定向去噪策略 (Style-Locked Material Regeneration)',
    '在 100% 继承原图风格、滤镜、色彩与光照参数的前提下，为不同区域分配精准的无噪质感描述：',
    `- 对于背景/环境：完整保留原图背景的氛围渐变、色温滤镜、光斑与景深层次，仅强制清除 ChatGPT 多轮噪点与不和谐杂质，必须显式写入：${bgAnchor}。`,
    '- 对于核心主体：贴合原图既有画风（写实摄影还原物理肌理，插画/二次元/绘画保留对应干净笔触与渲染风格）分配清晰无涂抹的质感词汇：',
    '  · 若是人物：分配“自然弹性皮肤、细腻干净肌理、自然发丝纹理”（严禁塑料感与涂抹噪点）。',
    '  · 若是产品：分配“无瑕疵的金属拉丝/阳极氧化质感、细腻哑光材质、高光泽通透玻璃”。',
    '  · 若是场景：分配“清晰的植物叶片脉络、干净真实的材质表面”等。',
    '',
    '第三步：生成中文图生图提示词 (Img2Img Prompt)',
    '必须严格按照以下 5 个模块顺序编写，并在 positivePrompt 中用中文逗号拼接成连贯、细节丰富的一段话（不要带方括号模块标题）：',
    '1. subjectDescription（核心主体描述）：详尽描述主体内容、姿态、服装/外观与特殊结构。',
    '2. materialTexture（洁净材质重构）：针对该主体在原画风下的无涂抹、无 GPT 迷宫纹的干净精细肌理重构。',
    `3. environmentBackground（保氛围无噪背景）：忠实还原原图背景元素与滤镜氛围渐变，并显式强调完全清除 GPT 迷宫纹噪点与脏乱杂质（${bgAnchor}）。`,
    '4. lightingAtmosphere（原图光影与氛围忠实还原）：精确还原原图原有的色光、滤镜氛围、明暗反差与光线方向，禁止洗平为平淡均匀光。',
    '5. cameraAndTone（原图风格、滤镜与色彩调性）：精确还原原图真实画风媒介、滤镜风格、色彩分级、景深与视觉调性（仅写原图本来具备的风格，不套用无关的写实模板）。',
    '',
    modeHint,
    '',
    '请仅返回严格合法的单个 JSON 对象（不要使用 markdown 代码块，不要输出额外解释），格式如下：',
    '{"category":"portrait|product|scene|mixed|object","hasPerson":false,"hasProduct":false,"subjectDescription":"...","materialTexture":"...","environmentBackground":"...","lightingAtmosphere":"...","cameraAndTone":"...","positivePrompt":"按上述5模块顺序用逗号拼接的连贯中文重绘提示词"}',
  ].join('\n');
}

function extractBalancedJsonObjects(text) {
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
          if (
            chunk.includes('positivePrompt') ||
            chunk.includes('subjectDescription') ||
            chunk.includes('materialTexture')
          ) {
            try {
              results.push(JSON.parse(chunk));
            } catch {
              // continue scanning
            }
          }
          break;
        }
      }
    }
  }
  return results;
}

/**
 * Parse Stage-1 vision reverse-engineering output (JSON preferred, graceful fallback to structured Chinese text).
 */
export function parseMaterialRegenAnalysis(text) {
  const candidates = extractBalancedJsonObjects(text);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const obj = candidates[i];
    if (!obj || typeof obj !== 'object') continue;
    const parts = [
      String(obj.subjectDescription || '').trim(),
      String(obj.materialTexture || '').trim(),
      String(obj.environmentBackground || '').trim(),
      String(obj.lightingAtmosphere || '').trim(),
      String(obj.cameraAndTone || '').trim(),
    ].filter(Boolean);
    const positivePrompt = String(obj.positivePrompt || '').trim() || parts.join('，');
    if (positivePrompt.length < 12) continue;

    const rawCat = String(obj.category || '').trim().toLowerCase();
    const category = ['portrait', 'product', 'scene', 'mixed', 'object'].includes(rawCat)
      ? rawCat
      : 'object';
    const hasPerson =
      typeof obj.hasPerson === 'boolean'
        ? obj.hasPerson
        : category === 'portrait' || category === 'mixed';
    const hasProduct =
      typeof obj.hasProduct === 'boolean'
        ? obj.hasProduct
        : category === 'product' || category === 'mixed';

    return {
      category,
      hasPerson,
      hasProduct,
      subjectDescription: String(obj.subjectDescription || '').trim(),
      materialTexture: String(obj.materialTexture || '').trim(),
      environmentBackground: String(obj.environmentBackground || '').trim(),
      lightingAtmosphere: String(obj.lightingAtmosphere || '').trim(),
      cameraAndTone: String(obj.cameraAndTone || '').trim(),
      positivePrompt,
    };
  }

  const cleaned = String(text || '')
    .replace(/```[a-zA-Z]*\r?\n?/g, '')
    .replace(/```/g, '')
    .trim();
  if (cleaned.length >= 30 && /[\u4e00-\u9fff]/.test(cleaned) && !/^\{/.test(cleaned)) {
    const hasPerson = /人物|肖像|男性|女性|女孩|男孩|皮肤|毛孔|毛发|五官|模特/.test(cleaned);
    const hasProduct = /产品|商品|香水瓶|金属拉丝|哑光塑料|包装|瓶身|机身|静物/.test(cleaned);
    return {
      category:
        hasPerson && hasProduct
          ? 'mixed'
          : hasPerson
            ? 'portrait'
            : hasProduct
              ? 'product'
              : 'scene',
      hasPerson,
      hasProduct,
      subjectDescription: '',
      materialTexture: '',
      environmentBackground: '',
      lightingAtmosphere: '',
      cameraAndTone: '',
      positivePrompt: cleaned,
    };
  }
  return null;
}

/**
 * Compile Stage-1 parsed structure + material strategy into the final Stage-2 Img2Img prompt,
 * honoring online-refreshed `analysisConfig` clauses when present.
 */
export function compileMaterialRegenPrompt(
  parsed,
  params = {},
  extraUserPrompt = '',
  skillItem = null
) {
  const cfg = skillItem?.analysisConfig || {};
  const bgAnchor = cfg.bgAnchor || MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR;
  const styleLockClause = cfg.styleLockClause || MATERIAL_REGEN_STYLE_LOCK_CLAUSE;
  const personClause = cfg.personClause || MATERIAL_REGEN_PERSON_CLAUSE;
  const productClause = cfg.productClause || MATERIAL_REGEN_PRODUCT_CLAUSE;

  const subjectMode = String(params?.subjectMode || 'auto');
  const preferCrossModel = params?.preferCrossModel !== false;

  const includePerson =
    subjectMode === 'portrait' || subjectMode === 'both'
      ? true
      : subjectMode === 'product'
        ? false
        : Boolean(parsed?.hasPerson);
  const includeProduct =
    subjectMode === 'product' || subjectMode === 'both'
      ? true
      : subjectMode === 'portrait'
        ? false
        : Boolean(parsed?.hasProduct);

  const moduleList = [
    parsed?.subjectDescription,
    parsed?.materialTexture,
    parsed?.environmentBackground,
    parsed?.lightingAtmosphere,
    parsed?.cameraAndTone,
  ]
    .map((s) => String(s || '').trim())
    .filter(Boolean);

  let corePrompt = String(parsed?.positivePrompt || '').trim();
  if (!corePrompt || (moduleList.length >= 4 && corePrompt.length < moduleList.join('，').length * 0.6)) {
    corePrompt = moduleList.join('，');
  }

  corePrompt = corePrompt
    .replace(styleLockClause, '')
    .replace(personClause, '')
    .replace(productClause, '')
    .trim();

  if (!/maze\s+noise/i.test(corePrompt)) {
    corePrompt = `${corePrompt.replace(/[。，,\s]+$/, '')}，完整保留原图滤镜、风格、色彩与氛围光影，彻底清除 ChatGPT 多轮生图迷宫纹噪点与脏乱杂质（${bgAnchor}）。`;
  }

  const sections = [
    styleLockClause,
    `请以 @图1 为全局构图、主体结构、滤镜风格、色彩分级与氛围光影基准执行定向去噪重绘：${corePrompt}`,
  ];

  if (includePerson) {
    sections.push(personClause);
  }
  if (includeProduct) {
    sections.push(productClause);
  }

  const extra = String(extraUserPrompt || '').trim();
  if (extra) {
    sections.push(`补充要求：${extra}`);
  }

  const negativePrompt =
    cfg.negativePrompt ||
    'ChatGPT maze noise, GPT multi-turn worm artifacts, diagonal crosshatch grid, glitter bright pixel speckles, smudged waxy surface, dirty muddy artifacts, fingerprints, dust, scratches, oversharpening halos, compression artifacts, stripped atmospheric filter, flattened neutral studio lighting, desaturated color grading';

  return {
    prompt: sections.join('\n\n'),
    negativePrompt,
    preferCrossModel,
    includePerson,
    includeProduct,
    category: parsed?.category || 'object',
    colorLockStrength: Number.isFinite(Number(cfg.colorLockStrength))
      ? Number(cfg.colorLockStrength)
      : 72,
  };
}

function resolveDefaultParams(skillItem, params = {}) {
  const merged = {};
  for (const s of skillItem?.paramsSchema || []) {
    merged[s.key] = params?.[s.key] !== undefined ? params[s.key] : s.default;
  }
  return { ...merged, ...(params || {}) };
}

/**
 * Compile single-stage prompt-mode Skill instructions (supports built-in Skills, 4-axis
 * `expression-adjust`, AND any cloud-synced declarative `promptConfig` template!).
 */
export function buildPromptSkillDirectives(skillItem, params = {}, userPrompt = '') {
  if (!skillItem) {
    return {
      prompt: userPrompt,
      negativePrompt: '',
      preferCrossModel: false,
      colorLockStrength: 0,
      preserveHigherRes: false,
    };
  }

  const effectiveSkill =
    skillItem.promptConfig || skillItem.id === 'expression-adjust'
      ? skillItem
      : (skillItem.id ? findSkillInCatalog(skillItem.id) : null) || skillItem;

  const resolvedParams = resolveDefaultParams(effectiveSkill, params);
  const cfg = effectiveSkill.promptConfig || null;
  const extra = String(userPrompt || '').trim();

  if (effectiveSkill.id === 'expression-adjust') {
    const expr = formatExpressionAxesDirective(resolvedParams);
    const base = cfg?.template
      ? cfg.template.replace(/\{\{\s*expressionDirective\s*\}\}/g, expr.summary)
      : expr.prompt;
    const prompt = extra ? `${base}\n补充要求：${extra}` : base;
    return {
      prompt,
      negativePrompt:
        cfg?.negativePrompt ||
        'altered identity, different person, changed face structure, changed hairstyle, changed clothing, changed background, distorted teeth, uncanny eyes, altered lighting, altered color grading',
      preferCrossModel: Boolean(cfg?.preferCrossModel),
      colorLockStrength: Number(cfg?.colorLockStrength || 0),
      preserveHigherRes: Boolean(cfg?.preserveHigherRes),
      expressionSummary: expr.summary,
      expressionShortBadge: expr.shortBadge,
    };
  }

  if (cfg?.template) {
    let rendered = cfg.template.replace(/\{\{\s*option:([a-zA-Z0-9_-]+)\s*\}\}/g, (_m, key) => {
      const val = String(resolvedParams[key] ?? '');
      const map = cfg.optionClauses?.[key];
      if (!map) return val;
      return map[val] ?? Object.values(map)[0] ?? '';
    });
    rendered = rendered.replace(/\{\{\s*param:([a-zA-Z0-9_-]+)\s*\}\}/g, (_m, key) => {
      const val = resolvedParams[key];
      return val === undefined || val === null ? '' : String(val);
    });
    rendered = rendered.trim();
    const prompt = extra ? `${rendered}\n补充要求：${extra}` : rendered;

    const preferCrossModel = cfg.preferCrossModelParamKey
      ? resolvedParams[cfg.preferCrossModelParamKey] !== false
      : Boolean(cfg.preferCrossModel);
    const lockEnabled = cfg.colorLockParamKey
      ? resolvedParams[cfg.colorLockParamKey] !== false
      : Number(cfg.colorLockStrength || 0) > 0;
    const colorLockStrength = lockEnabled ? Number(cfg.colorLockStrength || 0) : 0;

    return {
      prompt,
      negativePrompt: cfg.negativePrompt || '',
      preferCrossModel,
      colorLockStrength,
      preserveHigherRes: Boolean(cfg.preserveHigherRes),
    };
  }

  return {
    prompt: extra,
    negativePrompt: '',
    preferCrossModel: false,
    colorLockStrength: 0,
    preserveHigherRes: false,
  };
}

function yieldTick() {
  return new Promise((resolve) => setImmediate(resolve));
}

function checkAbort(signal) {
  if (signal?.aborted) {
    throw new Error('Skill 任务已取消');
  }
}

/**
 * Execute a built-in zero-dependency pixel-repair Skill (`gpt-demaze-local` or `banana-color-fix`).
 * Runs 100% natively in pure Node.js with zero Python, zero CLI, and zero native addons.
 */
export async function runLocalPixelSkill(
  skillSpec,
  { inputPath, basePath = null, jobDir, signal, onProgress }
) {
  checkAbort(signal);
  if (!inputPath || !isFileSafe(inputPath)) {
    throw new Error('缺少待处理的原图文件，请先上传或生成一张图片');
  }

  fs.mkdirSync(jobDir, { recursive: true });
  const params = skillSpec.params || {};

  await yieldTick();
  checkAbort(signal);

  if (skillSpec.skillId === 'hd-upscale') {
    const targetRes = String(params.targetRes || '2K').toUpperCase() === '4K' ? '4K' : '2K';
    const model = String(params.model || 'realesrgan-x4plus').trim();
    const outPath = path.join(jobDir, 'skill-output.png');

    return runLocalSuperResolution({
      inputPath,
      outPath,
      targetRes,
      model,
      signal,
      onProgress,
    });
  }

  if (skillSpec.skillId === 'gpt-demaze-local') {
    const strength = Math.min(100, Math.max(0, Number(params.strength ?? 60)));
    const force = params.force !== false;

    onProgress?.('正在用内置零依赖引擎消除 GPT 迷宫纹噪点…');
    await yieldTick();
    checkAbort(signal);

    const img = decodeImageFile(inputPath);
    checkAbort(signal);

    const outPath = path.join(jobDir, 'skill-output.png');
    const res = demazeRgbaImage(img.data, img.width, img.height, { strength, force });
    checkAbort(signal);

    encodeImageFile(outPath, {
      data: res.data,
      width: res.width,
      height: res.height,
      format: 'png',
    });

    const metrics = res.metrics || {};
    const summaryParts = [];
    if (metrics.action) summaryParts.push(`动作: ${metrics.action}`);
    if (
      typeof metrics.maze_bump_before === 'number' &&
      typeof metrics.maze_bump_after === 'number'
    ) {
      summaryParts.push(`迷宫纹凸起 ${metrics.maze_bump_before}→${metrics.maze_bump_after}`);
    }
    if (typeof metrics.edge_preservation === 'number') {
      summaryParts.push(`边缘保持 ${(metrics.edge_preservation * 100).toFixed(1)}%`);
    }
    if (typeof metrics.seconds === 'number') {
      summaryParts.push(`耗时 ${metrics.seconds}s`);
    }

    return {
      filePath: outPath,
      modelLabel: `GPT 迷宫纹去噪 · 强度 ${strength}`,
      summary: summaryParts.join(' · ') || 'GPT 迷宫纹像素级去噪完成',
      metrics,
    };
  }

  if (skillSpec.skillId === 'banana-color-fix') {
    const refBase = basePath && isFileSafe(basePath) ? basePath : null;
    if (!refBase) {
      throw new Error(
        '「Banana 偏粉校色」需要原始底图做色彩锚点：请在已有原图+改图多版本的节点上运行，或从上游接入原图节点'
      );
    }
    const colorStrength = Math.min(100, Math.max(0, Number(params.colorStrength ?? 100)));
    const forceColor = Boolean(params.forceColor);

    onProgress?.('正在用内置 LAB 引擎对齐底图并校正偏粉偏色…');
    await yieldTick();
    checkAbort(signal);

    const baseImg = decodeImageFile(refBase);
    const editImg = decodeImageFile(inputPath);
    checkAbort(signal);

    const outExt = editImg.format === 'jpeg' ? '.jpg' : '.png';
    const outPath = path.join(jobDir, `skill-output${outExt}`);

    const res = fixBananaColorDriftRgba(baseImg, editImg, { colorStrength, forceColor });
    checkAbort(signal);

    encodeImageFile(outPath, {
      data: res.data,
      width: res.width,
      height: res.height,
      format: editImg.format,
    });

    const metrics = res.metrics || {};
    const summaryParts = [];
    if (metrics.action) summaryParts.push(`动作: ${metrics.action}`);
    if (
      typeof metrics.deltaE00_before === 'number' &&
      typeof metrics.deltaE00_after === 'number'
    ) {
      summaryParts.push(
        `色差 ΔE00 ${metrics.deltaE00_before.toFixed(2)}→${metrics.deltaE00_after.toFixed(2)}`
      );
    }
    if (typeof metrics.da_shift === 'number') {
      summaryParts.push(`a* 偏移 ${metrics.da_shift > 0 ? '+' : ''}${metrics.da_shift}`);
    }
    if (typeof metrics.seconds === 'number') {
      summaryParts.push(`耗时 ${metrics.seconds}s`);
    }

    return {
      filePath: outPath,
      modelLabel: `Banana 偏粉校色 · 力度 ${colorStrength}`,
      summary: summaryParts.join(' · ') || 'Banana 偏色像素级校正完成',
      metrics,
    };
  }

  throw new Error(`不支持的内置像素 Skill: ${skillSpec.skillId}`);
}

/**
 * Post-process a generative denoise / upscale result:
 * restores exact original resolution (or preserves higher res on upscale), mathematically locks
 * original filter/color/lighting/black-floor, cleans shadow grain & banding, and writes lossless PNG.
 */
export async function runColorLockPostProcess({
  origPath,
  genPath,
  outPath,
  strength = 72,
  preserveHigherRes = false,
  signal,
}) {
  checkAbort(signal);
  if (!origPath || !isFileSafe(origPath) || !genPath || !isFileSafe(genPath)) {
    return null;
  }
  await yieldTick();
  checkAbort(signal);

  const origImg = decodeImageFile(origPath);
  const genImg = decodeImageFile(genPath);
  checkAbort(signal);

  const res = lockColorAndCleanArtifactsRgba(origImg, genImg, {
    strength,
    toneLock: 1.0,
    chromaLock: 1.0,
    preserveHigherRes,
  });
  checkAbort(signal);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  encodeImageFile(outPath, {
    data: res.data,
    width: res.width,
    height: res.height,
    format: 'png',
  });
  return { filePath: outPath, metrics: res.metrics };
}

/**
 * Build an exhaustive vision reverse-engineering prompt instruction for the `reverse-prompt` Skill.
 * Supports `params.language` ('zh' | 'en') and `params.detailDepth` ('exhaustive' | 'structured').
 */
export function buildReversePromptInstruction(imagePath, params = {}) {
  const language = params?.language === 'en' ? 'en' : 'zh';
  const detailDepth = params?.detailDepth === 'structured' ? 'structured' : 'exhaustive';
  const isEn = language === 'en';
  const isExhaustive = detailDepth === 'exhaustive';

  const lengthRule = isEn
    ? isExhaustive
      ? 'Write fluent, vivid English image-generation prompt prose (roughly 220–450 words, multiple natural paragraphs) capturing every single visible detail.'
      : 'Write concise, structured English image-generation prompt prose (roughly 140–240 words) covering all 7 items cleanly without filler.'
    : isExhaustive
      ? '用自然流畅的中文多段提示词（约 350–700 字），尽可能穷尽地描写每一处可见的画面细节，绝不遗漏。'
      : '用自然流畅、凝练清晰的中文提示词（约 200–350 字），完整覆盖全部 7 项维度，语言精炼不啰嗦。';

  return [
    imagePath
      ? `Open and look carefully at the image file at: ${imagePath}`
      : 'Look carefully at the attached image.',
    'Do NOT generate, edit, copy or write any files. Do NOT call any image generation tool. Only reverse-engineer a maximally detailed image-generation prompt from this image.',
    '',
    '请尽可能穷尽地反推这张图片的完整 AI 生图提示词，必须涵盖以下全部 7 个检查项：',
    '1. 主体与精确数量：明确写出画面中人物、动物、主要物体的精确数量（如「画面中共 2 人」「无人物，主体为 1 辆……」）。多人或多物时逐一说明相对位置、前后遮挡与互动关系；逐人详述性别、年龄感、发型发色、五官神态与眼神方向、完整姿态与四肢/手部动作、服饰款式/材质/配色/花纹/配饰/鞋履；逐物详述造型、材质、可见文字/贴纸/徽章/Logo 与磨损痕迹。',
    '2. 场景与空间层次：完整描述前景、中景、背景的全部要素，包括地点环境、建筑结构、自然景物、地面与墙面材质、天气时段、散落小物件、倒影与背景文字看板等细节。',
    '3. 构图与画面布局：画幅方向与比例感、构图法则（三分法/居中对称/对角线/框架式/引导线等）、主体位置与面积占比、留白区域、视觉重心与纵深层次。',
    '4. 镜头与摄影参数：景别（大远景/全景/中全景/中景/近景/特写/微距）、机位高度与拍摄角度（平视/仰拍/俯拍/斜侧面约多少度）、焦段感与透视（广角张力/标准视角/中长焦压缩感）、景深与前后景虚化程度、清晰对焦点位置。',
    '5. 色彩与完整配色方案：整体色调基调、色温（冷/暖/中性）、整体明度与饱和度；详尽列出主色、辅色、点缀色的具体色名（如朱砂橙红、藏青蓝、暖米白、炭黑、琥珀黄等，可补充冷暖/明暗倾向）、各色大致视觉占比、配色关系（互补撞色/邻近色/冷暖对比/单色系/莫兰迪等）、受光面与阴影/投影的色彩偏向。',
    '6. 光影与氛围：主光源方向、高度与类型（晴朗日光/逆光/侧逆光/棚拍柔光箱/霓虹人工光等）、光质软硬、辅光/环境反光/轮廓光、明暗对比度、投影方向与边缘虚实、不同材质表面高光形态、空气感/雾气/体积光等氛围效果。',
    '7. 画面风格、媒介与材质质感：艺术风格与媒介（写实摄影/胶片摄影/日系赛璐璐动画/厚涂插画/3D CG 渲染/水彩等）、年代感、线条粗细与笔触特征、各表面物理材质质感（皮肤/织物/金属烤漆/玻璃/橡胶/胶片颗粒等）与整体完成度。',
    '',
    '输出要求：',
    `- 输出语言：${isEn ? 'English（所有描述内容均须使用地道英文）' : '中文（全部描述使用自然准确的中文，原图文字/标识可保留原文）'}。`,
    `- 篇幅与详细度：${lengthRule}`,
    '- 不要写任何寒暄开场白或总结语，不要使用 Markdown 标题、项目符号列表或 ** 加粗。',
    '- 最终只输出一个 JSON 对象，不要 markdown 代码围栏，不要额外说明文字，格式严格为：',
    isEn
      ? '{"prompt":"Complete multi-paragraph reverse-engineered image-generation prompt in English"}'
      : '{"prompt":"这里放完整的多段中文反推提示词"}',
  ].join('\n');
}

function extractPromptFieldCandidates(text) {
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
          if (chunk.includes('"prompt"')) {
            try {
              results.push(JSON.parse(chunk));
            } catch {
              // continue scanning
            }
          }
          break;
        }
      }
    }
  }
  return results;
}

const REVERSE_PROMPT_ERROR_RE =
  /^(?:AGY_ERROR:|Error:|TypeError:|ReferenceError:|SyntaxError:|at\s+\S+|exit=\d+|RESOURCE_EXHAUSTED|Individual quota reached)/im;

function cleanReversePromptFallback(raw) {
  let text = String(raw || '').trim();
  if (!text) return '';
  text = text
    .replace(/^```(?:json|text|markdown)?\s*\n?/i, '')
    .replace(/\n?```\s*$/i, '')
    .trim();
  if (!text) return '';
  if (REVERSE_PROMPT_ERROR_RE.test(text)) return '';
  if (text.startsWith('{') && (text.includes('"event"') || text.includes('"type"'))) return '';
  text = text
    .replace(/^(?:好的|当然|以下是|这是|Here is|Sure[,:])[^\n]{0,50}[:：]\s*\n+/i, '')
    .replace(/\*\*/g, '')
    .trim();
  return text.length >= 15 ? text : '';
}

/**
 * Parse reverse-prompt model output.
 * Prefers the last balanced JSON object `{ "prompt": "..." }`, falling back to
 * cleaned plain text while filtering CLI error logs and event streams.
 */
export function parseReversePromptOutput(text) {
  const candidates = extractPromptFieldCandidates(text);
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const prompt = typeof candidates[i]?.prompt === 'string' ? candidates[i].prompt.trim() : '';
    if (prompt) return prompt;
  }
  const fallback = cleanReversePromptFallback(text);
  return fallback || null;
}
