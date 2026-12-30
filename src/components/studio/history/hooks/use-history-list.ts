"use client";

// ── 历史记录列表：逻辑层（规范 17 §17.2 第②层）──────────────────────────────
// 承载查询、筛选/排序/分页、详情弹层开关、取消/删除/重试三个动作。
// HistoryList 视图只消费本 hook 返回的 controller，不再自己发请求。

import { useCallback, useEffect, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";

import type { ActionReport } from "~/lib/async/async-action";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import { useToast } from "../../panels/ToastProvider";
import { useTRPC } from "~/trpc/react";

import type { ModelTestRetryPayload } from "../history-detail-derive";
import { useHistoryListDetail } from "./use-history-list-detail";
import { useHistoryListQuery } from "./use-history-list-query";
import { useHistoryListRowActions } from "./use-history-list-row-actions";
import { useHistorySelection } from "./use-history-selection";
import { useHistoryListTaskActions } from "./use-history-list-task-actions";
import type { HistoryListController } from "./use-history-list-parts";

export type { HistoryListController };

/**
 * 历史记录列表的全部逻辑。「打开详情」只有列表行一个入口（HistoryList 每行挂 openDetail）。
 * 此前还订阅过一个 open-task 事件、注释称 VideoQueueModal 会派发，而派发方早已搬走 ——
 * 无触发源的监听器不报错，只误导后来者以为别处能打开详情；tests/app-event-pairing.test.ts 现在拦得住只剩一端的通道。
 */
export function useHistoryList(args: {
  /** 「重试」折好载荷后的落点（#4841）：工作区把载荷带到「测试模型」页预填
   *  并切页签。由 HistoryList 的 props 注入（工作区 → 页签栈 → 历史视图）。 */
  onReprintToModelTest: (payload: ModelTestRetryPayload) => void;
}): HistoryListController {
  const { onReprintToModelTest } = args;
  const trpc = useTRPC();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isTabActive = useViewTabActive();
  const query = useHistoryListQuery({ isTabActive, trpc });
  const detail = useHistoryListDetail({ listQuery: query.tasksQ, trpc });

  /* 反馈通道：成功 info、失败 error，文案统一走 ~/lib/async/async-action 的 errorMessage。 */
  const report: ActionReport = useCallback(
    (kind, message) => (kind === "ok" ? toast.info(message) : toast.error(message)),
    [toast],
  );

  const deselectRef = useRef<(id: string) => void>(() => undefined);
  const taskActions = useHistoryListTaskActions({
    detailId: detail.detailId,
    listInput: query.listInput,
    onDeleted: (id) => {
      deselectRef.current(id);
    },
    onReprintToModelTest,
    queryClient,
    refresh: query.refresh,
    report,
    setDetailId: detail.setDetailId,
    trpc,
  });
  const rowActions = useHistoryListRowActions({ queryClient, report, trpc });

  /* 多选与批量（#5704）收在 useHistorySelection：只编排既有单条出口。 */
  const { batch, selection } = useHistorySelection({
    copyText: rowActions.copyText,
    deleteTask: taskActions.deleteTask,
    detailId: detail.detailId,
    filtered: query.filtered,
    listInput: query.listInput,
    queryClient,
    setDetailId: detail.setDetailId,
    tasks: query.tasks,
    trpc,
  });
  useEffect(() => {
    deselectRef.current = (id: string) => {
      selection.deselect([id]);
    };
  }, [selection]);

  return {
    tasks: query.tasks,
    loading: query.loading,
    filter: query.filter,
    sort: query.sort,
    counts: query.counts,
    visibleGroups: query.visibleGroups,
    visibleTotal: query.visibleTotal,
    filteredCount: query.filtered.length,
    total: query.total,
    loadingMore: query.tasksQ.isFetchingNextPage,
    canLoadMore: query.canLoadMore,
    empty: query.empty,
    /* 失败档（#5697）：失败 ≠ 没有记录。 */
    listError: detail.listError,
    listUnreachable: detail.listUnreachable,
    hasLoadedTasks: detail.hasLoadedTasks,
    retryList: detail.retryList,
    detailError: detail.detailError,
    detailMissing: detail.detailMissing,
    retryDetail: detail.retryDetail,
    progressMap: query.progressMap,
    retryingId: taskActions.retryingId,
    isRetrying: taskActions.isRetrying,
    isRowBusy: rowActions.isRowBusy,
    batch,
    selection,
    logTarget: taskActions.logTarget,
    detailId: detail.detailId,
    detail: detail.detail,
    detailLoading: detail.detailLoading,
    workflowIO: detail.workflowIO,
    modeContracts: detail.modeContracts,
    ...query.filters,
    setSort: query.setSort,
    switchFilter: query.switchFilter,
    loadMore: query.loadMore,
    refresh: query.refresh,
    openDetail: detail.openDetail,
    closeDetail: detail.closeDetail,
    openLog: taskActions.openLog,
    closeLog: taskActions.closeLog,
    openFolder: rowActions.openFolder,
    copyForReprint: rowActions.copyForReprint,
    cancel: taskActions.cancel,
    remove: taskActions.remove,
    removeTarget: taskActions.removeTarget,
    confirmRemove: taskActions.confirmRemove,
    cancelRemove: taskActions.cancelRemove,
    retry: taskActions.retry,
  };
}
