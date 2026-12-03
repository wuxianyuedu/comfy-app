"use client";

// 角色网格分页（#5814）：一次只渲染一页；筛选（关键词 / 状态 / 标签）变化回到第一页。
// 从 CharacterLibrary 拆出（§12.13 函数长度硬闸），只持展示状态。
import { useEffect, useMemo, useState } from "react";

import { chunkRange } from "~/lib/page-window";

export const CHARACTER_PAGE_SIZE = 60;

export function useCharacterPaging<T>(items: ReadonlyArray<T>, filterKey: unknown) {
  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, chunkRange(items.length, CHARACTER_PAGE_SIZE, page).total);
  const safePage = Math.min(page, pageCount - 1);
  const pageItems = useMemo(() => {
    const { start, end } = chunkRange(items.length, CHARACTER_PAGE_SIZE, safePage);
    return items.slice(start, end);
  }, [items, safePage]);
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- 筛选变化回到第一页（#5814）
    setPage(0);
  }, [filterKey]);
  return {
    next: () => {
      setPage((current) => Math.min(current + 1, pageCount - 1));
    },
    pageCount,
    pageItems,
    prev: () => {
      setPage((current) => Math.max(current - 1, 0));
    },
    safePage,
  };
}
