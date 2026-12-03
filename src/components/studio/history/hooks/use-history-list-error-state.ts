"use client";

/**
 * 历史列表 / 详情**读取失败**的状态（ISSUE #5697）：一个薄 hook，只做接线 ——
 * 派生在纯函数 {@link deriveHistoryErrorState}，两个「重试」出口在这里。
 *
 * 为什么单独成一处（而不是写在 `use-history-list` 里）：那一支 hook 本来就够长了，
 * 再往里塞失败态的推导会把「函数长度硬闸（>400 行）」顶穿（这一轮 CI 就是这么红的一次）。
 * 按职责切出去，主 hook 只留一行调用。
 *
 * 这一层要回答的是三件事：
 *   · **失败 ≠ 没有记录**：此前失败与空记录落进同一分支（`filteredCount === 0` ⇒
 *     「暂无任务记录」），用户分不清「没生成过」与「没读到」；
 *   · **失败 ≠ 不存在**：详情此前两者共用一句「未找到任务。」—— 请求失败也被说成
 *     「这条任务没了」，用户以为记录被删了；
 *   · **失败是不是「服务不可达」**：那一档的出口要指向「去 ComfyUI 页」（启动与运行
 *     状态都在那里），而不是让用户反复点重试。判据走 `~/lib/error-message` 的
 *     `isNetworkError`，与那里的网络层翻译共用一份词表。
 */
import { useCallback } from "react";

import { deriveHistoryErrorState, type HistoryErrorState } from "./use-history-list-errors";

/** 两个查询的最小形状（只要失败态与重试要用的那几项）。 */
type ErrorQueryLike = {
  /** 查询的错误对象（没失败时为 null / undefined）。 */
  error: unknown;
  /** 查询失败了吗。 */
  isError: boolean;
  /** 重新拉一次（列表是无限查询 ⇒ 重拉所有已加载页）。 */
  refetch: () => unknown;
};

export type HistoryListErrorState = HistoryErrorState & {
  /** 已经读到过数据吗（刷新失败时为 true ⇒ 走「保留旧数据 + 轻提示」那一档）。 */
  hasLoadedTasks: boolean;
  /** 重试读取详情（失败态的出口）。 */
  retryDetail: () => void;
  /** 重试读取列表（失败态的出口 —— 重新读一次，筛选与已加载页都不丢）。 */
  retryList: () => void;
};

/** 由两个查询的成败事实派生失败态，并给出两个重试出口。 */
export function useHistoryListErrorState(args: {
  detailQuery: ErrorQueryLike;
  listQuery: ErrorQueryLike & { data: unknown };
}): HistoryListErrorState {
  const { detailQuery, listQuery } = args;
  const state = deriveHistoryErrorState({
    detailError: detailQuery.error,
    detailFailed: detailQuery.isError,
    listError: listQuery.error,
    listFailed: listQuery.isError,
  });
  const retryList = useCallback(() => {
    void listQuery.refetch();
  }, [listQuery]);
  const retryDetail = useCallback(() => {
    void detailQuery.refetch();
  }, [detailQuery]);
  return {
    ...state,
    hasLoadedTasks: listQuery.data !== undefined,
    retryDetail,
    retryList,
  };
}
