"use client";

// ── 历史列表的关键词 / 项目 / 媒体 / 日期筛选（#5706）────────────────────
// 从 useHistoryList 拆出（§12.13 函数长度硬闸）：筛选状态、防抖、项目候选与
// 服务端查询入参都收在这一处；视图只消费返回的 controller 字段。

import { useCallback, useMemo, useState } from "react";
import { useInterval } from "~/components/ui/use-interval";
import { useQuery } from "@tanstack/react-query";

import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import type { useTRPC } from "~/trpc/react";

import { dateRangeStart } from "../history-list-derive";
import { HISTORY_TASK_STATUSES } from "../history-types";
import { PAGE_SIZE } from "../history-utils";
import type { FilterKey, HistoryDateRange, HistoryMediaFilter, SortKey } from "../history-types";

export type HistoryFiltersState = {
  clearFilters: () => void;
  dateRange: HistoryDateRange;
  hasActiveFilters: boolean;
  keyword: string;
  mediaFilter: HistoryMediaFilter;
  projectFilter: string;
  projects: ReadonlyArray<{ id: string; name: string }>;
  setDateRange: (range: HistoryDateRange) => void;
  setKeyword: (keyword: string) => void;
  setMediaFilter: (media: HistoryMediaFilter) => void;
  setProjectFilter: (projectId: string) => void;
};

export function useHistoryFilters(args: {
  filter: FilterKey;
  onClearFilter?: () => void;
  sort: SortKey;
  trpc: ReturnType<typeof useTRPC>;
}): {
  filters: HistoryFiltersState;
  listInput: {
    countStatus: string;
    dateFrom?: string;
    media?: "audio" | "image" | "video";
    order: SortKey;
    projectId?: string;
    q?: string;
    status: string;
    take: number;
  };
} {
  const { filter, onClearFilter, sort, trpc } = args;
  const [keyword, setKeyword] = useState("");
  const debouncedKeyword = useDebouncedValue(keyword, 250);
  const [projectFilter, setProjectFilter] = useState("");
  const [mediaFilter, setMediaFilter] = useState<HistoryMediaFilter>("all");
  const [dateRange, setDateRange] = useState<HistoryDateRange>("all");
  // “今天/本周/本月”的边界要随跨日更新，否则应用跨零点后仍按昨天算。
  const [dayKey, setDayKey] = useState(() => new Date().toDateString());
  useInterval(
    () => {
      const next = new Date().toDateString();
      setDayKey((prev) => (prev === next ? prev : next));
    },
    { immediate: false, ms: 60_000 },
  );
  const dateFrom = useMemo(() => {
    // dayKey 仅作午夜刷新触发器：dateRangeStart 内部读取当前时间。
    void dayKey;
    return dateRangeStart(dateRange);
  }, [dateRange, dayKey]);

  /* 项目筛选候选：读服务端项目表（只取 id/name；5 分钟陈旧窗口）。 */
  const projectsQ = useQuery(
    trpc.project.list.queryOptions(undefined, { staleTime: 5 * 60 * 1000 }),
  );
  const projects = useMemo(
    () => (projectsQ.data?.items ?? []).map((project) => ({ id: project.id, name: project.name })),
    [projectsQ.data],
  );

  const listInput = useMemo(
    () => ({
      take: PAGE_SIZE,
      status:
        filter === "ALL" ? HISTORY_TASK_STATUSES : filter === "FAILED" ? "FAILED,TIMEOUT" : filter,
      countStatus: HISTORY_TASK_STATUSES,
      order: sort,
      ...(projectFilter === "" ? {} : { projectId: projectFilter }),
      ...(mediaFilter === "all" ? {} : { media: mediaFilter }),
      ...(debouncedKeyword.trim() === "" ? {} : { q: debouncedKeyword.trim() }),
      ...(dateFrom === null ? {} : { dateFrom }),
    }),
    [dateFrom, debouncedKeyword, filter, mediaFilter, projectFilter, sort],
  );

  const hasActiveFilters =
    filter !== "ALL" ||
    keyword.trim() !== "" ||
    projectFilter !== "" ||
    mediaFilter !== "all" ||
    dateRange !== "all";
  const clearFilters = useCallback(() => {
    setKeyword("");
    setProjectFilter("");
    setMediaFilter("all");
    setDateRange("all");
    onClearFilter?.();
  }, [onClearFilter]);

  return {
    filters: {
      clearFilters,
      dateRange,
      hasActiveFilters,
      keyword,
      mediaFilter,
      projectFilter,
      projects,
      setDateRange,
      setKeyword,
      setMediaFilter,
      setProjectFilter,
    },
    listInput,
  };
}
