"use client";

// 队列与运行 · 单条动作与运行卡（`useQueueMonitor` 的拆件）：
// 忙标记、成功/失败上报、单条取消确认、打开输出目录、复制重投内容，
// 以及正在运行那条的展示卡派生。

import { useCallback, useMemo, useState } from "react";

import type { useComfyQueue } from "~/components/studio/hooks/use-comfy-queue";
import { useCopyResult } from "~/components/ui/use-copy-feedback";
import { useItemAction } from "~/components/ui/use-item-action";
import { runAsyncAction, type ActionReport } from "~/lib/async/async-action";
import { revealTaskFolder } from "~/lib/history-detail-actions";
import { formatSampleRateText, formatStepsText } from "~/lib/progress";
import { cancelTask } from "~/lib/task-cancel-client";

import { useToast } from "../../panels/ToastProvider.tsx";
import {
  estimateRemainingMs,
  remainingText,
  reprintText,
  runningElapsedText,
  type QueueRow,
} from "../queue-monitor-config";
import type { RunningCardView } from "./use-queue-monitor-types";
import type { useQueueMonitorList } from "./use-queue-monitor-list";

export function useQueueMonitorActions({
  list,
  queue,
  refresh,
}: {
  list: ReturnType<typeof useQueueMonitorList>;
  queue: ReturnType<typeof useComfyQueue>;
  refresh: (showFeedback?: boolean) => void;
}) {
  const toast = useToast();
  const copyText = useCopyResult();
  const { buckets, queued } = list;

  /* 「同一条不能重复点」与忙标记的落 / 清走全库唯一出口。
   * 传键集合是为了收敛生命周期：条目从列表里消失后忙标记随之丢掉，否则
   * `anyBusy` 会被一个指向不存在条目的标记永久占住。 */
  const visibleIds = useMemo(
    () => [
      ...buckets.running.map((row) => row.id),
      ...queued.map((entry) => entry.row.id),
      ...buckets.recent.map((row) => row.id),
    ],
    [buckets.running, buckets.recent, queued],
  );
  const action = useItemAction(visibleIds);
  const report = useCallback<ActionReport>(
    (kind, detail) => (kind === "ok" ? toast.info(detail) : toast.error(detail)),
    [toast],
  );

  const running = useMemo<RunningCardView | null>(() => {
    const task = queue.running;
    if (task === null) {
      return null;
    }
    const remainingMs = estimateRemainingMs(queue.elapsedMs ?? 0, task.progress);
    return {
      id: task.taskId,
      workflowName: task.workflowName ?? "（未知工作流）",
      modelText: task.model ?? "未能从本次工作流里识别",
      nodeText: task.nodeType ?? "尚未回报节点",
      elapsedText: runningElapsedText(queue.elapsedMs),
      remainingMs,
      remainingText: remainingText(remainingMs),
      progressPct: task.progress,
      progressValue: task.progressValue,
      startedAt: task.startedAt,
      stepsText: formatStepsText(task.progressValue, task.progressMax) ?? "—",
      rateText: formatSampleRateText(task.progressValue, queue.elapsedMs) ?? "—",
    };
  }, [queue.elapsedMs, queue.running]);

  const [cancelConfirm, setCancelConfirm] = useState<{
    id: string;
    label: string;
    status: string;
  } | null>(null);
  const requestCancel = useCallback((id: string, label: string, status: string) => {
    setCancelConfirm({ id, label, status });
  }, []);
  const closeCancelConfirm = useCallback(() => {
    setCancelConfirm(null);
  }, []);
  const confirmCancel = useCallback(async () => {
    const target = cancelConfirm;
    if (!target) {
      return;
    }
    setCancelConfirm(null);
    await action.run(target.id, async () => {
      await runAsyncAction(() => cancelTask(target.id), {
        report,
        failureText: `取消「${target.label}」失败，请稍后重试`,
        successText: "已发送取消请求",
      });
      refresh();
    });
  }, [action, cancelConfirm, refresh, report]);

  const cancel = useCallback(
    (id: string, label: string, status = "QUEUED") => {
      requestCancel(id, label, status);
    },
    [requestCancel],
  );
  const openFolder = useCallback(
    async (row: QueueRow) => {
      await action.run(row.id, async () => {
        /* 成败与文案都由 `revealTaskFolder` 的 `{ ok, detail }` 表达：detail 是
         * 服务端探出来的结论（「已在文件管理器里定位：<路径>」/「该任务尚未生成
         * 文件目录」），调用处不该再抄一遍 —— 此前这里只读 `opened`、把
         * `comfyappUrl` 丢掉，于是报的是一句与事实无关的成功。 */
        const result = await revealTaskFolder(row.id);
        await runAsyncAction(() => Promise.resolve(result), {
          report,
          failureText: "未能打开输出目录，可在任务详情里复制文件路径",
        });
      });
    },
    [action, report],
  );

  const copyForReprint = useCallback(
    async (row: QueueRow) => {
      await action.run(row.id, async () => {
        /* 成败由复制出口的返回值表达（它不抛）：让「复制失败」走失败分支，
         * 而不是被 try 当成成功。 */
        const copied = await copyText(reprintText(row));
        await runAsyncAction(() => Promise.resolve(copied), {
          report,
          failureText: "复制失败，请检查是否允许访问剪贴板",
          successText: "后端没有重试接口，已复制本次提交内容 —— 回画布改完参数再投一次",
        });
      });
    },
    [action, copyText, report],
  );

  return {
    action,
    cancel,
    cancelConfirm,
    closeCancelConfirm,
    confirmCancel,
    copyForReprint,
    openFolder,
    report,
    requestCancel,
    running,
  };
}
