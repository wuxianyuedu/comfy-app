"use client";

/**
 * `use-queue-summary.ts` — 队列统计那一格的取数（`useQueueMonitor` 的拆件）。
 *
 * 从 `use-queue-monitor.ts` 抽出来是为了守住「函数体 ≤400 行」硬闸（规范 §12.13，
 * `check-function-length`）—— 不是新机制，只是把「今天零点 → 统计查询 → 去重 →
 * 给调用方一个稳定的 stats 引用」这一段整块搬走。
 *
 * 两条 React Compiler 口径（ISSUE #6444 清账批）在这里落地：
 *   ① `todayStart` 挂载时 `useState` 取一次（渲染期不许 `new Date()`）；
 *   ② 统计对象的去重缓存按实例分桶放在**模块级 WeakMap**：`select` 由 useQuery 在渲染期
 *      调用，只读不写；写入放 `useEffect`。同一份理由见 `use-stable-history-tasks`。
 */
import { useCallback, useEffect, useState } from "react";

import { useQuery } from "@tanstack/react-query";

import { COMFY_QUEUE_POLL_MS } from "~/components/studio/hooks/use-comfy-queue";
import { useInterval } from "~/components/ui/use-interval";
import { useTRPC } from "~/trpc/react";

import { type QueueStats, sameStats } from "../queue-monitor-config";

/** 统计对象按内容去重的缓存（按 hook 实例的令牌分桶）。 */
const statsCache = new WeakMap<object, QueueStats>();

/**
 * @param isTabActive 页签可见性：不可见时停轮询。
 */
export function useQueueSummary(isTabActive: boolean) {
  const trpc = useTRPC();
  const [todayStart, setTodayStart] = useState(() => {
    const midnight = new Date();
    midnight.setHours(0, 0, 0, 0);
    return midnight;
  });
  // 跨零点后“今天”边界要前移，否则统计/仅看今日会停在昨天口径。
  useInterval(
    () => {
      const midnight = new Date();
      midnight.setHours(0, 0, 0, 0);
      setTodayStart((prev) => (prev.getTime() === midnight.getTime() ? prev : midnight));
    },
    { immediate: false, ms: 60_000 },
  );
  /* 字符串进 memo 依赖：Date 每渲染都是新引用，同一天的 ISO 才稳定（#5913）。 */
  const todayStartIso = todayStart.toISOString();
  const [statsToken] = useState(() => ({}));
  const selectSummary = useCallback(
    (data: QueueStats) => {
      const prev = statsCache.get(statsToken) ?? null;
      return prev !== null && sameStats(prev, data) ? prev : data;
    },
    [statsToken],
  );
  const summaryQ = useQuery(
    trpc.task.summary.queryOptions(
      { todayStartedAt: todayStartIso },
      {
        refetchInterval: COMFY_QUEUE_POLL_MS,
        enabled: isTabActive,
        select: selectSummary,
      },
    ),
  );
  /* 写入放提交之后（口径②）：本次与上次相同则沿用旧对象，identity 不变 ⇒ 统计卡与
   * 整表不重渲。 */
  useEffect(() => {
    const selected = summaryQ.data;
    if (selected !== undefined) {
      statsCache.set(statsToken, selected);
    }
  }, [statsToken, summaryQ.data]);
  return { summaryQ, todayStart, todayStartIso };
}
