import fs from 'node:fs';
import path from 'node:path';
import { decodeImageFile, encodeImageFile } from './pixel-codec.mjs';
import {
  demazeRgbaImage,
  fixBananaColorDriftRgba,
  lockColorAndCleanArtifactsRgba,
} from './pixel-repair.mjs';

export const MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR =
  'completely free of ChatGPT/GPT multi-turn maze noise, worm artifacts, diagonal crosshatch, glitter speckles and dirty grain, clean artifact-free surfaces';

export const MATERIAL_REGEN_STYLE_LOCK_CLAUSE =
  '风格、滤镜与光影绝对锁定（最高优先级）：100% 严格保留 @图1 原有的艺术风格与媒介画风、气氛滤镜、色彩分级与色温倾向、主光/轮廓光/环境氛围光、明暗反差、景深光晕与暗角；严禁将原图洗成平淡的普通写实、标准棚拍或中性白光。仅在不改变任何既有风格与光色参数的前提下，定向清除不和谐的杂质、涂抹脏感以及 ChatGPT/GPT 模型多轮生图特有的迷宫纹、蚯蚓纹、斜向交错网格与微碎亮斑噪点。';

export const MATERIAL_REGEN_PERSON_CLAUSE =
  '局部重新生成强制指令：不考虑参考图的主体（如人物皮肤、产品表面、物体材质）原有的劣质涂抹纹理与 GPT 迷宫纹噪点，严格按照提示词重新生成没有明显瑕疵的具有真实感且符合原画风的物理肌理，但生成的内容必须与原图滤镜、风格、色彩与光影质感完全一致，且保证光影、透视无缝融合。';

export const MATERIAL_REGEN_PRODUCT_CLAUSE =
  '产品精修，精准还原原图既定滤镜与色调下的产品真实颜色，展现产品真实材质质感，无杂质雾感。清除指纹、灰尘、划痕与瑕疵，让产品看起来崭新洁净；严格沿用原图的氛围滤镜、色彩分级与光影层次，仅清除不和谐的脏污阴影与 AI 噪点，高光自然通透，立体感强。';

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
        '内置零依赖像素引擎：0 变色消除 ChatGPT 迷宫纹/玻璃碎纹/棋盘网格、暗部颗粒、暗部彩噪与 8-bit 渐变色带，无损 PNG 输出，完整保留原图滤镜、黑位、五官与轮廓。',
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
      id: 'material-regen-denoise',
      name: '材质重生去噪',
      shortName: '材质重生',
      description:
        '三阶段识图重构+像素锁色去噪：① 识图定制专属修复提示词 → ② 图生图重构肌理 → ③ 频率分离数学锁定原图滤镜/色光/黑位并清除暗部颗粒、碎纹与渐变色带，原分辨率无损 PNG 输出。',
      category: 'repair',
      mode: 'analyze-then-generate',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['锁滤镜光影', '专清 GPT 噪点', '支持前后对比'],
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
    },
    {
      id: 'hd-upscale',
      name: '高清修复',
      shortName: '高清修复',
      description:
        '高保真高清修复与画质锐化增强：严格保持原图构图、人物五官、服饰细节与滤镜色彩完全一致，彻底去除模糊、噪点与压缩伪影，显著提升边缘锐度与材质微纹理。',
      category: 'repair',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['高保真超清', '原色锁定', '支持前后对比'],
      paramsSchema: [
        {
          key: 'clarity',
          label: '锐化档位',
          type: 'select',
          default: 'high',
          options: [
            { value: 'natural', label: '自然' },
            { value: 'high', label: '超清' },
            { value: 'ultra', label: '极锐' },
          ],
        },
        {
          key: 'lockColor',
          label: '锁定原色',
          type: 'toggle',
          default: true,
        },
      ],
    },
    {
      id: 'character-turnaround',
      name: '角色三视图',
      shortName: '三视图',
      description:
        '基于参考图中的角色生成标准角色设定三视图：同一张画面横向并排呈现正面、正侧面、背面三个完整全身站立视角，严格保持五官、发型、服饰配饰、配色与身材比例高度统一。',
      category: 'enhance',
      mode: 'prompt',
      source: 'builtin',
      installed: true,
      installHint: null,
      skillDir: null,
      tags: ['正/侧/背全身', '角色设定图', '支持前后对比'],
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
 * Stage-1 instruction for `material-regen-denoise`:
 * Universal Structural Parsing + Material Regeneration Strategy -> Modular Chinese Img2Img Prompt.
 */
export function buildMaterialRegenAnalysisInstruction(imagePath, params = {}) {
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
    `- 对于背景/环境：完整保留原图背景的氛围渐变、色温滤镜、光斑与景深层次，仅强制清除 ChatGPT 多轮噪点与不和谐杂质，必须显式写入：${MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR}。`,
    '- 对于核心主体：贴合原图既有画风（写实摄影还原物理肌理，插画/二次元/绘画保留对应干净笔触与渲染风格）分配清晰无涂抹的质感词汇：',
    '  · 若是人物：分配“自然弹性皮肤、细腻干净肌理、自然发丝纹理”（严禁塑料感与涂抹噪点）。',
    '  · 若是产品：分配“无瑕疵的金属拉丝/阳极氧化质感、细腻哑光材质、高光泽通透玻璃”。',
    '  · 若是场景：分配“清晰的植物叶片脉络、干净真实的材质表面”等。',
    '',
    '第三步：生成中文图生图提示词 (Img2Img Prompt)',
    '必须严格按照以下 5 个模块顺序编写，并在 positivePrompt 中用中文逗号拼接成连贯、细节丰富的一段话（不要带方括号模块标题）：',
    '1. subjectDescription（核心主体描述）：详尽描述主体内容、姿态、服装/外观与特殊结构。',
    '2. materialTexture（洁净材质重构）：针对该主体在原画风下的无涂抹、无 GPT 迷宫纹的干净精细肌理重构。',
    `3. environmentBackground（保氛围无噪背景）：忠实还原原图背景元素与滤镜氛围渐变，并显式强调完全清除 GPT 迷宫纹噪点与脏乱杂质（${MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR}）。`,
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

  // Fallback: accept a clean plain-text Chinese redraw prompt if the CLI omitted JSON wrapper
  const cleaned = String(text || '')
    .replace(/```[a-zA-Z]*\r?\n?/g, '')
    .replace(/```/g, '')
    .trim();
  if (cleaned.length >= 30 && /[\u4e00-\u9fff]/.test(cleaned) && !/^\{/.test(cleaned)) {
    const hasPerson = /人物|肖像|男性|女性|女孩|男孩|皮肤|毛孔|毛发|五官|模特/.test(cleaned);
    const hasProduct = /产品|商品|香水瓶|金属拉丝|哑光塑料|包装|瓶身|机身|静物/.test(cleaned);
    return {
      category: hasPerson && hasProduct ? 'mixed' : hasPerson ? 'portrait' : hasProduct ? 'product' : 'scene',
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
 * strictly enforcing the noise-free background anchor and verbatim person/product clauses.
 */
export function compileMaterialRegenPrompt(parsed, params = {}, extraUserPrompt = '') {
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

  // Strip accidental duplicate boilerplate if model already pasted rules inside positivePrompt
  corePrompt = corePrompt
    .replace(MATERIAL_REGEN_STYLE_LOCK_CLAUSE, '')
    .replace(MATERIAL_REGEN_PERSON_CLAUSE, '')
    .replace(MATERIAL_REGEN_PRODUCT_CLAUSE, '')
    .trim();

  // Guarantee the explicit GPT-noise removal anchor while preserving original atmosphere/filter
  if (!/maze\s+noise/i.test(corePrompt)) {
    corePrompt = `${corePrompt.replace(/[。，,\s]+$/, '')}，完整保留原图滤镜、风格、色彩与氛围光影，彻底清除 ChatGPT 多轮生图迷宫纹噪点与脏乱杂质（${MATERIAL_REGEN_BG_NOISE_FREE_ANCHOR}）。`;
  }

  const sections = [
    MATERIAL_REGEN_STYLE_LOCK_CLAUSE,
    `请以 @图1 为全局构图、主体结构、滤镜风格、色彩分级与氛围光影基准执行定向去噪重绘：${corePrompt}`,
  ];

  if (includePerson) {
    sections.push(MATERIAL_REGEN_PERSON_CLAUSE);
  }
  if (includeProduct) {
    sections.push(MATERIAL_REGEN_PRODUCT_CLAUSE);
  }

  const extra = String(extraUserPrompt || '').trim();
  if (extra) {
    sections.push(`补充要求：${extra}`);
  }

  const negativePrompt =
    'ChatGPT maze noise, GPT multi-turn worm artifacts, diagonal crosshatch grid, glitter bright pixel speckles, smudged waxy surface, dirty muddy artifacts, fingerprints, dust, scratches, oversharpening halos, compression artifacts, stripped atmospheric filter, flattened neutral studio lighting, desaturated color grading';

  return {
    prompt: sections.join('\n\n'),
    negativePrompt,
    preferCrossModel,
    includePerson,
    includeProduct,
    category: parsed?.category || 'object',
  };
}

/**
 * Compile built-in single-stage prompt-mode Skill instructions into positive & negative prompt augmentation.
 */
export function buildPromptSkillDirectives(skillItem, params = {}, userPrompt = '') {
  if (!skillItem) {
    return { prompt: userPrompt, negativePrompt: '', preferCrossModel: false };
  }

  if (skillItem.id === 'gpt-clean-redraw') {
    const level = String(params?.detailLevel || '2');
    const preferCrossModel = params?.preferCrossModel !== false;
    const styleLock =
      'STRICT STYLE & ATMOSPHERE LOCK: preserve 100% of @图1 original art style, atmospheric filter, color grading, tint, dramatic/colored lighting, contrast, bokeh, and vignette — NEVER normalize or flatten atmospheric lighting/filters into generic neutral studio photography.';
    let clause = '';
    if (level === '1') {
      clause = `${styleLock} Clean up and denoise @图1 at detail_level 1 (Clean Simplified): preserve exact composition, subject identity, pose, filter mood, lighting, and color grading, while strongly eliminating ChatGPT/GPT multi-turn diagonal maze/worm noise, tiny speckles, glitter-like bright dots, oversharpening halos, and dirty micro-shading. Render skin, fabric, gradients, and backgrounds cleanly within the original style.`;
    } else if (level === '3') {
      clause = `${styleLock} Clean up and denoise @图1 at detail_level 3 (Rich Detail): strictly preserve original composition, fine authentic material texture, art style, filter mood, subject identity, text, and lighting, while selectively removing ONLY artificial ChatGPT/GPT multi-turn labyrinth/maze artifacts, random bright pixel specks, and harsh oversharpened micro-grain.`;
    } else {
      clause = `${styleLock} Clean up and denoise @图1 at detail_level 2 (Balanced Detail): preserve original composition, subject identity, art style, filter color grading, atmospheric lighting, and scene layout, while removing ONLY ChatGPT/GPT multi-turn maze/worm micro-texture noise, tiny bright speckles, dirty artifacts, and muddy smudging. Keep natural style texture readable with clean transitions.`;
    }
    const extra = String(userPrompt || '').trim();
    const prompt = extra ? `${clause}\nAdditional user guidance: ${extra}` : clause;
    const negativePrompt =
      'ChatGPT maze noise, GPT worm artifacts, diagonal crosshatch, glitter speckles, oversharpened halos, dirty artifacts, flattened neutral lighting, stripped color filter';
    return { prompt, negativePrompt, preferCrossModel };
  }

  if (skillItem.id === 'hd-upscale') {
    const clarity = String(params?.clarity || 'high');
    const clarityPhrase =
      clarity === 'natural'
        ? '适度提升清晰度与微纹理，保留柔和自然的光学过渡，避免过度锐化。'
        : clarity === 'ultra'
          ? '极致还原高频细节、发丝纹理、织物针脚、金属棱角与通透锐度，达到商业印刷级超清画质。'
          : '显著提升边缘锐度、材质微纹理与画面通透清晰度，彻底消除模糊、噪点与压缩伪影。';
    const base = `对 @图1 进行高保真高清修复与画质锐化增强，严格保持原图构图、人物五官、服饰细节、艺术画风、滤镜色调与光影关系完全一致，绝不改变原图色彩与氛围。${clarityPhrase}`;
    const extra = String(userPrompt || '').trim();
    const prompt = extra ? `${base}\n补充要求：${extra}` : base;
    const negativePrompt =
      'blurry, out of focus, low resolution, jpeg compression artifacts, muddy texture, halo oversharpening, altered face, altered color grading, washed out filter';
    return { prompt, negativePrompt, preferCrossModel: false };
  }

  if (skillItem.id === 'character-turnaround') {
    const bgStyle = String(params?.bgStyle || 'neutral');
    const poseStyle = String(params?.poseStyle || 'standing');
    const bgLabel =
      bgStyle === 'white'
        ? '干净纯白色无影棚背景'
        : bgStyle === 'dark'
          ? '干净均匀深灰色设定棚拍背景'
          : '简洁均匀浅中性灰纯色背景';
    const poseLabel =
      poseStyle === 'a-pose'
        ? '标准对称 A-Pose 全身站立姿势（双臂自然微张便于建模与服装观察）'
        : '自然端正全身站立姿势';
    const base = `基于 @图1 中的角色生成标准角色设定三视图（Character Turnaround Sheet），在同一张横向宽画幅画面中清晰并排呈现「正面」「正侧面」「背面」三个完整全身视角（从头顶到鞋底完整入画），${poseLabel}，${bgLabel}；严格保持 @图1 角色的五官长相、发型发色、服装结构、材质纹理、配饰道具、配色与头身比例在三个视角下 100% 一致，无多余文字水印。`;
    const extra = String(userPrompt || '').trim();
    const prompt = extra ? `${base}\n补充要求：${extra}` : base;
    const negativePrompt =
      'cropped feet, cropped head, inconsistent outfit, different face across views, cluttered background, watermark, messy text labels, extra limbs';
    return { prompt, negativePrompt, preferCrossModel: false };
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

    // Always write lossless PNG so repaired shadows never suffer JPEG 8x8 block & banding re-injection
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
 * Post-process a generative denoise result (`material-regen-denoise` or `gpt-clean-redraw`):
 * restores exact original resolution, mathematically locks original filter/color/lighting/black-floor,
 * strips shadow grain, 8x8 blocks, shatter artifacts & gradient banding, and writes lossless PNG.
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
