"use client";

// ── 队列与运行 · 第②层（查询与动作编排）──
// 两侧数据必须一起用：/api/comfy/queue 给正在跑/已运行多久/当前节点，但排队只有两个计数；
// task.list 给逐条名称、位次依据与失败原因，却不知道谁在跑、跑了多久（库里无开始时刻）。
// 于是「还要多久」走前者、「下一条是不是我的」走后者；视图层不出现 fetch / tRPC（规范 17 §17.2）。
// 轮询成本：状态栏已挂 useComfyQueue，本视图再挂一次即每 2s 两次（服务端量小）；重复消费未修，收口方向是模块级单例订阅（COMFY_QUEUE_POLL_MS 改动会同步影响成本）。

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { useQueueSummary } from "./use-queue-summary";
import { useComfyQueue } from "~/components/studio/hooks/use-comfy-queue";
import { useCopyResult } from "~/components/ui/use-copy-feedback";
import { useItemAction } from "~/components/ui/use-item-action";
import { useViewTabActive } from "~/components/ui/view-tab-active";
import { runAsyncAction, type ActionReport } from "~/lib/async-action";
import { revealTaskFolder } from "~/lib/history-detail-actions";
import { refreshComfyQueue } from "~/lib/comfy/comfy-queue-store";
import { formatSampleRateText, formatStepsText } from "~/lib/progress";
import { cancelTask } from "~/lib/task-cancel-client";
import { useTRPC, useTRPCClient } from "~/trpc/react";

import { useToast } from "../../ToastProvider";
import type { QueueTaskLogTarget } from "../QueueTaskLogModal";
import {
  bucketQueueRows,
  estimateRemainingMs,
  queuedWithPosition,
  queueStats,
  searchQueueRows,
  remainingText,
  reprintText,
  runningElapsedText,
  type QueueRow,
  type QueueStatusFilter,
} from "../queue-monitor-config";
import { queueTaskParamRows } from "../queue-task-params";

import { useQueueAuxActions } from "./use-queue-aux-actions";
import { useQueueBatchActions } from "./use-queue-batch-actions";
/* 拆件（#6471）后契约与两个动作族各自成模块：入口原样转出，视图侧的 import
 * 路径与出口名零改动。 */
export * from "./use-queue-monitor-types";

import { QUEUE_PAGE_SIZE, QUEUE_STATUS_QUERY } from "./use-queue-monitor-types";

import type { QueueMonitorController, RunningCardView } from "./use-queue-monitor-types";

/** 队列与运行的全部逻辑。容器与视图只消费这一份 controller。 */
export function useQueueMonitor(): QueueMonitorController {
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const queryClient = useQueryClient();
  const toast = useToast();
  const queue = useComfyQueue();
  const copyText = useCopyResult();
  /* 日志弹窗的目标行：openLog 那一刻的快照（不是从 listQ 派生）——否则每 2s
   * 一次的轮询都会换掉对象身份，弹窗会被误重挂、SSE 反复重订。 */
  const [logRow, setLogRow] = useState<QueueTaskLogTarget | null>(null);
  /* 展开看输入参数的那条（ISSUE #5019）：展开才拉 task.detail（enabled 门控），
   * 参数行由纯派生 queueTaskParamRows 算出。 */
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const detailQ = useQuery(
    trpc.task.detail.queryOptions(
      { id: expandedId ?? "" },
      { enabled: expandedId !== null && expandedId !== "" },
    ),
  );
  const paramRows = useMemo(
    () => (detailQ.data === undefined ? [] : queueTaskParamRows(detailQ.data)),
    [detailQ.data],
  );
  const toggleExpanded = useCallback((id: string) => {
    setExpandedId((current) => (current === id ? null : id));
  }, []);

  /* 页签隐藏时不轮询（ISSUE #4598）：disabled 期间 React Query 不发请求、
   * refetchInterval 停摆；切回当前页且数据过 staleTime 时自动补拉一次。 */
  const isTabActive = useViewTabActive();
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilterState] = useState<QueueStatusFilter>("all");
  /* 今日范围与状态筛选是两个维度（#5913）：顶部状态 chips 只切状态、清掉今日；
   * 「今日完成 / 失败」卡同时置状态 + 仅今日，列表查询用同一个 dateFrom。 */
  const [todayOnly, setTodayOnly] = useState(false);
  const setStatusFilter = useCallback((value: QueueStatusFilter) => {
    setStatusFilterState(value);
    setTodayOnly(false);
  }, []);
  const selectTodayFilter = useCallback(
    (filter: "succeeded" | "failed") => {
      /* 再点同一张今日卡 = 退出今日范围（状态保留）；「全部」/ 顶部 chips
       * 也会清掉范围，三条出口同一个语义。 */
      if (todayOnly && statusFilter === filter) {
        setTodayOnly(false);
        return;
      }
      setStatusFilterState(filter);
      setTodayOnly(true);
    },
    [statusFilter, todayOnly],
  );
  const clearTodayFilter = useCallback(() => {
    setTodayOnly(false);
  }, []);
  const [refreshingComfy, setRefreshingComfy] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  /* 今天零点 + 统计查询 + 去重那一段整块在 `use-queue-summary`（函数长度硬闸 400 行）。 */
  const { summaryQ, todayStart, todayStartIso } = useQueueSummary(isTabActive);

  /* offset 分页不能随队列增删反复重取全部页：cursor 会相对新队首漂移，
   * 已加载条目被跳过或重复。任务列表只在翻页与手动整表刷新时取数；
   * 实时运行与全局计数仍分别由 ComfyUI store 和 summary 轮询。 */
  const listInput = useMemo(
    () => ({
      take: QUEUE_PAGE_SIZE,
      status: QUEUE_STATUS_QUERY[statusFilter],
      ...(todayOnly ? { dateFrom: todayStartIso } : {}),
    }),
    [statusFilter, todayOnly, todayStartIso],
  );
  const listQ = useInfiniteQuery(
    trpc.task.list.infiniteQueryOptions(listInput, {
      getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextScanCursor : undefined),
      enabled: isTabActive,
    }),
  );
  const loadedRows = useMemo(() => {
    const byId = new Map<string, QueueRow>();
    for (const page of listQ.data?.pages ?? []) {
      for (const row of page.tasks) {
        byId.set(row.id, row);
      }
    }
    return [...byId.values()];
  }, [listQ.data?.pages]);
  const rows = useMemo(() => searchQueueRows(loadedRows, search), [loadedRows, search]);
  const buckets = useMemo(() => bucketQueueRows(rows), [rows]);
  const queued = useMemo(
    () => queuedWithPosition(buckets.queued, Number.MAX_SAFE_INTEGER),
    [buckets.queued],
  );
  const fallbackStats = useMemo(() => queueStats(buckets, todayStart), [buckets, todayStart]);
  const stats = summaryQ.data ?? fallbackStats;
  const lastPage = listQ.data?.pages.at(-1);
  const hasMore = lastPage?.hasMore ?? false;
  const total = lastPage?.total ?? null;
  const loadedCount = loadedRows.length;
  const matchedCount = rows.length;
  const lastSyncedAt = Math.max(queue.syncedAt ?? 0, listQ.dataUpdatedAt, summaryQ.dataUpdatedAt);

  /* 「同一条不能重复点」与忙标记的落 / 清走全库唯一出口（规范 16 §16.2.4.40）。
   * 传键集合是为了收敛生命周期：条目从列表里消失后忙标记随之丢掉，否则
   * `anyBusy` 会被一个指向不存在条目的标记永久占住。 */
  const visibleIds = useMemo(
    () => [
      ...buckets.running.map((row) => row.id),
      ...queued.map((entry) => entry.row.id),
      ...buckets.recent.map((row) => row.id),
    ],
    [buckets.running, buckets.recent, queued],
  );
  const action = useItemAction(visibleIds);
  const report = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
    [toast],
  );
  const refresh = useCallback(
    (showFeedback = false) => {
      setRefreshingComfy(true);
      setRefreshError(null);
      const listKey = trpc.task.list.infiniteQueryKey(listInput);
      const firstPageKey = [...listKey, "manual-refresh"];
      const listRefresh = (async () => {
        try {
          const firstPage = await queryClient.fetchQuery({
            queryFn: ({ signal }) => trpcClient.task.list.query(listInput, { signal }),
            queryKey: firstPageKey,
          });
          queryClient.setQueryData(listKey, { pageParams: [0], pages: [firstPage] });
          return true;
        } catch {
          return false;
        } finally {
          queryClient.removeQueries({ queryKey: firstPageKey });
        }
      })();
      const tasksRefresh = Promise.all([listRefresh, summaryQ.refetch()]);
      const comfyRefresh = refreshComfyQueue().then(
        () => true,
        () => false,
      );
      void (async () => {
        try {
          const [listOk, summaryResult] = await tasksRefresh;
          const comfyOk = await comfyRefresh;
          if (!listOk || summaryResult.isError || !comfyOk) {
            throw new Error("部分真相源未同步");
          }
          if (showFeedback) {
            toast.info("队列已同步");
          }
        } catch {
          if (showFeedback) {
            const message = "刷新失败：任务记录或 ComfyUI 真值未完整同步，请稍后重试";
            setRefreshError(message);
            toast.error(message);
          }
        } finally {
          setRefreshingComfy(false);
        }
      })();
    },
    [listInput, queryClient, summaryQ, toast, trpc, trpcClient],
  );
  const loadMore = useCallback(() => {
    if (hasMore && !listQ.isFetchingNextPage) {
      void listQ.fetchNextPage();
    }
  }, [hasMore, listQ]);
  const running = useMemo<RunningCardView | null>(() => {
    const task = queue.running;
    if (task === null) {
      return null;
    }
    const remainingMs = estimateRemainingMs(queue.elapsedMs ?? 0, task.progress);
    return {
      id: task.taskId,
      workflowName: task.workflowName ?? "（未知工作流）",
      modelText: task.model ?? "未能从本次工作流里识别",
      nodeText: task.nodeType ?? "尚未回报节点",
      elapsedText: runningElapsedText(queue.elapsedMs),
      remainingMs,
      remainingText: remainingText(remainingMs),
      progressPct: task.progress,
      progressValue: task.progressValue,
      startedAt: task.startedAt,
      stepsText: formatStepsText(task.progressValue, task.progressMax) ?? "—",
      rateText: formatSampleRateText(task.progressValue, queue.elapsedMs) ?? "—",
    };
  }, [queue.elapsedMs, queue.running]);
  const [cancelConfirm, setCancelConfirm] = useState<{
    id: string;
    label: string;
    status: string;
  } | null>(null);
  const requestCancel = useCallback((id: string, label: string, status: string) => {
    setCancelConfirm({ id, label, status });
  }, []);
  const closeCancelConfirm = useCallback(() => {
    setCancelConfirm(null);
  }, []);
  const confirmCancel = useCallback(async () => {
    const target = cancelConfirm;
    if (!target) {
      return;
    }
    setCancelConfirm(null);
    await action.run(target.id, async () => {
      await runAsyncAction(() => cancelTask(target.id), {
        report,
        failureText: `取消「${target.label}」失败，请稍后重试`,
        successText: "已发送取消请求",
      });
      refresh();
    });
  }, [action, cancelConfirm, refresh, report]);
  const reorderM = useMutation(trpc.task.reorder.mutationOptions());
  const retryM = useMutation(trpc.task.retry.mutationOptions());
  const {
    batchCancel,
    batchMoveToFront,
    batchRetryFailed,
    clearSelection,
    selectAllLoaded,
    selectedSet,
    toggleSelect,
  } = useQueueBatchActions({ action, loadedRows, refresh, reorderM, report, retryM });
  const cancel = useCallback(
    (id: string, label: string, status = "QUEUED") => {
      requestCancel(id, label, status);
    },
    [requestCancel],
  );
  const openFolder = useCallback(
    async (row: QueueRow) => {
      await action.run(row.id, async () => {
        /* 成败与文案都由 `revealTaskFolder` 的 `{ ok, detail }` 表达：detail 是
         * 服务端探出来的结论（「已在文件管理器里定位：<路径>」/「该任务尚未生成
         * 文件目录」），调用处不该再抄一遍 —— 此前这里只读 `opened`、把
         * `comfyappUrl` 丢掉，于是报的是一句与事实无关的成功。 */
        const result = await revealTaskFolder(row.id);
        await runAsyncAction(() => Promise.resolve(result), {
          report,
          failureText: "未能打开输出目录，可在任务详情里复制文件路径",
        });
      });
    },
    [action, report],
  );

  const copyForReprint = useCallback(
    async (row: QueueRow) => {
      await action.run(row.id, async () => {
        /* 成败由复制出口的返回值表达（它不抛）：让「复制失败」走失败分支，
         * 而不是被 try 当成成功。 */
        const copied = await copyText(reprintText(row));
        await runAsyncAction(() => Promise.resolve(copied), {
          report,
          failureText: "复制失败，请检查是否允许访问剪贴板",
          successText: "后端没有重试接口，已复制本次提交内容 —— 回画布改完参数再投一次",
        });
      });
    },
    [action, copyText, report],
  );

  /* ===== 以下为并行开发线合入的整表动作 / 就地详情（master 侧能力）===== */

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
    paused,
    requestCancelAll,
    retry,
    runningDetail,
    runningLogStream,
    togglePause,
  } = useQueueAuxActions({
    action,
    buckets,
    detailQ,
    expandedId,
    isTabActive,
    refresh,
    reorderM,
    report,
    retryM,
    running,
    setLogRow,
    trpc,
  });
  return {
    batchCancel,
    batchMoveToFront,
    batchRetryFailed,
    clearSelection,
    online: queue.online,
    running,
    runningRows: buckets.running,
    runningDetail,
    runningLogs: runningLogStream.logs,
    runningSettled: runningLogStream.settled,
    queued,
    stats,
    recent: buckets.recent,
    /* 离线时 `/api/comfy/queue` 读不到、两个计数恒为 0，而列表明明排着队 ——
     * 退回「库里在跑 + 排队」的行数。 */
    waitingCount: queue.online
      ? queue.queued + queue.comfy.pending
      : buckets.running.length + queued.length,
    loading: listQ.isPending,
    loadingMore: listQ.isFetchingNextPage,
    loadMore,
    hasMore,
    loadedCount,
    matchedCount,
    total,
    lastSyncedAt: lastSyncedAt > 0 ? lastSyncedAt : null,
    refreshError,
    loadError: listQ.isError ? "读不到任务记录，后端可能刚重启" : null,
    logRow,
    expandedId,
    toggleExpanded,
    detailLoading: detailQ.isFetching,
    paramRows,
    isBusy,
    refresh,
    /* 后台 summary 轮询不再进 refreshing（#5158）：每轮 isFetching 抖动两次
     * 会让视图连渲两次，而「刷新中」只该由用户主动动作驱动。 */
    refreshing: refreshingComfy || listQ.isFetching,
    search,
    setSearch,
    statusFilter,
    setStatusFilter,
    selectTodayFilter,
    clearTodayFilter,
    todayOnly,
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
    togglePause,
    cancelAllOpen,
    cancelAllBusy,
    confirmCancelAll,
    requestCancelAll,
    closeCancelAll,
    openLog,
    closeLog,
    selectAllLoaded,
    selectedIds: selectedSet,
    toggleSelect,
  };
}
