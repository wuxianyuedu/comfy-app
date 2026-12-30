"use client";
/* sequential-await: 逐条取详情，失败要按任务点名 */

// ── 历史列表的多选与批量动作（#5704）────────────────────────────────────
// 选择集合 / 批量删除 / 复制 / 打开目录从 useHistoryList 拆出（§12.13：函数
// 长度硬闸）。批量层只编排既有单条出口（task.delete / task.detail /
// revealTaskFolder / buildReprintPayload），不复制它们的行为。

import { useCallback, useMemo, useState } from "react";
import type { useQueryClient } from "@tanstack/react-query";

import { errorText } from "~/lib/error-message";
import { copyFailureText } from "~/components/ui/use-copy-feedback";
import { revealTaskFolder } from "~/lib/history-detail-actions";
import type { useTRPC } from "~/trpc/react";

import { buildReprintPayload } from "../history-detail-derive";
import type { TaskItem } from "../history-types";

export type HistoryBatchReport = {
  action: string;
  failed: Array<{ id: string; message: string; name: string }>;
  ok: number;
};

type DeleteTaskMutation = {
  mutateAsync: (input: { id: string }) => Promise<unknown>;
};

function dropDeletedTasks<T extends { id: string }>(
  tasks: Array<T>,
  deleted: ReadonlySet<string>,
): Array<T> {
  return tasks.filter((task) => !deleted.has(task.id));
}

type SelectionArgs = {
  copyText: (text: string) => Promise<boolean>;
  deleteTask: DeleteTaskMutation;
  detailId: string | null;
  filtered: Array<TaskItem>;
  listInput: { countStatus: string; status: string; take: number };
  queryClient: ReturnType<typeof useQueryClient>;
  setDetailId: (id: string | null) => void;
  tasks: Array<TaskItem>;
  trpc: ReturnType<typeof useTRPC>;
};

function useSelectionSet(tasks: Array<TaskItem>, filtered: Array<TaskItem>) {
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const isSelected = useCallback((id: string) => selectedIds.has(id), [selectedIds]);
  const toggle = useCallback((id: string) => {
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
  const selectLoaded = useCallback(() => {
    setSelectedIds(new Set(tasks.map((t) => t.id)));
  }, [tasks]);
  const selectFiltered = useCallback(() => {
    setSelectedIds(new Set(filtered.map((t) => t.id)));
  }, [filtered]);
  const clear = useCallback(() => {
    setSelectedIds(new Set());
  }, []);
  const keepOnly = useCallback((ids: Array<string>) => {
    setSelectedIds(new Set(ids));
  }, []);
  const deselect = useCallback((ids: Array<string>) => {
    if (ids.length === 0) {
      return;
    }
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.delete(id);
      }
      return next.size === prev.size ? prev : next;
    });
  }, []);
  return {
    clear,
    deselect,
    isSelected,
    keepOnly,
    selectFiltered,
    selectedIds,
    selectLoaded,
    setSelectedIds,
    toggle,
  };
}

function pushCopyFailures(
  selectedTasks: Array<TaskItem>,
  copiedIds: Array<string>,
  failed: HistoryBatchReport["failed"],
): void {
  for (const task of selectedTasks) {
    if (copiedIds.includes(task.id)) {
      failed.push({ id: task.id, message: copyFailureText(), name: task.workflowName });
    }
  }
}

async function copySelectedTasks(args: {
  copyText: (text: string) => Promise<boolean>;
  queryClient: SelectionArgs["queryClient"];
  selectedTasks: Array<TaskItem>;
  trpc: SelectionArgs["trpc"];
}): Promise<HistoryBatchReport> {
  const { copyText, queryClient, selectedTasks, trpc } = args;
  const failed: HistoryBatchReport["failed"] = [];
  let ok = 0;
  try {
    const contractsQ = await queryClient.fetchQuery(trpc.llm.modeContractsGet.queryOptions());
    const payloads: Array<unknown> = [];
    const copiedIds: Array<string> = [];
    for (const task of selectedTasks) {
      try {
        const detail = await queryClient.fetchQuery(trpc.task.detail.queryOptions({ id: task.id }));
        payloads.push(
          buildReprintPayload({
            contracts: contractsQ.contracts ?? null,
            detail,
            mode: detail.type,
          }),
        );
        copiedIds.push(task.id);
      } catch (error) {
        /* catch-ignore: 单条取参数失败要记入批量报告并继续处理其余项 */
        failed.push({
          id: task.id,
          message: errorText(error, "取参数失败"),
          name: task.workflowName,
        });
      }
    }
    if (payloads.length > 0) {
      const copied = await copyText(JSON.stringify(payloads, null, 2));
      if (copied) {
        ok = copiedIds.length;
      } else {
        pushCopyFailures(selectedTasks, copiedIds, failed);
      }
    }
    return { action: "复制参数", failed, ok };
  } catch (error) {
    return {
      action: "复制参数",
      failed: [
        ...failed,
        ...(() => {
          const extra: HistoryBatchReport["failed"] = [];
          for (const task of selectedTasks) {
            if (failed.some((item) => item.id === task.id)) {
              continue;
            }
            extra.push({
              id: task.id,
              message: errorText(error, "复制参数失败"),
              name: task.workflowName,
            });
          }
          return extra;
        })(),
      ],
      ok,
    };
  }
}

export function useHistorySelection(args: SelectionArgs): {
  batch: {
    busy: boolean;
    cancelDelete: () => void;
    confirmDelete: () => Promise<void>;
    copySelected: () => Promise<void>;
    noteResult: (report: HistoryBatchReport) => void;
    openFolders: () => Promise<void>;
    pendingDelete: boolean;
    removeSelected: () => void;
    report: HistoryBatchReport | null;
  };
  selection: {
    actionableCount: number;
    clear: () => void;
    count: number;
    deselect: (ids: Array<string>) => void;
    ids: ReadonlySet<string>;
    isSelected: (id: string) => boolean;
    keepOnly: (ids: Array<string>) => void;
    selectFiltered: () => void;
    selectLoaded: () => void;
    toggle: (id: string) => void;
  };
} {
  const {
    copyText,
    deleteTask,
    detailId,
    filtered,
    listInput,
    queryClient,
    setDetailId,
    tasks,
    trpc,
  } = args;
  const sel = useSelectionSet(tasks, filtered);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchReport, setBatchReport] = useState<HistoryBatchReport | null>(null);
  const [pendingBatchDelete, setPendingBatchDelete] = useState(false);
  const selectedTasks = useMemo(
    () => tasks.filter((t) => sel.selectedIds.has(t.id)),
    [sel.selectedIds, tasks],
  );

  const noteResult = useCallback(
    (report: HistoryBatchReport) => {
      setBatchReport(report);
      sel.setSelectedIds(new Set(report.failed.map((failure) => failure.id)));
    },
    [sel],
  );

  const runBatchDelete = useCallback(
    async (ids: Array<string>) => {
      if (ids.length === 0) {
        return;
      }
      setBatchBusy(true);
      const okIds: Array<string> = [];
      const failed: HistoryBatchReport["failed"] = [];
      for (const id of ids) {
        try {
          await deleteTask.mutateAsync({ id });
          okIds.push(id);
        } catch (error) {
          /* catch-ignore: 单条删除失败要记入批量报告并继续处理其余项 */
          failed.push({
            id,
            message: errorText(error, "删除失败"),
            name: tasks.find((t) => t.id === id)?.workflowName ?? id,
          });
        }
      }
      if (okIds.length > 0) {
        const deleted = new Set(okIds);
        queryClient.setQueryData(trpc.task.list.infiniteQueryKey(listInput), (old) => {
          if (!old) {
            return old;
          }
          return {
            ...old,
            pages: old.pages.map((page) => ({
              ...page,
              tasks: dropDeletedTasks(page.tasks, deleted),
            })),
          };
        });
        if (detailId !== null && deleted.has(detailId)) {
          setDetailId(null);
        }
        // 删除后总数/状态计数与 skip 游标会漂移：重置列表查询保证计数与分页正确。
        void queryClient.invalidateQueries({
          queryKey: trpc.task.list.infiniteQueryKey(listInput),
        });
      }
      setBatchBusy(false);
      setBatchReport({ action: "删除记录", failed, ok: okIds.length });
      sel.setSelectedIds(new Set(failed.map((failure) => failure.id)));
    },
    [deleteTask, detailId, listInput, queryClient, sel, setDetailId, tasks, trpc],
  );

  const removeSelected = useCallback(() => {
    if (selectedTasks.length > 0) {
      setPendingBatchDelete(true);
    }
  }, [selectedTasks.length]);
  const cancelDelete = useCallback(() => {
    setPendingBatchDelete(false);
  }, []);
  const confirmDelete = useCallback(async () => {
    setPendingBatchDelete(false);
    await runBatchDelete(selectedTasks.map((task) => task.id));
  }, [runBatchDelete, selectedTasks]);

  const copySelected = useCallback(async () => {
    if (selectedTasks.length === 0) {
      return;
    }
    setBatchBusy(true);
    const report = await copySelectedTasks({ copyText, queryClient, selectedTasks, trpc });
    setBatchReport(report);
    sel.setSelectedIds(new Set(report.failed.map((failure) => failure.id)));
    setBatchBusy(false);
  }, [copyText, queryClient, sel, selectedTasks, trpc]);

  const openFolders = useCallback(async () => {
    if (selectedTasks.length === 0) {
      return;
    }
    setBatchBusy(true);
    let ok = 0;
    const failed: HistoryBatchReport["failed"] = [];
    try {
      for (const task of selectedTasks) {
        const result = await revealTaskFolder(task.id);
        if (result.ok) {
          ok += 1;
        } else {
          failed.push({
            id: task.id,
            message: result.detail || "未能打开输出目录",
            name: task.workflowName,
          });
        }
      }
      setBatchReport({ action: "打开输出目录", failed, ok });
      sel.setSelectedIds(new Set(failed.map((failure) => failure.id)));
    } finally {
      setBatchBusy(false);
    }
  }, [sel, selectedTasks]);

  return {
    batch: {
      busy: batchBusy,
      cancelDelete,
      confirmDelete,
      copySelected,
      noteResult,
      openFolders,
      pendingDelete: pendingBatchDelete,
      removeSelected,
      report: batchReport,
    },
    selection: {
      actionableCount: selectedTasks.length,
      clear: sel.clear,
      count: sel.selectedIds.size,
      deselect: sel.deselect,
      ids: sel.selectedIds,
      isSelected: sel.isSelected,
      keepOnly: sel.keepOnly,
      selectFiltered: sel.selectFiltered,
      selectLoaded: sel.selectLoaded,
      toggle: sel.toggle,
    },
  };
}
