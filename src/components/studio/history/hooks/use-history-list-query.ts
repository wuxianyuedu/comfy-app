"use client";

// ── 历史列表的查询与派生（筛选 / 排序 / 分页 / 计数 / 空态）────────────────
// 从 useHistoryList 拆出：列表无限查询、刷新策略与列表派生都在这里，
// 详情与行级动作由各自的子 hook 持有。

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";

import type { useTRPC } from "~/trpc/react";

import {
  countByStatus,
  emptyStateText,
  filterTasks,
  groupByDate,
  paginateGroups,
} from "../history-list-derive";
import { FILTERS, type FilterKey, type SortKey } from "../history-types";
import { useSimulatedProgress } from "../history-utils";
import { useStableHistoryTasks } from "./use-stable-history-tasks";
import { useHistoryRefresh } from "./use-history-refresh";
import { useHistoryFilters } from "./use-history-filters";

export function useHistoryListQuery(args: {
  isTabActive: boolean;
  trpc: ReturnType<typeof useTRPC>;
}) {
  const { isTabActive, trpc } = args;
  const [filter, setFilter] = useState<FilterKey>("ALL");
  const [sort, setSort] = useState<SortKey>("newest");
  /* 关键词 / 项目 / 媒体 / 日期收在 useHistoryFilters：状态、防抖、
   * 项目候选与查询入参同一处；listInput 供无限查询键与缓存改写共用。 */
  const { filters, listInput } = useHistoryFilters({
    filter,
    onClearFilter: () => {
      setFilter("ALL");
    },
    sort,
    trpc,
  });
  const listKey = trpc.task.list.infiniteQueryKey(listInput);
  const tasksQ = useInfiniteQuery(
    trpc.task.list.infiniteQueryOptions(listInput, {
      getNextPageParam: (lastPage) => {
        if (!lastPage.hasMore) {
          return undefined;
        }
        /* cursor 是扫描前沿：media 过滤时不能按命中数推进，否则重扫。 */
        return lastPage.nextScanCursor;
      },
      /* 首屏仍会拉一页；之后再启用（切回页签）不自动重取已加载的 N 页。
       * staleTime 置无穷：历史是终态只读列表，所有自动重取（切页签 / 重连 /
       * 聚焦）都应由本 hook 的 1 页刷新接管，而不是 TanStack 默认的全页重取。 */
      enabled: isTabActive,
      // 筛选/排序/搜索切换时保留旧数据，避免整页骨架闪烁。
      placeholderData: keepPreviousData,
      refetchOnMount: false,
      refetchOnReconnect: false,
      refetchOnWindowFocus: false,
      staleTime: Number.POSITIVE_INFINITY,
    }),
  );
  const hasMore = tasksQ.data?.pages.at(-1)?.hasMore ?? false;
  const loadedPageCount = tasksQ.data?.pages.length ?? 0;
  /* 终态任务总数（服务端随页回带，各页同值）：历史页「已加载 X / 总数 Y」的 Y。
   * 一页都没拉到（加载中）时为 null。媒体筛选的判据在应用层（扩展名 / 媒体元
   * 数据），SQL 计数复刻不出来 —— 带媒体筛选时服务端 total 是「SQL 口径」的
   * 行数、不是媒体命中数，界面退回「已加载」口径，不拿一个对不上的总数充数。 */
  const serverTotal = tasksQ.data?.pages.at(-1)?.total ?? null;
  const total = filters.mediaFilter === "all" ? serverTotal : null;
  /* 各页并集（按 id 去重、保持「新到旧」的页序）：渲染期从查询结果派生，
   * 不在 effect 里 setState（规范 8.6 / 2.4）；刷新内容不变时沿用旧引用，
   * 否则 100 张已 memo 的卡片会跟着新数组一起失效。 */
  const tasks = useStableHistoryTasks(tasksQ.data?.pages);
  const loading = tasksQ.isLoading;
  const progressMap = useSimulatedProgress(tasks);
  /* 读取失败 ≠ 没有记录：失败态的派生与重试出口在
     `use-history-list-error-state`；刷新策略在 `useHistoryRefresh`。 */
  const { refresh } = useHistoryRefresh({ isTabActive, listKey, loadedPageCount });

  /* 排序已在服务端完成（ORDER BY 与 cursor 同一顺序）；这里只做状态
   * 过滤兜底，不再对已加载行二次排序 —— 否则跨页会重排已可见卡片、日期分组
   * 与滚动锚点跟着跳。 */
  const filtered = useMemo(() => filterTasks(tasks, filter), [tasks, filter]);

  /* 状态枚上的计数用服务端的 GROUP BY（真实总数，不是「已拉取的行」的计数，
   * 历史有多少就显示多少）；首页未到时退回已拉取行的计数。
   * ALL = 终态任务总数。媒体筛选的判据在应用层、不进 SQL 计数 —— 此时服务端
   * 那组数与本屏能看到的行对不上（会出现「全部 0、已完成 13、下面却有卡片」），
   * 整组退回已加载口径，四枚角标与列表同一份事实。 */
  const serverStatusCounts = tasksQ.data?.pages.at(-1)?.statusCounts ?? null;
  const counts = useMemo<Record<string, number>>(() => {
    if (filters.mediaFilter !== "all") {
      return countByStatus(tasks);
    }
    const base = serverStatusCounts ?? countByStatus(tasks);
    return { ALL: total ?? base["ALL"] ?? 0, ...base };
  }, [filters.mediaFilter, serverStatusCounts, tasks, total]);
  /* 已拉取的行全部可见（分页走服务端 cursor）；「还有没有下一页」由
   * 服务端的 hasMore 回答——media 过滤的 400 行截断也因此对调用方可见。 */
  const { visibleGroups, visibleTotal } = useMemo(
    () => paginateGroups(groupByDate(filtered), tasks.length),
    [filtered, tasks],
  );
  const canLoadMore = hasMore;
  const empty = useMemo(() => {
    /* 有关键词 / 项目 / 媒体 / 日期（或状态）筛选时，「一条都没有」与
     * 「当前条件下没有」是两件事：后者要指回筛选本身，而不是让用户去
     * 创作台生成内容。 */
    if (filters.hasActiveFilters) {
      return {
        hint: "调整筛选条件，或清除筛选查看全部任务。",
        title: "没有匹配的任务",
      };
    }
    const label = FILTERS.find((f) => f.key === filter)?.label ?? "";
    return emptyStateText(filter, label);
  }, [filter, filters.hasActiveFilters]);

  const switchFilter = useCallback((filterKey: FilterKey) => {
    setFilter(filterKey);
  }, []);
  const loadMore = useCallback(() => {
    if (!hasMore) {
      return;
    }
    void tasksQ.fetchNextPage();
  }, [hasMore, tasksQ]);

  return {
    switchFilter,
    loadMore,
    filter,
    sort,
    setSort,
    filters,
    listInput,
    listKey,
    tasksQ,
    tasks,
    loading,
    progressMap,
    refresh,
    filtered,
    counts,
    visibleGroups,
    visibleTotal,
    total,
    canLoadMore,
    empty,
  };
}
