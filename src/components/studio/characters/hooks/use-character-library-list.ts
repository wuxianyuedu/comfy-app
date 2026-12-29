"use client";

/**
 * 角色库列表查询与筛选状态（`use-character-library` 的拆分件）：关键词防抖、
 * 状态 / 标签筛选、列表与工作流查询、列表项归一化与空态文案。
 */
import { useCallback, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";

import { useDebouncedValue } from "~/components/ui/use-debounced-value";
import { errorText } from "~/lib/error-message";
import { useTRPC } from "~/trpc/react";
import type { CharacterStatusFilter } from "../character-status";
import type { CharacterListItem } from "./use-character-library-types";

/** 搜索词防抖：输入框显示即时，喂给列表查询的值降频（规范 16 值侧唯一出口）。 */
const SEARCH_DEBOUNCE_MS = 250;

export function useCharacterListState() {
  const trpc = useTRPC();
  const queryClient = useQueryClient();
  const [q, setQ] = useState("");
  /* 显示即时、请求滞后：q 给输入框，debouncedQ 喂列表查询与空态。 */
  const debouncedQ = useDebouncedValue(q, SEARCH_DEBOUNCE_MS);
  const [status, setStatus] = useState<CharacterStatusFilter>("all");
  const [selectedTags, setSelectedTags] = useState<Array<string>>([]);

  const listQ = useQuery(
    trpc.characterLibrary.list.queryOptions({
      q: debouncedQ,
      status,
      tags: selectedTags,
      take: 200,
    }),
  );
  const workflowsQ = useQuery(trpc.workflow.list.queryOptions(undefined));
  const workflows = useMemo(() => workflowsQ.data?.workflows ?? [], [workflowsQ.data]);
  const invalidateList = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: trpc.characterLibrary.list.queryKey() });
  }, [queryClient, trpc]);

  const items = useMemo<Array<CharacterListItem>>(
    () =>
      (listQ.data?.items ?? []).map((row) => ({
        ...row,
        createdAt:
          row.createdAt instanceof Date ? row.createdAt.toISOString() : String(row.createdAt),
      })),
    [listQ.data],
  );

  const toggleTag = useCallback((tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag],
    );
  }, []);
  const clearTags = useCallback(() => {
    setSelectedTags([]);
  }, []);

  const empty = useMemo(() => {
    if (debouncedQ.trim() === "" && selectedTags.length === 0 && status === "all") {
      return {
        title: "角色库还是空的",
        hint: "先「预置角色」批量生成一批档案，再用「批量生图」给它们逐一立绘。",
      };
    }
    return { title: "没有匹配的角色", hint: "换个关键词、少选几个标签，或切一个状态档试试。" };
  }, [debouncedQ, selectedTags.length, status]);

  /* 生成中角色的确定性轮询判据（页签隐藏自动暂停由 useInterval 管）。 */
  const generating = (listQ.data?.statusCounts["generating"] ?? 0) > 0;

  return {
    clearTags,
    debouncedQ,
    empty,
    generating,
    invalidateList,
    items,
    listError: listQ.isError ? errorText(listQ.error, "角色库读取失败") : null,
    loading: listQ.isPending,
    q,
    selectedTags,
    setQ,
    setStatus,
    status,
    statusCounts: listQ.data?.statusCounts ?? {},
    tagFacets: listQ.data?.tagFacets ?? [],
    toggleTag,
    workflows,
    workflowsLoading: workflowsQ.isPending,
  };
}
