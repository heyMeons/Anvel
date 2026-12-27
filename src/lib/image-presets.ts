import type {
  DetectedPersonSubject,
  GenerateInputSlot,
  ImagePresetKind,
  NormalizedBBox,
} from '../types';

export interface ImagePresetSpec {
  kind: ImagePresetKind;
  label: string;
  nodeTitle: string;
  prompt: string;
  slot?: GenerateInputSlot;
}

export const IMAGE_SLOT_HANDLE_ID = 'slot-in-replace';

export const IMAGE_PRESETS: readonly ImagePresetSpec[] = [
  {
    kind: 'replace-character',
    label: '识别人物',
    nodeTitle: '识别人物',
    prompt:
      '保持 @图1 的场景、构图、光影氛围、服装造型与整体画风不变，将 @图1 中的核心人物替换为 @图2 中的人物主体，严格保留 @图2 人物的五官长相、面部特征与身份辨识度，使人物透视与光影自然融入原画面。',
    slot: {
      kind: 'replace-character',
      handleId: IMAGE_SLOT_HANDLE_ID,
      label: '新人物图',
      hint: '连入或上传替换人物图',
    },
  },
  {
    kind: 'replace-outfit',
    label: '替换衣服',
    nodeTitle: '替换衣服',
    prompt:
      '严格保持 @图1 中人物的身份、五官、发型、动作姿态、构图与背景环境完全不变，仅将 @图1 人物身上的服装替换为 @图2 中的服装款式、版型、材质与配色，衣褶与受光自然贴合人物身体结构。',
    slot: {
      kind: 'replace-outfit',
      handleId: IMAGE_SLOT_HANDLE_ID,
      label: '新衣服图',
      hint: '连入或上传替换服装图',
    },
  },
  {
    kind: 'replace-hairstyle',
    label: '替换发型',
    nodeTitle: '替换发型',
    prompt:
      '严格保持 @图1 中人物的五官长相、身份、服饰、动作姿态、构图与背景完全不变，仅将人物的发型替换为 @图2 中的发型轮廓、发长、发色与发丝质感，自然贴合头型与画面光线。',
    slot: {
      kind: 'replace-hairstyle',
      handleId: IMAGE_SLOT_HANDLE_ID,
      label: '新发型图',
      hint: '连入或上传替换发型图',
    },
  },
  {
    kind: 'replace-pose',
    label: '替换动作',
    nodeTitle: '替换动作',
    prompt:
      '严格保持 @图1 中人物的身份、五官、发型、服装与背景风格不变，仅将 @图1 人物的肢体姿态与动作替换为 @图2 中的人物动作、身体朝向与重心动态，不要带入 @图2 的人物外貌与服饰。',
    slot: {
      kind: 'replace-pose',
      handleId: IMAGE_SLOT_HANDLE_ID,
      label: '新动作图',
      hint: '连入或上传参考动作图',
    },
  },
  {
    kind: 'replicate-filter',
    label: '复刻滤镜',
    nodeTitle: '复刻滤镜',
    prompt:
      '严格保持 @图1 的主体内容、人物外貌、物体结构与构图布局完全不变，完整复刻 @图2 的画面风格、色彩滤镜、影调对比、光影氛围与质感颗粒，将 @图2 的视觉滤镜与质感自然迁移到 @图1 上。',
    slot: {
      kind: 'replicate-filter',
      handleId: IMAGE_SLOT_HANDLE_ID,
      label: '滤镜风格图',
      hint: '连入或上传目标滤镜风格图',
    },
  },
] as const;

export function getImagePreset(kind: ImagePresetKind): ImagePresetSpec | undefined {
  return IMAGE_PRESETS.find((p) => p.kind === kind);
}

function formatBboxPct(bbox?: NormalizedBBox | [number, number, number, number] | null): string {
  if (!bbox) return '';
  let x1 = 0;
  let y1 = 0;
  let x2 = 0;
  let y2 = 0;
  if (Array.isArray(bbox)) {
    if (bbox.length !== 4) return '';
    x1 = Math.round(bbox[0] * 100);
    y1 = Math.round(bbox[1] * 100);
    x2 = Math.round(bbox[2] * 100);
    y2 = Math.round(bbox[3] * 100);
  } else if (typeof bbox === 'object') {
    x1 = Math.round(bbox.x * 100);
    y1 = Math.round(bbox.y * 100);
    x2 = Math.round((bbox.x + bbox.w) * 100);
    y2 = Math.round((bbox.y + bbox.h) * 100);
  } else {
    return '';
  }
  return `（画面坐标 x:${x1}%~${x2}%, y:${y1}%~${y2}%）`;
}

/**
 * Compile compact human-readable Chinese description for the 4-axis Expression Adjust Skill
 * (`joy` 喜 / `anger` 怒 / `sorrow` 哀 / `delight` 乐) for live auto-prompt & slot badge display.
 */
export function formatExpressionParamsSummary(
  params: Record<string, string | number | boolean> = {}
): { shortBadge: string; directive: string } {
  const clamp = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
  const joy = clamp(params.joy);
  const anger = clamp(params.anger);
  const sorrow = clamp(params.sorrow);
  const delight = clamp(params.delight);

  const axes = [
    {
      key: 'joy',
      name: '喜',
      val: joy,
      low: '轻度含蓄愉悦、嘴角微扬',
      mid: '温和舒展的喜悦微笑、眉眼带笑',
      high: '明显欣喜明朗的笑容、眼眸明亮有神',
    },
    {
      key: 'anger',
      name: '怒',
      val: anger,
      low: '轻微蹙眉、神情略显冷峻不悦',
      mid: '明显怒意、双眉下压紧锁、眼神凌厉',
      high: '强烈愤怒、眉峰紧蹙、目光锐利具攻击性张力',
    },
    {
      key: 'sorrow',
      name: '哀',
      val: sorrow,
      low: '淡淡忧郁落寞、眼神略微低垂',
      mid: '明显哀伤愁绪、眉心微聚、神情低落',
      high: '深切悲伤哀婉、眉眼低垂含蓄脆弱',
    },
    {
      key: 'delight',
      name: '乐',
      val: delight,
      low: '轻松爽朗的笑意、唇角放松上扬',
      mid: '灿烂开怀的露齿笑、眼角带自然笑纹',
      high: '极其尽兴畅快的大笑、眉飞色舞极具感染力',
    },
  ].filter((a) => a.val > 0);

  if (axes.length === 0) {
    return {
      shortBadge: '平静自然',
      directive: '将面部表情调节为自然平静放松的中性神态，眉眼与嘴角柔和松弛',
    };
  }

  axes.sort((a, b) => b.val - a.val);
  const shortBadge = axes.map((a) => `${a.name}${a.val}`).join(' · ');
  const detailParts = axes.map((a) => {
    const cue = a.val <= 30 ? a.low : a.val <= 65 ? a.mid : a.high;
    return `${a.name} ${a.val}%（${cue}）`;
  });

  const blendHint =
    axes.length > 1
      ? '，请按上述四轴权重自然融合出层次细腻的复合表情，不要生硬割裂'
      : '';
  return {
    shortBadge,
    directive: `按情绪权重【${detailParts.join(' + ')}】精细调整面部表情与眼神眉态${blendHint}`,
  };
}

export interface SlotSkillPromptBinding {
  skillId: string;
  skillName: string;
  summary: string;
}

/**
 * Compile a spatially targeted multi-person replacement / per-person Skill prompt based on which
 * detected person slots are currently connected (referencing exact live `@图N` indices and
 * explicitly locking every unconnected person to prevent identity bleed across crowds).
 */
export function buildMultiCharacterReplacePrompt(
  subjects: DetectedPersonSubject[],
  linkedIndexByHandle: Map<string, number>,
  linkedSkillByHandle?: Map<string, SlotSkillPromptBinding>
): string {
  if (!Array.isArray(subjects) || subjects.length === 0) {
    return IMAGE_PRESETS[0].prompt;
  }

  const linked = subjects
    .map((subject) => ({
      subject,
      refIndex: linkedIndexByHandle.get(subject.handleId) ?? null,
      skill: linkedSkillByHandle?.get(subject.handleId) ?? null,
    }))
    .filter((entry) => entry.refIndex !== null || entry.skill !== null);

  if (linked.length === 0) {
    if (subjects.length === 1) {
      const s = subjects[0];
      return `保持 @图1 的场景、构图、光影氛围、滤镜色调、服装造型与整体画风不变，将 @图1 中位于「${s.region}」的「${s.label}」替换为 @图2 中的人物主体，严格保留 @图2 人物的五官长相、面部特征与身份辨识度，使人物透视与光影自然融入原画面。`;
    }
    return `保持 @图1 的场景、构图、光影氛围、滤镜色调与整体画风不变；已识别出画面中 ${subjects.length} 位人物，连入下方对应人物插槽后将自动锁定替换目标，未连入的其余人物将保持 100% 原样不动。`;
  }

  const linkedHandles = new Set(linked.map((item) => item.subject.handleId));
  const unlinked = subjects.filter((s) => !linkedHandles.has(s.handleId));

  const lockUnlinkedSentence =
    unlinked.length > 0
      ? `【绝对禁止修改其余 ${unlinked.length} 位人物】：${unlinked
          .map((u) => `人物 ${u.index}（${u.region} · ${u.label}${formatBboxPct(u.bbox)}）`)
          .join('、')} 必须 100% 原封不动保留他们各自原本的五官长相、发型、表情、服装与动作姿态，严禁把替换人物的脸或特征复制到其他人身上！`
      : '';

  const describeTargetAction = (entry: {
    subject: DetectedPersonSubject;
    refIndex: number | null;
    skill: SlotSkillPromptBinding | null;
  }) => {
    const s = entry.subject;
    const loc = `位于「${s.region}」${formatBboxPct(s.bbox)}的「人物 ${s.index}：${s.label}」`;
    if (entry.refIndex !== null && entry.skill) {
      return `将 @图1 中${loc}替换为 @图${entry.refIndex} 中的人物主体，并对其应用「${entry.skill.skillName}」（${entry.skill.summary}）`;
    }
    if (entry.refIndex !== null) {
      return `仅将 @图1 中${loc}替换为 @图${entry.refIndex} 中的人物主体，严格保留 @图${entry.refIndex} 人物的五官长相、面部特征与身份辨识度`;
    }
    return `保持 @图1 中${loc}的身份、五官特征、发型、服装与姿态完全不变，仅对其执行「${entry.skill!.skillName}」：${entry.skill!.summary}`;
  };

  const scopeHeader =
    unlinked.length > 0
      ? `【局部定向修改 — 严禁波及其他人】@图1 画面中共有 ${subjects.length} 位人物，本次仅修改其中指定的 ${linked.length} 位，严格 1:1 保持 @图1 原始画面裁切、相机机位、构图比例、场景光影、滤镜色调与人物坐标不变。`
      : `严格 1:1 保持 @图1 的场景、构图、相机机位、光影氛围、滤镜色调与整体画风不变。`;

  if (linked.length === 1) {
    const action = describeTargetAction(linked[0]);
    return [
      scopeHeader,
      `${action}，使透视与受光自然融入原画面。`,
      lockUnlinkedSentence,
    ]
      .filter(Boolean)
      .join('\n');
  }

  const parts = linked.map((entry, idx) => `${idx + 1}）${describeTargetAction(entry)}`);
  return [
    scopeHeader,
    `按位置分别定向修改以下 ${linked.length} 位人物：${parts.join('；')}，使各人物透视与光影自然融入原画面。`,
    lockUnlinkedSentence,
  ]
    .filter(Boolean)
    .join('\n');
}
