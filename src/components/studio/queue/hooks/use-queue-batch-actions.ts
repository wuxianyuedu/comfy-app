"use client";

// 队列与运行 · 批量动作（#6471 从 `use-queue-monitor` 拆出）：
// 勾选状态与「批量取消 / 批量置顶 / 重试全部失败」三条通道。

import { useCallback, useMemo, useState } from "react";

import type { useItemAction } from "~/components/ui/use-item-action";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { cancelTask } from "~/lib/task-cancel-client";

import type { QueueRow } from "../queue-monitor-config";

export function useQueueBatchActions({
  action,
  loadedRows,
  refresh,
  reorderM,
  report,
  retryM,
}: {
  action: ReturnType<typeof useItemAction>;
  loadedRows: Array<QueueRow>;
  refresh: (showFeedback?: boolean) => void;
  reorderM: { mutateAsync: (args: { id: string; targetPosition?: number }) => Promise<unknown> };
  report: ActionReport;
  retryM: { mutateAsync: (args: { id: string }) => Promise<unknown> };
}) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const selectedSet = useMemo(() => {
    const visible = new Set(loadedRows.map((row) => row.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (visible.has(id)) {
        next.add(id);
      }
    }
    return next;
  }, [loadedRows, selectedIds]);
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);
  const selectAllLoaded = useCallback((ids: Array<string>) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.add(id);
      }
      return next;
    });
  }, []);
  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);
  const batchCancel = useCallback(async () => {
    const ids = loadedRows
      .filter((row) => selectedSet.has(row.id) && row.status === "QUEUED")
      .map((row) => row.id);
    if (ids.length === 0) {
      return;
    }
    /* 确认由视图层 `ConfirmDialog` 承担（`no-alert`，ISSUE #6444）：原生 `confirm()` 是
     * 阻塞对话框，内嵌浏览器里未处置时整页卡住。本函数只管「取消这些 id」。 */
    await action.run(null, async () => {
      let ok = 0;
      let fail = 0;
      for (const id of ids) {
        // oxlint-disable-next-line no-await-in-loop -- 批量取消逐条汇报
        const result = await runAsyncAction(() => cancelTask(id), {
          report: () => undefined,
          failureText: "取消失败",
        });
        if (result.ok) {
          ok += 1;
        } else {
          fail += 1;
        }
      }
      report(fail === 0 ? "ok" : "err", `批量取消完成：成功 ${ok} 条，失败 ${fail} 条`);
      clearSelection();
      refresh();
    });
  }, [action, clearSelection, loadedRows, refresh, report, selectedSet]);
  const batchMoveToFront = useCallback(async () => {
    const ids = loadedRows
      .filter((row) => selectedSet.has(row.id) && row.status === "QUEUED")
      .map((row) => row.id);
    if (ids.length === 0) {
      return;
    }
    await action.run(null, async () => {
      let ok = 0;
      let fail = 0;
      for (const id of [...ids].reverse()) {
        // oxlint-disable-next-line no-await-in-loop -- 保持相对顺序逐条移动
        const result = await runAsyncAction(() => reorderM.mutateAsync({ id, targetPosition: 1 }), {
          report: () => undefined,
          failureText: "移动失败",
        });
        if (result.ok) {
          ok += 1;
        } else {
          fail += 1;
        }
      }
      report(fail === 0 ? "ok" : "err", `批量提前完成：成功 ${ok} 条，失败 ${fail} 条`);
      clearSelection();
      refresh();
    });
  }, [action, clearSelection, loadedRows, refresh, reorderM, report, selectedSet]);
  const batchRetryFailed = useCallback(async () => {
    const ids = loadedRows
      .filter((row) => selectedSet.has(row.id) && row.status === "FAILED")
      .map((row) => row.id);
    if (ids.length === 0) {
      return;
    }
    await action.run(null, async () => {
      let ok = 0;
      let fail = 0;
      for (const id of ids) {
        // oxlint-disable-next-line no-await-in-loop -- 批量重试逐条汇报
        const result = await runAsyncAction(() => retryM.mutateAsync({ id }), {
          report: () => undefined,
          failureText: "重试失败",
        });
        if (result.ok) {
          ok += 1;
        } else {
          fail += 1;
        }
      }
      report(fail === 0 ? "ok" : "err", `批量重试完成：成功 ${ok} 条，失败 ${fail} 条`);
      clearSelection();
      refresh();
    });
  }, [action, clearSelection, loadedRows, refresh, report, retryM, selectedSet]);

  return {
    batchCancel,
    batchMoveToFront,
    batchRetryFailed,
    clearSelection,
    selectAllLoaded,
    selectedSet,
    toggleSelect,
  };
}
