"use client";

import { History, Users } from "lucide-react";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { EmptyState } from "~/components/ui/empty-state";
import { ReadErrorState } from "~/components/ui/read-error-state";

/** 详情候选删除确认（从页面函数拆出，守住函数长度硬闸）。 */
export type PortraitDeleteConfirmProps = {
  count: number;
  deleting: boolean;
  name: string | null;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
};

export const PortraitDeleteConfirm = ({
  count,
  deleting,
  name,
  onClose,
  onConfirm,
  open,
}: PortraitDeleteConfirmProps) => {
  return (
    <ConfirmDialog
      confirmLabel="删除选中"
      danger
      description={`将从「${name ?? "该角色"}」删除 ${count} 张候选立绘；主立绘与来源任务不受影响。`}
      onClose={onClose}
      onConfirm={onConfirm}
      open={open}
      pending={deleting}
      title="删除选中的候选立绘？"
    />
  );
};

/** 批量打分后发现低分立绘的提示条（从页面拆出，守住函数长度硬闸）。 */
export const QualityWarning = ({
  count,
  onRegenerate,
  regenerating,
}: {
  count: number;
  onRegenerate: () => void;
  regenerating: boolean;
}) => {
  return (
    <div className="border-warning-strong/30 bg-warning-soft mb-3 flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2">
      <span className="text-ink-strong text-xs">
        {count} 张立绘质量有问题（纯色 / 空白 / 低分辨率等），建议重新生成。
      </span>
      <Button
        disabled={regenerating}
        onClick={onRegenerate}
        size="xs"
        type="button"
        variant="outline"
      >
        {regenerating ? "重新生成中…" : "重生成问题立绘"}
      </Button>
    </div>
  );
};

/** 生图弹窗的显式目标：详情重跑发该角色，选择模式发勾选项，否则空（全部待生成）。 */
export function resolveGenerateTargetIds(
  regenerateTargetId: string | null,
  selecting: boolean,
  selected: Array<string>,
): Array<string> {
  if (regenerateTargetId !== null) {
    return [regenerateTargetId];
  }
  return selecting ? selected : [];
}

/** 角色库列表读取失败的整屏错误态（相关记录）：读失败且无已加载项时替 empty 档说话。 */
export const CharacterListErrorState = ({
  error,
  onRetry,
}: {
  error: string;
  onRetry: () => void;
}) => {
  return (
    <ReadErrorState
      description={error}
      minHeightClass="min-h-75"
      onRetry={onRetry}
      title="角色库读取失败"
    />
  );
};

/** 角色库「无数据」那一格的两档（相关记录）：错误优先，回落到既有空态；抽出来守主函数在硬闸内。 */
export const CharacterListStates = ({
  empty,
  error,
  onRetry,
  onSeed,
}: {
  empty: { hint: string; title: string };
  error: string | null;
  onRetry: () => void;
  onSeed: () => void;
}) => {
  if (error !== null) {
    return <CharacterListErrorState error={error} onRetry={onRetry} />;
  }
  return (
    <EmptyState
      action={
        <Button onClick={onSeed} size="sm" type="button">
          <Users aria-hidden className="size-4" data-icon="inline-start" />
          预置一批角色
        </Button>
      }
      description={empty.hint}
      icon={<History className="size-8" />}
      minHeightClass="min-h-75"
      title={empty.title}
    />
  );
};
