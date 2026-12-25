import type { GenerateInputSlot, ImagePresetKind } from '../types';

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
  {
    kind: 'upscale-hd',
    label: '高清修复',
    nodeTitle: '高清修复',
    prompt:
      '对 @图1 进行高保真高清修复与画质锐化增强，严格保持原图构图、人物五官、服饰细节与色彩关系完全一致，彻底去除模糊、噪点与压缩伪影，显著提升边缘锐度、材质微纹理与画面通透清晰度。',
  },
  {
    kind: 'character-sheet',
    label: '三视图',
    nodeTitle: '三视图',
    prompt:
      '基于 @图1 中的角色生成标准角色设定三视图，在同一张画面中横向并排呈现正面、正侧面、背面三个完整全身站立视角，简洁纯色背景，严格保持角色五官、发型、服装配饰、色彩与身材比例在三个视角下完全统一。',
  },
] as const;

export function getImagePreset(kind: ImagePresetKind): ImagePresetSpec | undefined {
  return IMAGE_PRESETS.find((p) => p.kind === kind);
}
