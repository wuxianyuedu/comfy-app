"use client";

// 资产库多选操作条（#5811）：批量移动 / 下载 / 删除 + 取消选择。
// 纯展示：动作全部由 AssetLibrary 注入；删除的二次确认由外层 ConfirmDialog 承接。

import { Button } from "~/components/ui/button";

import type { AssetBatchReport } from "./hooks/use-asset-library";

/** #6061 结果条：批量动作成功数 + 逐条点名失败。 */
export function AssetBatchReportBar({ report }: { report: AssetBatchReport }) {
  return (
    <div
      aria-live="polite"
      className="border-border bg-surface-1 mb-3 rounded-xl border px-3 py-2 text-xs"
      role="status"
    >
      <span className="text-ink font-medium">
        {report.action}：成功 {report.ok}
        {report.failed.length > 0 ? ` · 失败 ${report.failed.length}` : ""}
      </span>
      {report.failed.length > 0 && (
        <ul className="text-destructive mt-1 list-disc pl-4">
          {report.failed.map((failure) => (
            <li key={failure.id}>
              {failure.name}：{failure.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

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
