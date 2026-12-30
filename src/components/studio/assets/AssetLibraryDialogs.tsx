"use client";

import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import type { AssetRegeneratePrefill } from "~/lib/workshop/asset-regenerate";

import { AssetDetailModal } from "./AssetDetailModal";
import type { AssetLibraryController, AssetRow } from "./hooks/use-asset-library";

export type AssetLibraryDialogsProps = {
  batchDeleteOpen: boolean;
  controller: AssetLibraryController;
  onBatchDeleteClose: () => void;
  onBatchDeleteConfirm: () => void;
  /** 单删确认：成功才从选择集剔除该 id。 */
  onConfirmRemove?: (() => Promise<void>) | undefined;
  onRegenerateToModelTest?: (payload: AssetRegeneratePrefill) => void;
  removeTargetAsset: AssetRow | null;
  selectedCount: number;
};

/** 资产库的详情弹窗与两种删除确认（单份 / 多选批量）。 */
export const AssetLibraryDialogs = ({
  batchDeleteOpen,
  controller: c,
  onBatchDeleteClose,
  onBatchDeleteConfirm,
  onConfirmRemove,
  onRegenerateToModelTest,
  removeTargetAsset,
  selectedCount,
}: AssetLibraryDialogsProps) => {
  return (
    <>
      {/* ── 详情弹窗（完整生成参数） ── */}
      <AssetDetailModal
        asset={c.detail}
        detailError={c.detailError}
        onClose={c.closeDetail}
        onRegenerate={onRegenerateToModelTest}
        onRetry={c.retryDetail}
        open={c.detailId !== null}
        regenerateError={c.regenerateError}
        regenerateLoading={c.regenerateLoading}
        regeneratePlan={c.regeneratePlan}
        retryRegenerate={c.retryRegenerate}
      />

      {/* ── 资产删除确认（非阻塞，与历史页同一纪律）。
          CAS 下删除只摘逻辑引用，共享 blob 不随之从磁盘清除。 ── */}
      <ConfirmDialog
        confirmLabel="删除"
        danger
        description={
          removeTargetAsset === null
            ? ""
            : `即将删除「${removeTargetAsset.name}」。只删除资产记录，不会立即删除磁盘上的共享文件（同一文件可能被其他资产、角色或项目包引用；物理清理由维护性回收负责）；原任务的产物不受影响。`
        }
        onClose={c.cancelRemove}
        onConfirm={onConfirmRemove ?? c.confirmRemove}
        open={c.removeTarget !== null}
        title="删除这份资产？"
      />

      {/* ── 多选批量删除确认（列出数量与磁盘影响） ── */}
      <ConfirmDialog
        confirmLabel="批量删除"
        danger
        description={`即将删除选中的 ${String(selectedCount)} 份资产。只删除资产记录，不会立即删除磁盘上的共享文件（物理清理由维护性回收负责）；原任务的产物不受影响。`}
        onClose={onBatchDeleteClose}
        onConfirm={onBatchDeleteConfirm}
        open={batchDeleteOpen}
        pending={c.removingMany}
        title="删除选中的资产？"
      />
    </>
  );
};
