"use client";

// 队列与运行 · 列表与筛选（`useQueueMonitor` 的拆件）：
// 搜索 / 状态 / 今日范围三组筛选态、分页列表查询，以及从列表派生的行分组、
// 统计回退与展开详情 —— 查询与派生留在同一处，视图只消费一份结论。

import { useCallback, useMemo, useState } from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import type { useComfyQueue } from "~/components/studio/hooks/use-comfy-queue";
import type { useTRPC } from "~/trpc/react";

import type { QueueTaskLogTarget } from "../QueueTaskLogModal";
import {
  bucketQueueRows,
  queuedWithPosition,
  queueStats,
  searchQueueRows,
  type QueueRow,
  type QueueStatusFilter,
} from "../queue-monitor-config";
import { queueTaskParamRows } from "../queue-task-params";
import { useQueueSummary } from "./use-queue-summary";
import { QUEUE_PAGE_SIZE, QUEUE_STATUS_QUERY } from "./use-queue-monitor-types";

export function useQueueMonitorList({
  isTabActive,
  queue,
  trpc,
}: {
  isTabActive: boolean;
  queue: ReturnType<typeof useComfyQueue>;
  trpc: ReturnType<typeof useTRPC>;
}) {
  /* 日志弹窗的目标行：openLog 那一刻的快照（不是从 listQ 派生）——否则每 2s
   * 一次的轮询都会换掉对象身份，弹窗会被误重挂、SSE 反复重订。 */
  const [logRow, setLogRow] = useState<QueueTaskLogTarget | null>(null);
  /* 展开看输入参数的那条：展开才拉 task.detail（enabled 门控），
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

  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilterState] = useState<QueueStatusFilter>("all");
  /* 今日范围与状态筛选是两个维度：顶部状态 chips 只切状态、清掉今日；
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

  /* 今天零点 + 统计查询 + 去重那一段整块在 `use-queue-summary`。 */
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

  const loadMore = useCallback(() => {
    if (hasMore && !listQ.isFetchingNextPage) {
      void listQ.fetchNextPage();
    }
  }, [hasMore, listQ]);

  return {
    buckets,
    clearTodayFilter,
    detailQ,
    expandedId,
    hasMore,
    lastSyncedAt,
    listInput,
    listQ,
    loadedCount,
    loadedRows,
    loadMore,
    logRow,
    matchedCount,
    paramRows,
    queued,
    search,
    selectTodayFilter,
    setLogRow,
    setSearch,
    setStatusFilter,
    stats,
    statusFilter,
    summaryQ,
    todayOnly,
    toggleExpanded,
    total,
  };
}
