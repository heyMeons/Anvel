import type { DetectedPersonSubject, GenerateInputSlot, ImagePresetKind } from '../types';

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
    label: '替换人物',
    nodeTitle: '替换人物',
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

/**
 * Compile a spatially targeted multi-person replacement prompt based on which detected person
 * slots are currently connected (referencing exact live `@图N` indices).
 */
export function buildMultiCharacterReplacePrompt(
  subjects: DetectedPersonSubject[],
  linkedIndexByHandle: Map<string, number>
): string {
  if (!Array.isArray(subjects) || subjects.length === 0) {
    return IMAGE_PRESETS[0].prompt;
  }

  const linked = subjects
    .map((subject) => ({
      subject,
      refIndex: linkedIndexByHandle.get(subject.handleId) ?? null,
    }))
    .filter((entry): entry is { subject: DetectedPersonSubject; refIndex: number } => entry.refIndex !== null);

  if (linked.length === 0) {
    if (subjects.length === 1) {
      const s = subjects[0];
      return `保持 @图1 的场景、构图、光影氛围、滤镜色调、服装造型与整体画风不变，将 @图1 中位于「${s.region}」的「${s.label}」替换为 @图2 中的人物主体，严格保留 @图2 人物的五官长相、面部特征与身份辨识度，使人物透视与光影自然融入原画面。`;
    }
    return `保持 @图1 的场景、构图、光影氛围、滤镜色调与整体画风不变；已识别出画面中 ${subjects.length} 位人物，连入下方对应人物插槽后将自动锁定替换目标与位置。`;
  }

  const unlinked = subjects.filter((s) => !linkedIndexByHandle.has(s.handleId));
  const keepOthersClause =
    unlinked.length > 0
      ? `、以及画面中其余未替换人物（${unlinked.map((u) => `人物 ${u.index}：${u.label}`).join('、')}）`
      : '';

  if (linked.length === 1) {
    const { subject, refIndex } = linked[0];
    return `保持 @图1 的场景、构图、光影氛围、滤镜色调、服装造型${keepOthersClause}与整体画风完全不变，仅将 @图1 中位于「${subject.region}」的「${subject.label}」替换为 @图${refIndex} 中的人物主体，严格保留 @图${refIndex} 人物的五官长相、面部特征与身份辨识度，使人物透视与光影自然融入原画面。`;
  }

  const parts = linked.map(
    ({ subject, refIndex }, idx) =>
      `${idx + 1}）将 @图1 中位于「${subject.region}」的「${subject.label}」替换为 @图${refIndex} 中的人物主体`
  );
  return `保持 @图1 的场景、构图、光影氛围、滤镜色调、服装造型${keepOthersClause}与整体画风不变，按位置分别替换以下人物：${parts.join('；')}。严格保留各自参考人物的五官长相、面部特征与身份辨识度，使人物透视与光影自然融入原画面。`;
}
