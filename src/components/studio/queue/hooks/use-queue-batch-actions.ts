"use client";
/* sequential-await: 顺序依赖：后一步要用前一步的结果（串行路径） */

// 队列与运行 · 批量动作（#6471 从 `use-queue-monitor` 拆出）：
// 勾选状态与「批量取消 / 批量置顶 / 重试全部失败」三条通道。

import { useCallback, useMemo, useState } from "react";

import type { useItemAction } from "~/components/ui/use-item-action";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { cancelTask } from "~/lib/task-cancel-client";
import { hasRetriedTask } from "~/lib/task-state";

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
  const [visibleIds, setVisibleIdsState] = useState<ReadonlySet<string> | null>(null);
  const setVisibleIds = useCallback((ids: ReadonlySet<string>) => {
    setVisibleIdsState((prev) => {
      if (prev && prev.size === ids.size) {
        let same = true;
        for (const id of ids) {
          if (!prev.has(id)) {
            same = false;
            break;
          }
        }
        if (same) {
          return prev;
        }
      }
      return ids;
    });
  }, []);
  const selectedSet = useMemo(() => {
    const visible = visibleIds ?? new Set(loadedRows.map((row) => row.id));
    const next = new Set<string>();
    for (const id of selectedIds) {
      if (visible.has(id)) {
        next.add(id);
      }
    }
    return next;
  }, [loadedRows, selectedIds, visibleIds]);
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
  const selectAllLoaded = useCallback(
    (_ids?: Array<string>) => {
      const visible = visibleIds ?? new Set(loadedRows.map((row) => row.id));
      setSelectedIds((prev) => {
        const next = new Set(prev);
        for (const row of loadedRows) {
          if (visible.has(row.id)) {
            next.add(row.id);
          }
        }
        return next;
      });
    },
    [loadedRows, visibleIds],
  );
  const clearSelection = useCallback(() => {
    setSelectedIds(new Set());
  }, []);
  const selectedQueuedIds = useMemo(
    () =>
      loadedRows
        .filter((row) => selectedSet.has(row.id) && row.status === "QUEUED")
        .map((row) => row.id),
    [loadedRows, selectedSet],
  );
  const selectedFailedIds = useMemo(
    () =>
      loadedRows
        .filter(
          (row) =>
            selectedSet.has(row.id) &&
            (row.status === "FAILED" || row.status === "TIMEOUT") &&
            !hasRetriedTask(row.retriedTaskId),
        )
        .map((row) => row.id),
    [loadedRows, selectedSet],
  );

  const batchCancel = useCallback(async () => {
    const ids = selectedQueuedIds;
    if (ids.length === 0) {
      report("err", "没有可取消的排队任务（请勾选排队中的任务）");
      return;
    }
    /* 确认由视图层 `ConfirmDialog` 承担（`no-alert`，ISSUE #6444）：原生 `confirm()` 是
     * 阻塞对话框，内嵌浏览器里未处置时整页卡住。本函数只管「取消这些 id」。 */
    await action.run(null, async () => {
      let ok = 0;
      const failedIds: Array<string> = [];
      for (const id of ids) {
        const result = await runAsyncAction(() => cancelTask(id), {
          report: () => undefined,
          failureText: "取消失败",
        });
        if (result.ok) {
          ok += 1;
        } else {
          failedIds.push(id);
        }
      }
      report(
        failedIds.length === 0 ? "ok" : "err",
        `批量取消完成：成功 ${ok} 条，失败 ${failedIds.length} 条`,
      );
      setSelectedIds(new Set(failedIds));
      refresh();
    });
  }, [action, refresh, report, selectedQueuedIds]);
  const batchMoveToFront = useCallback(async () => {
    const ids = selectedQueuedIds;
    if (ids.length === 0) {
      report("err", "没有可提前的排队任务（请勾选排队中的任务）");
      return;
    }
    await action.run(null, async () => {
      let ok = 0;
      const failedIds: Array<string> = [];
      for (const id of [...ids].reverse()) {
        const result = await runAsyncAction(() => reorderM.mutateAsync({ id, targetPosition: 1 }), {
          report: () => undefined,
          failureText: "移动失败",
        });
        if (result.ok) {
          ok += 1;
        } else {
          failedIds.push(id);
        }
      }
      report(
        failedIds.length === 0 ? "ok" : "err",
        `批量提前完成：成功 ${ok} 条，失败 ${failedIds.length} 条`,
      );
      setSelectedIds(new Set(failedIds));
      refresh();
    });
  }, [action, refresh, reorderM, report, selectedQueuedIds]);
  const batchRetryFailed = useCallback(async () => {
    const ids = selectedFailedIds;
    if (ids.length === 0) {
      report("err", "没有可重试的失败任务（请勾选尚未重试过的失败/超时任务）");
      return;
    }
    await action.run(null, async () => {
      let ok = 0;
      const failedIds: Array<string> = [];
      for (const id of ids) {
        const result = await runAsyncAction(() => retryM.mutateAsync({ id }), {
          report: () => undefined,
          failureText: "重试失败",
        });
        if (result.ok) {
          ok += 1;
        } else {
          failedIds.push(id);
        }
      }
      report(
        failedIds.length === 0 ? "ok" : "err",
        `批量重试完成：成功 ${ok} 条，失败 ${failedIds.length} 条`,
      );
      setSelectedIds(new Set(failedIds));
      refresh();
    });
  }, [action, refresh, report, retryM, selectedFailedIds]);

  return {
    batchCancel,
    batchMoveToFront,
    batchRetryFailed,
    clearSelection,
    selectAllLoaded,
    selectedFailedCount: selectedFailedIds.length,
    selectedQueuedCount: selectedQueuedIds.length,
    selectedSet,
    setVisibleIds,
    toggleSelect,
  };
}
