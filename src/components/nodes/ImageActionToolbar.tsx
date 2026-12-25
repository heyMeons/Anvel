import { Fragment } from 'react';
import {
  Columns3,
  Contrast,
  PersonStanding,
  Scissors,
  Shirt,
  Sparkles,
  UserRound,
} from 'lucide-react';
import { IMAGE_PRESETS } from '../../lib/image-presets';
import { useCanvasStore } from '../../store/canvas-store';
import type { ImagePresetKind } from '../../types';

const PRESET_ICON: Record<ImagePresetKind, typeof UserRound> = {
  'replace-character': UserRound,
  'replace-outfit': Shirt,
  'replace-hairstyle': Scissors,
  'replace-pose': PersonStanding,
  'replicate-filter': Contrast,
  'upscale-hd': Sparkles,
  'character-sheet': Columns3,
};

interface Props {
  nodeId: string;
}

/**
 * Floating top action bar positioned above a selected image node.
 * Clicking any preset spawns a pre-wired generation node with built-in prompt
 * (and a bottom replacement slot for the 5 dual-image presets).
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
      {IMAGE_PRESETS.map((preset, idx) => {
        const Icon = PRESET_ICON[preset.kind];
        const showDividerBefore = idx === 5;
        return (
          <Fragment key={preset.kind}>
            {showDividerBefore && <span className="mc-image-action-sep" aria-hidden="true" />}
            <button
              type="button"
              className="mc-image-action-btn"
              data-preset={preset.kind}
              title={
                preset.slot
                  ? `新建「${preset.label}」节点并自动关联原图（含「${preset.slot.label}」插槽）`
                  : `新建「${preset.label}」节点并自动关联原图`
              }
              onClick={() => spawnImagePresetNode(nodeId, preset.kind)}
            >
              <Icon size={13} strokeWidth={1.75} />
              <span>{preset.label}</span>
            </button>
          </Fragment>
        );
      })}
    </div>
  );
}
