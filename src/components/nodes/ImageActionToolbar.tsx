import {
  Contrast,
  PersonStanding,
  Scissors,
  Shirt,
  UserRound,
} from 'lucide-react';
import { IMAGE_PRESETS } from '../../lib/image-presets';
import { useCanvasStore } from '../../store/canvas-store';
import type { ImagePresetKind } from '../../types';

const PRESET_ICON: Partial<Record<ImagePresetKind, typeof UserRound>> = {
  'replace-character': UserRound,
  'replace-outfit': Shirt,
  'replace-hairstyle': Scissors,
  'replace-pose': PersonStanding,
  'replicate-filter': Contrast,
};

interface Props {
  nodeId: string;
}

/**
 * Floating top action bar positioned above a selected image node.
 * Holds the 5 targeted-edit presets (HD Upscale and Turnaround Sheet live in Skill Store).
 */
export function ImageActionToolbar({ nodeId }: Props) {
  const spawnImagePresetNode = useCanvasStore((s) => s.spawnImagePresetNode);

  return (
    <div
      className="mc-image-action-bar nc-glass nodrag nowheel"
      role="toolbar"
      aria-label="图片快捷派生工具"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {IMAGE_PRESETS.map((preset) => {
        const Icon = PRESET_ICON[preset.kind] || UserRound;
        return (
          <button
            key={preset.kind}
            type="button"
            className="mc-image-action-btn"
            data-preset={preset.kind}
            title={
              preset.kind === 'replace-character'
                ? '先识别图中全部人物并框选位置，生成对应人物替换插槽'
                : preset.slot
                  ? `新建「${preset.label}」节点并自动关联原图（含「${preset.slot.label}」插槽）`
                  : `新建「${preset.label}」节点并自动关联原图`
            }
            onClick={() => spawnImagePresetNode(nodeId, preset.kind)}
          >
            <Icon size={13} strokeWidth={1.75} />
            <span>{preset.label}</span>
          </button>
        );
      })}
    </div>
  );
}
