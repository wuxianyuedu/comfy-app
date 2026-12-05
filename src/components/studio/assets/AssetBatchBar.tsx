"use client";

// 资产库多选操作条（#5811）：批量移动 / 下载 / 删除 + 取消选择。
// 纯展示：动作全部由 AssetLibrary 注入；删除的二次确认由外层 ConfirmDialog 承接。

import { Button } from "~/components/ui/button";

export function AssetBatchBar({
  count,
  onClear,
  onDelete,
  onDownload,
  onMove,
}: {
  count: number;
  onClear: () => void;
  onDelete: () => void;
  onDownload: () => void;
  onMove: () => void;
}) {
  return (
    <div
      className="border-border bg-surface mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
      data-asset-batch-bar="true"
    >
      <span className="text-ink text-xs font-medium">已选 {count} 份资产</span>
      <Button onClick={onMove} size="xs" variant="outline">
        批量移动
      </Button>
      <Button onClick={onDownload} size="xs" variant="outline">
        批量下载
      </Button>
      <Button onClick={onDelete} size="xs" variant="danger">
        批量删除
      </Button>
      <Button className="ml-auto" onClick={onClear} size="xs" variant="ghost">
        取消选择
      </Button>
    </div>
  );
}
