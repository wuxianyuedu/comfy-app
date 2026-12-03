"use client";

// ── 历史列表的批量选择工具条与结果条（#5704）──────────────────────────
// 从 HistoryList 拆出的展示层（§12.13：HistoryList 越过 400 行函数长度硬闸）。
// 只上抛「加入资产库」这一条要开弹窗的动作；删除 / 复制 / 打开目录都直接调
// controller 的批量出口。

import { Button } from "~/components/ui/button";
import type { TaskItem } from "./history-types";
import type { HistoryListController } from "./hooks/use-history-list";

export function HistoryBatchBar({
  c,
  onAddToLibrary,
}: {
  c: HistoryListController;
  onAddToLibrary: (tasks: Array<TaskItem>) => void;
}) {
  return (
    <>
      {/* 批量选择与操作（#5704）：选择集合按 id 跨页保持；动作只编排既有单条出口。 */}
      {c.filteredCount > 0 && (
        <div aria-label="批量选择与操作" className="mb-3 flex flex-wrap items-center gap-2">
          <Button
            className="border-border text-ink-faint hover:text-ink-bright h-auto rounded-lg px-2.5 py-1"
            onClick={c.selection.selectLoaded}
            size="xs"
            variant="outline"
          >
            选择已加载
          </Button>
          <Button
            className="border-border text-ink-faint hover:text-ink-bright h-auto rounded-lg px-2.5 py-1"
            onClick={c.selection.selectFiltered}
            size="xs"
            variant="outline"
          >
            选择当前筛选结果
          </Button>
          {c.selection.count > 0 && (
            <span className="text-ink-muted text-2xs tabular-nums">
              已选 {c.selection.count} 条
            </span>
          )}
          {c.selection.count > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                disabled={c.batch.busy}
                onClick={() => {
                  onAddToLibrary(c.tasks.filter((task) => c.selection.ids.has(task.id)));
                }}
                size="xs"
                variant="outline"
              >
                加入资产库
              </Button>
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                disabled={c.batch.busy}
                onClick={() => {
                  void c.batch.copySelected();
                }}
                size="xs"
                variant="outline"
              >
                复制参数
              </Button>
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                disabled={c.batch.busy}
                onClick={() => {
                  void c.batch.openFolders();
                }}
                size="xs"
                variant="outline"
              >
                打开输出目录
              </Button>
              <Button
                className="text-danger-strong h-auto rounded-lg px-2.5 py-1"
                disabled={c.batch.busy}
                onClick={c.batch.removeSelected}
                size="xs"
                variant="ghost"
              >
                删除记录
              </Button>
              <Button
                className="h-auto rounded-lg px-2.5 py-1"
                disabled={c.batch.busy}
                onClick={c.selection.clear}
                size="xs"
                variant="ghost"
              >
                清除选择
              </Button>
            </div>
          )}
        </div>
      )}

      {/* 批量结果（#5704）：成功数与失败项逐条点名；失败项仍保持选中，可直接重试。 */}
      {c.batch.report !== null && (
        <div
          className="border-border bg-subtle text-ink-muted mb-4 rounded-lg border px-3 py-2 text-xs"
          role="status"
        >
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>
              批量{c.batch.report.action}：成功 {c.batch.report.ok} 条；失败{" "}
              {c.batch.report.failed.length} 条
            </span>
            {c.batch.report.failed.length > 0 && (
              <span className="text-ink-faint">失败项已保持选中，可直接重试</span>
            )}
          </div>
          {c.batch.report.failed.length > 0 && (
            <ul className="text-danger-strong mt-1 list-disc pl-5">
              {c.batch.report.failed.map((failure) => (
                <li key={failure.id}>
                  {failure.name}：{failure.message}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </>
  );
}
