import fs from 'node:fs';
import path from 'node:path';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';
import { demazeRgbaImage, fixBananaColorDriftRgba } from './pixel-repair.mjs';

function isFileSafe(filePath) {
  if (!filePath || typeof filePath !== 'string') return false;
  try {
    return fs.existsSync(filePath) && fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

/**
 * Curated, verified built-in Skills ONLY.
 * No local filesystem scanning and no external/unverified skill imports.
 */
function buildBuiltinCatalog() {
  return [
    {
      id: 'gpt-demaze-local',
      name: 'GPT 迷宫纹去噪',
      shortName: 'GPT 去噪',
      description:
        '内置零依赖像素引擎：去除 ChatGPT / GPT Image 特有的 4–10px 迷宫纹、蚯蚓纹噪点、2×2 网格与亮斑颗粒；仅作用于亮度通道，0 色彩偏移，完整保留五官、文字与轮廓。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['零依赖内置', 'GPT 噪点', '支持前后对比'],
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
      id: 'gpt-clean-redraw',
      name: 'GPT 去噪洗图',
      shortName: '指令洗图',
      description:
        '内置指令级洗图 Skill：按 3 档细节保留策略清理 GPT 闪光噪点、微碎颗粒与过锐化边缘，默认优先跨模型清洗避免同款噪点复发。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['内置指令', '跨模型洗图', '支持前后对比'],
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
    },
    {
      id: 'banana-color-fix',
      name: 'Banana 偏粉校色',
      shortName: '偏粉校色',
      description:
        '内置零依赖 CIE LAB 校色引擎：修复 Nano Banana / Gemini 多轮改图累积的偏粉、偏洋红与色温漂移；自动对齐底图未改区域并还原中性色调，保留有意改色。',
      category: 'repair',
      mode: 'local-script',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['零依赖内置', '需底图对照', '支持前后对比'],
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
  ];
}

/**
 * Return ONLY the curated, verified built-in Skill catalog.
 */
export function discoverSkillCatalog() {
  return {
    skills: buildBuiltinCatalog(),
  };
}

export function findSkillInCatalog(skillId) {
  const { skills } = discoverSkillCatalog();
  return skills.find((s) => s.id === skillId) || null;
}

/**
 * Compile built-in prompt-mode Skill instructions into positive & negative prompt augmentation.
 */
export function buildPromptSkillDirectives(skillItem, params = {}, userPrompt = '') {
  if (!skillItem) {
    return { prompt: userPrompt, negativePrompt: '', preferCrossModel: false };
  }

  if (skillItem.id === 'gpt-clean-redraw') {
    const level = String(params?.detailLevel || '2');
    const preferCrossModel = params?.preferCrossModel !== false;
    let clause = '';
    if (level === '1') {
      clause =
        'Clean up and denoise @图1 at detail_level 1 (Clean Simplified): preserve exact composition, subject identity, pose, lighting, and color palette, while strongly eliminating GPT diagonal maze noise, tiny speckles, glitter-like bright dots, oversharpening halos, and busy micro-shading. Render skin, fabric, gradients, and flat backgrounds with clean, smooth, natural surfaces.';
    } else if (level === '3') {
      clause =
        'Clean up and denoise @图1 at detail_level 3 (Rich Detail): strictly preserve original composition, fine authentic material texture, subject identity, text, and lighting, while selectively removing only artificial GPT labyrinth/maze artifacts, random bright pixel specks, and harsh oversharpened micro-grain.';
    } else {
      clause =
        'Clean up and denoise @图1 at detail_level 2 (Balanced Detail): preserve original composition, subject identity, atmosphere, material feel, and scene layout, while removing GPT maze/worm micro-texture noise, tiny bright speckles, over-busy micro-contrast, and muddy shadows. Keep natural texture readable with smooth tonal transitions and clean edges.';
    }
    const extra = String(userPrompt || '').trim();
    const prompt = extra ? `${clause}\nAdditional user guidance: ${extra}` : clause;
    const negativePrompt =
      'maze noise, worm artifacts, diagonal crosshatch, glitter speckles, oversharpened halos, artificial film grain, muddy shadows, blotchy flat backgrounds';
    return { prompt, negativePrompt, preferCrossModel };
  }

  return { prompt: userPrompt, negativePrompt: '', preferCrossModel: false };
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

  // Flush SSE running state before decoding & processing
  await yieldTick();
  checkAbort(signal);

  if (skillSpec.skillId === 'gpt-demaze-local') {
    const strength = Math.min(100, Math.max(0, Number(params.strength ?? 60)));
    const force = params.force !== false;

    onProgress?.('正在用内置零依赖引擎消除 GPT 迷宫纹噪点…');
    await yieldTick();
    checkAbort(signal);

    const img = decodeImageFile(inputPath);
    checkAbort(signal);

    const outExt = img.format === 'jpeg' ? '.jpg' : '.png';
    const outPath = path.join(jobDir, `skill-output${outExt}`);

    const res = demazeRgbaImage(img.data, img.width, img.height, { strength, force });
    checkAbort(signal);

    encodeImageFile(outPath, {
      data: res.data,
      width: res.width,
      height: res.height,
      format: img.format,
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
