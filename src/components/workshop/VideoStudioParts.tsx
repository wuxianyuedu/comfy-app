// ── VideoStudio 的子组件：区域选择槽与空态（#6444 从 VideoStudio.tsx 拆出）──
"use client";
import { EmptyState } from "~/components/ui/empty-state";
import { ReworkRegionPicker } from "./ReworkRegionPicker";
import type { Shot } from "~/lib/workshop/types";
import { Button } from "~/components/ui/button";

export const ReworkRegionPickerSlot = ({
  onClose,
  onConfirmRegion,
  shotId,
  shots,
}: {
  onClose: () => void;
  onConfirmRegion: (
    shot: Shot,
    region: { height: number; width: number; x: number; y: number },
  ) => void;
  shotId: string | null;
  shots: Array<Shot>;
}) => {
  if (shotId === null) {
    return null;
  }
  const shot = shots.find((item) => item.id === shotId);
  const src = shot?.clipUrl ?? shot?.imageUrl ?? "";
  if (shot === undefined || src === "") {
    return null;
  }
  return (
    <ReworkRegionPicker
      alt={shot.id}
      onCancel={onClose}
      onConfirm={(region) => {
        onConfirmRegion(shot, region);
      }}
      src={src}
    />
  );
};

/** 无镜头的空态（#5953）：是什么 / 下一步 / 可点动作三段齐。
 *  从主函数切出（§12.13 函数长度闸）。 */
export const VideoStudioEmpty = ({ onPrevStage }: { onPrevStage: () => void }) => {
  return (
    <EmptyState
      action={
        <Button onClick={onPrevStage} size="xs" variant="primary">
          去「场景分镜」生成镜头
        </Button>
      }
      className="py-10 text-sm"
      description="镜头由「场景分镜」阶段生成；时长与运动强度会自动带入本阶段。"
      minHeightClass="min-h-40"
      title="还没有镜头"
      variant="page"
    />
  );
};
