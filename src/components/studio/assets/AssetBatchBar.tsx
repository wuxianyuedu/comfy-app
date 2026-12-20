"use client";

// 资产库多选操作条（#5811）：批量移动 / 下载 / 删除 + 取消选择。
// 纯展示：动作全部由 AssetLibrary 注入；删除的二次确认由外层 ConfirmDialog 承接。

import { Button } from "~/components/ui/button";

import type { AssetBatchReport } from "./hooks/use-asset-library";

/** #6061 结果条：批量动作成功数 + 逐条点名失败。 */
export const AssetBatchReportBar = ({ report }: { report: AssetBatchReport }) => {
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
};

export const AssetBatchBar = ({
  count,
  outsideCount = 0,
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
  /** 选中但不在当前列表里的份数（ISSUE #6068）：搜索把快照行过滤掉后仍算已选
   * （跨搜索保留是刻意设计），这里把那部分说出来；完整列表下恒为 0、不渲染。 */
  outsideCount?: number;
}) => {
  return (
    <div
      className="border-border bg-surface mb-3 flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2"
      data-asset-batch-bar="true"
    >
      <span className="text-ink text-xs font-medium">已选 {count} 份资产</span>
      {outsideCount > 0 && (
        <span className="text-ink-muted text-2xs tabular-nums">
          其中 {outsideCount} 份不在当前列表
        </span>
      )}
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
};
