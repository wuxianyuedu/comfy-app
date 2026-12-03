"use client";

// ── 历史列表的刷新策略（#5700）──────────────────────────────────────────
// 历史查询只取终态任务，不做定时轮询；手动刷新与窗口聚焦都**只重置当前筛选
// 到第一页**（1 个请求），不再 invalidate 全部已加载页。深翻页时手动刷新会把
// 列表收回第一页 —— 这是「不重取 N 页」的代价，页面上的刷新按钮可随时再滚回来。
// 从 useHistoryList 拆出（§12.13：函数长度硬闸）。

import { useCallback, useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";

export function useHistoryRefresh(args: {
  /** 页签隐藏时查询 disabled；聚焦刷新也一并停摆。 */
  isTabActive: boolean;
  /** 当前筛选的无限查询键（reset 只重置这一份）。 */
  listKey: ReadonlyArray<unknown>;
  /** 已加载页数：只在还停在第一页时做聚焦刷新。 */
  loadedPageCount: number;
}): { refresh: () => void } {
  const { isTabActive, listKey, loadedPageCount } = args;
  const queryClient = useQueryClient();

  const refresh = useCallback(() => {
    void queryClient.resetQueries({ queryKey: listKey });
  }, [listKey, queryClient]);

  /* 窗口聚焦 / 从后台回来时补拉**最新一页**（1 个请求）。只在列表还停在第一页时
   * 触发：深翻页下 reset 会把 N 页收回第一页，静默丢弃用户的滚动上下文，不如
   * 让用户自己点刷新（那个动作是显式的）。 */
  const refreshOnFocus = useCallback(() => {
    if (!isTabActive || loadedPageCount !== 1) {
      return;
    }
    refresh();
  }, [isTabActive, loadedPageCount, refresh]);
  useEffect(() => {
    if (!isTabActive) {
      return undefined;
    }
    const onFocus = () => {
      refreshOnFocus();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        refreshOnFocus();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [isTabActive, refreshOnFocus]);

  return { refresh };
}
