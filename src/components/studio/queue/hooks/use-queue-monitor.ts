"use client";

// ── 队列与运行 · 第②层（查询与动作编排）──
// 两侧数据必须一起用：/api/comfy/queue 给正在跑/已运行多久/当前节点，但排队只有两个计数；
// task.list 给逐条名称、位次依据与失败原因，却不知道谁在跑、跑了多久（库里无开始时刻）。
// 于是「还要多久」走前者、「下一条是不是我的」走后者；视图层不出现 fetch / tRPC（规范 17 §17.2）。
// 轮询成本：状态栏已挂 useComfyQueue，本视图再挂一次即每 2s 两次（服务端量小）；重复消费未修，收口方向是模块级单例订阅（COMFY_QUEUE_POLL_MS 改动会同步影响成本）。

import { useMutation } from "@tanstack/react-query";

import { useComfyQueue } from "~/components/studio/hooks/use-comfy-queue";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import { useTRPC } from "~/trpc/react";

import { useQueueMonitorActions } from "./use-queue-monitor-actions";
import { useQueueMonitorList } from "./use-queue-monitor-list";
import { useQueueMonitorRefresh } from "./use-queue-monitor-refresh";
import { useQueueAuxActions } from "./use-queue-aux-actions";
import { useQueueBatchActions } from "./use-queue-batch-actions";
/* 拆件（#6471）后契约与两个动作族各自成模块：入口原样转出，视图侧的 import
 * 路径与出口名零改动。 */
export * from "./use-queue-monitor-types";

import type { QueueMonitorController } from "./use-queue-monitor-types";

/** 队列与运行的全部逻辑。容器与视图只消费这一份 controller。 */
export function useQueueMonitor(): QueueMonitorController {
  const trpc = useTRPC();
  /* 页签隐藏时不轮询（ISSUE #4598）：disabled 期间 React Query 不发请求、
   * refetchInterval 停摆；切回当前页且数据过 staleTime 时自动补拉一次。 */
  const isTabActive = useViewTabActive();
  const queue = useComfyQueue();
  const list = useQueueMonitorList({ isTabActive, queue, trpc });
  const { refresh, refreshError, refreshingComfy } = useQueueMonitorRefresh({
    listInput: list.listInput,
    summaryQ: list.summaryQ,
  });
  const {
    action,
    cancel,
    cancelConfirm,
    closeCancelConfirm,
    confirmCancel,
    copyForReprint,
    openFolder,
    report,
    requestCancel,
    running,
  } = useQueueMonitorActions({ list, queue, refresh });

  const reorderM = useMutation(trpc.task.reorder.mutationOptions());
  const retryM = useMutation(trpc.task.retry.mutationOptions());
  const {
    batchCancel,
    batchMoveToFront,
    batchRetryFailed,
    clearSelection,
    selectAllLoaded,
    selectedFailedCount,
    selectedQueuedCount,
    selectedSet,
    setVisibleIds,
    toggleSelect,
  } = useQueueBatchActions({
    action,
    loadedRows: list.loadedRows,
    refresh,
    reorderM,
    report,
    retryM,
  });

  /* 运行中那条的详情与就地日志：只在展开运行时那条时才取 / 订阅。 */
  const {
    cancelAllBusy,
    cancelAllOpen,
    closeCancelAll,
    closeLog,
    confirmCancelAll,
    isBusy,
    moveToPosition,
    moveUp,
    openLog,
    pauseBusy,
    pauseKnown,
    paused,
    requestCancelAll,
    retry,
    runningDetail,
    runningLogStream,
    togglePause,
  } = useQueueAuxActions({
    action,
    buckets: list.buckets,
    detailQ: list.detailQ,
    expandedId: list.expandedId,
    isTabActive,
    refresh,
    reorderM,
    report,
    retryM,
    running,
    setLogRow: list.setLogRow,
    trpc,
  });

  return {
    batchCancel,
    batchMoveToFront,
    batchRetryFailed,
    clearSelection,
    online: queue.online,
    running,
    runningRows: list.buckets.running,
    runningDetail,
    runningLogs: runningLogStream.logs,
    runningSettled: runningLogStream.settled,
    queued: list.queued,
    stats: list.stats,
    recent: list.buckets.recent,
    /* 离线时 `/api/comfy/queue` 读不到、两个计数恒为 0，而列表明明排着队 ——
     * 退回「库里在跑 + 排队」的行数。 */
    waitingCount: queue.online
      ? queue.queued + queue.comfy.pending
      : list.buckets.running.length + list.queued.length,
    loading: list.listQ.isPending,
    loadingMore: list.listQ.isFetchingNextPage,
    loadMore: list.loadMore,
    hasMore: list.hasMore,
    loadedCount: list.loadedCount,
    matchedCount: list.matchedCount,
    total: list.total,
    lastSyncedAt: list.lastSyncedAt > 0 ? list.lastSyncedAt : null,
    refreshError,
    loadError: list.listQ.isError ? "读不到任务记录，后端可能刚重启" : null,
    logRow: list.logRow,
    expandedId: list.expandedId,
    toggleExpanded: list.toggleExpanded,
    detailError: list.detailQ.isError ? "读取任务详情失败" : null,
    detailLoading: list.detailQ.isFetching,
    paramRows: list.paramRows,
    isBusy,
    refresh,
    retryDetail: () => {
      void list.detailQ.refetch();
    },
    /* 后台 summary 轮询不再进 refreshing（#5158）：每轮 isFetching 抖动两次
     * 会让视图连渲两次，而「刷新中」只该由用户主动动作驱动。 */
    refreshing: refreshingComfy || list.listQ.isFetching,
    search: list.search,
    setSearch: list.setSearch,
    statusFilter: list.statusFilter,
    setStatusFilter: list.setStatusFilter,
    selectTodayFilter: list.selectTodayFilter,
    clearTodayFilter: list.clearTodayFilter,
    todayOnly: list.todayOnly,
    cancel,
    cancelConfirm,
    closeCancelConfirm,
    confirmCancel,
    requestCancel,
    openFolder,
    copyForReprint,
    moveUp,
    moveToPosition,
    retry,
    paused,
    pauseBusy,
    pauseKnown,
    togglePause,
    cancelAllOpen,
    cancelAllBusy,
    confirmCancelAll,
    requestCancelAll,
    closeCancelAll,
    openLog,
    closeLog,
    selectAllLoaded,
    selectedFailedCount,
    selectedIds: selectedSet,
    selectedQueuedCount,
    setVisibleIds,
    toggleSelect,
  };
}
