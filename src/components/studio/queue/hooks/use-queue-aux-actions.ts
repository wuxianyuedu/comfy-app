"use client";

// 队列与运行 · 单条辅助动作（#6471 从 `use-queue-monitor` 拆出）：
// 取消全部 / 上移 / 移到指定位置 / 重试 / 暂停 / 日志弹窗 / 详情展开。

import { useCallback, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";

import type { useItemAction } from "~/components/ui/use-item-action";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { cancelAllTasks } from "~/lib/task-cancel-client";
import type { useTRPC, RouterOutputs } from "~/trpc/react";

import type { QueueTaskLogTarget } from "../QueueTaskLogModal";
import { useTaskLogStream } from "./use-task-log-stream";
import type { bucketQueueRows, QueueRow } from "../queue-monitor-config";

import type { RunningCardView } from "./use-queue-monitor-types";

export function useQueueAuxActions({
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
}: {
  action: ReturnType<typeof useItemAction>;
  buckets: ReturnType<typeof bucketQueueRows>;
  detailQ: { data?: RouterOutputs["task"]["detail"] | null | undefined };
  expandedId: string | null;
  isTabActive: boolean;
  refresh: (showFeedback?: boolean) => void;
  reorderM: { mutateAsync: (args: { id: string; targetPosition?: number }) => Promise<unknown> };
  report: ActionReport;
  retryM: { mutateAsync: (args: { id: string }) => Promise<unknown> };
  running: RunningCardView | null;
  setLogRow: (row: QueueTaskLogTarget | null) => void;
  trpc: ReturnType<typeof useTRPC>;
}) {
  const runningId = running?.id ?? buckets.running[0]?.id ?? null;
  const rawRunningDetail =
    expandedId !== null && expandedId === runningId ? (detailQ.data ?? null) : null;
  const runningDetail = rawRunningDetail
    ? {
        id: rawRunningDetail.id,
        modelName: rawRunningDetail.modelName,
        params: rawRunningDetail.params,
        prompt: rawRunningDetail.prompt,
        status: rawRunningDetail.status,
        workflowName: rawRunningDetail.workflowName,
      }
    : null;
  const runningLogStream = useTaskLogStream(
    expandedId !== null && expandedId === runningId ? runningId : null,
  );
  const [cancelAllOpen, setCancelAllOpen] = useState(false);
  const confirmCancelAll = useCallback(async () => {
    setCancelAllOpen(false);
    await action.run(null, async () => {
      let outcome: Awaited<ReturnType<typeof cancelAllTasks>> | null = null;
      await runAsyncAction(
        async () => {
          outcome = await cancelAllTasks();
          return outcome;
        },
        {
          report,
          failureText: "取消全部失败，请稍后重试",
          successText: () => {
            if (outcome === null) {
              return "已发送取消全部请求";
            }
            const { cancelled, failed } = outcome;
            return failed === 0
              ? `已取消 ${String(cancelled)} 条任务`
              : `已取消 ${String(cancelled)} 条，${String(failed)} 条未能取消（详见执行日志）`;
          },
        },
      );
      refresh();
    });
  }, [action, refresh, report]);
  const requestCancelAll = useCallback(() => {
    setCancelAllOpen(true);
  }, []);
  const closeCancelAll = useCallback(() => {
    setCancelAllOpen(false);
  }, []);
  const moveUp = useCallback(
    async (row: QueueRow) => {
      await action.run(row.id, async () => {
        await runAsyncAction(() => reorderM.mutateAsync({ id: row.id }), {
          report,
          failureText: `提前「${row.workflowName}」失败，请稍后重试`,
        });
        refresh();
      });
    },
    [action, refresh, report, reorderM],
  );
  const moveToPosition = useCallback(
    async (row: QueueRow, targetPosition: number) => {
      await action.run(row.id, async () => {
        await runAsyncAction(() => reorderM.mutateAsync({ id: row.id, targetPosition }), {
          report,
          failureText: `移动「${row.workflowName}」失败，请稍后重试`,
          successText: (result: { detail?: string; ok?: boolean }) =>
            result.ok ? (result.detail ?? "") : (result.detail ?? "这条任务已无法调整顺序"),
        });
        refresh();
      });
    },
    [action, refresh, report, reorderM],
  );
  const retry = useCallback(
    async (row: QueueRow) => {
      await action.run(row.id, async () => {
        await runAsyncAction(() => retryM.mutateAsync({ id: row.id }), {
          report,
          failureText: `重试「${row.workflowName}」失败，请稍后重试`,
          successText: "已重新入队，原任务已标记为已重试",
        });
        refresh();
      });
    },
    [action, refresh, report, retryM],
  );
  const pauseQ = useQuery(
    trpc.generationControl.pauseState.queryOptions(undefined, {
      enabled: isTabActive,
      refetchInterval: 30_000,
    }),
  );
  const setPausedM = useMutation(
    trpc.generationControl.setPaused.mutationOptions({
      onSuccess: () => {
        void pauseQ.refetch();
      },
    }),
  );
  const togglePause = useCallback(() => {
    if (pauseQ.data?.paused === undefined) {
      report("err", "暂停状态未知，请稍后重试");
      void pauseQ.refetch();
      return;
    }
    const next = !pauseQ.data.paused;
    void runAsyncAction(() => setPausedM.mutateAsync({ paused: next }), {
      report,
      successText: next ? "已暂停：当前任务跑完后不再领取新的生图任务" : "已恢复：按队列序继续生成",
      failureText: next ? "暂停失败，请稍后重试" : "恢复失败，请稍后重试",
    });
  }, [pauseQ, report, setPausedM]);
  const isBusy = useCallback((id: string) => action.isBusy(id), [action]);
  const openLog = useCallback(
    (task: QueueTaskLogTarget) => {
      setLogRow(task);
    },
    [setLogRow],
  );
  const closeLog = useCallback(() => {
    setLogRow(null);
  }, [setLogRow]);
  return {
    cancelAllBusy: action.isBusy(null),
    cancelAllOpen,
    closeCancelAll,
    closeLog,
    confirmCancelAll,
    isBusy,
    moveToPosition,
    moveUp,
    openLog,
    pauseBusy: setPausedM.isPending || pauseQ.isPending,
    pauseKnown: pauseQ.data?.paused !== undefined && !pauseQ.isError,
    paused: pauseQ.data?.paused === true,
    requestCancelAll,
    retry,
    runningDetail,
    runningLogStream,
    togglePause,
  };
}
