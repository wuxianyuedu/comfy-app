"use client";

// 队列与运行 · 整表刷新（`useQueueMonitor` 的拆件）：
// 手动刷新同时拉列表首页、统计与 ComfyUI 真值；三者任一没同步成功都报可读错误，
// 避免界面拿一半新一半旧的结论当作已同步。

import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { refreshComfyQueue } from "~/lib/comfy/comfy-queue-store";
import { useTRPC, useTRPCClient } from "~/trpc/react";

import { useToast } from "../../panels/ToastProvider.tsx";
import type { useQueueMonitorList } from "./use-queue-monitor-list";

export function useQueueMonitorRefresh({
  listInput,
  summaryQ,
}: {
  listInput: ReturnType<typeof useQueueMonitorList>["listInput"];
  summaryQ: ReturnType<typeof useQueueMonitorList>["summaryQ"];
}) {
  const trpc = useTRPC();
  const trpcClient = useTRPCClient();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [refreshingComfy, setRefreshingComfy] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);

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
          /* catch-ignore: 失败已写入刷新错误提示并弹 toast，不重抛 */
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

  return { refresh, refreshError, refreshingComfy };
}
