"use client";

/** QueueTaskLogModal —— 队列页「执行日志」弹窗，从任意一行点「日志」打开。
 * 按 taskId 直连 /api/tasks/:id/stream（useTaskLogStream）：服务端回放全量历史再增量推送 ——
 * 在跑实时跟、排队看开跑、已结束回放完整日志。
 * 交互同 WorkflowRunLogModal（居中大弹窗 + 级别筛选 + 自动滚动 + 加宽/收窄），时间线收在 logs/TaskLogTimeline；
 * 差异在头部：队列任务不在 workflow-run-store 登记表（无 workflowId），运行态取自流内 progress/终态帧。本文件只渲染。 */

import { useState } from "react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { StatusBadge } from "~/components/ui/status-badge";
import { modalWidth } from "~/components/ui/dialog-width";
import { useWidePanel, WidePanelToggle } from "~/components/ui/wide-panel";
import { TaskLogEmptyHint, TaskLogTimeline } from "~/components/studio/logs/TaskLogTimeline";
import {
  TaskLogErrorBanner,
  TaskLogModalShell,
  TaskLogNameHint,
  TaskLogRawCliButton,
} from "~/components/studio/logs/TaskLogModalShell";
import { WorkflowRunRawCliModal } from "~/components/studio/workflow-library/WorkflowRunRawCliModal";
import { useCancelTask } from "~/components/studio/project-canvas/hooks/use-cancel-task";
import { useOptionalToast } from "~/components/studio/panels/ToastProvider";
import { isTerminalTaskStatus, taskStatusLabel } from "~/lib/task-state";

import { useTaskLogStream } from "./hooks/use-task-log-stream";

/** 打开日志弹窗要的最小任务信息（由 controller 从 `task.list` 行 / 跑动中卡收窄）。 */
export type QueueTaskLogTarget = {
  /** 行上的失败原因（有就随错误卡一起展示）。 */
  error?: string | null;
  id: string;
  /** 打开那一刻的行状态；排队中开跑 / 终态由流内的 progress / settled 更新。 */
  status: string;
  workflowName: string | null;
};

/** 徽标状态：流内终态 > 流内进度帧 > 打开那一刻的行状态（排队中的任务开跑、被取消、
 *  跑完，都在弹窗里直接翻面，不用等列表那边的轮询）。 */
function resolveStatus(
  stream: {
    settled: { message?: string | undefined; ok: boolean } | null;
    started: boolean;
  },
  fallback: string,
): string {
  if (stream.settled !== null) {
    return stream.settled.ok ? "SUCCEEDED" : "FAILED";
  }
  return stream.started ? "RUNNING" : fallback;
}

/** 顶部错误条文案 / 是否仍在跑 / 空态文案：三件都从流与任务记录推一次，视图只读结果。 */
function deriveLogReadouts(
  stream: {
    logs: ReadonlyArray<unknown>;
    settled: { message?: string | undefined; ok: boolean } | null;
    started: boolean;
  },
  task: QueueTaskLogTarget,
): { bannerMessage: string | null; emptyMessage: string; running: boolean } {
  const failureMessage =
    stream.settled !== null && !stream.settled.ok ? stream.settled.message : null;
  return {
    bannerMessage: failureMessage ?? task.error ?? null,
    emptyMessage:
      stream.settled !== null && stream.logs.length === 0
        ? "这条任务没有留下执行日志"
        : "等待日志…",
    running: stream.settled === null && (stream.started || task.status === "RUNNING"),
  };
}

/* 弹窗宽度档与工作流库执行日志同密度（时刻 + 级别 + 正文）；写`w-*` 的理由见
 * `~/components/ui/dialog-width` 的文件头（ISSUE #720）。 */
const LOG_WIDTH = modalWidth("w-5xl");

export const QueueTaskLogModal = ({
  task,
  onClose,
  onRequestCancel,
}: {
  onClose: () => void;
  onRequestCancel?: (task: QueueTaskLogTarget) => void;
  task: QueueTaskLogTarget | null;
}) => {
  const toast = useOptionalToast();
  const stream = useTaskLogStream(task?.id ?? null);
  /* 「查看完整输出」弹窗：comfy-cli 未经截断的完整原文。 */
  const [rawOpen, setRawOpen] = useState(false);
  /* 加宽档与它的记忆收在`~/components/ui/wide-panel`（规范 16 §16.2.4.18）。 */
  const panel = useWidePanel("queue-task-log", LOG_WIDTH);
  /* 取消复用画布同款 hook（视图零 IO）。 */
  const { cancelling, cancel } = useCancelTask({
    taskId: task?.id ?? null,
    onFailed: () => {
      toast?.error("取消失败，请稍后重试");
    },
  });

  if (!task) {
    return null;
  }

  const status = resolveStatus(stream, task.status);
  /* 还没落定才谈得上「在跑」：raw-cli 弹窗据此决定要不要保持 1.5s 轮询。 */
  const { bannerMessage, emptyMessage, running } = deriveLogReadouts(stream, task);
  const canCancel = !isTerminalTaskStatus(status);

  return (
    <TaskLogModalShell
      actions={
        <>
          {canCancel && (
            <Hint label="取消当前查看的任务" wrap>
              <Button
                className="text-2xs h-auto rounded-md px-2 py-0.5"
                data-testid="queue-log-cancel"
                disabled={cancelling}
                onClick={() => {
                  if (onRequestCancel) {
                    onRequestCancel({ ...task, status });
                    return;
                  }
                  void cancel();
                }}
                variant="danger"
              >
                {cancelling ? "× 取消中…" : "× 取消"}
              </Button>
            </Hint>
          )}
          <TaskLogRawCliButton
            disabled={false}
            onClick={() => {
              setRawOpen(true);
            }}
            testId="queue-log-raw"
          />
          <WidePanelToggle
            className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
            panel={panel}
          />
        </>
      }
      extra={
        <WorkflowRunRawCliModal
          onClose={() => {
            setRawOpen(false);
          }}
          open={rawOpen}
          running={running}
          taskId={task.id}
        />
      }
      identity={
        <>
          <TaskLogNameHint name={task.workflowName ?? "（未知工作流）"} />
          <StatusBadge
            className="text-3xs px-1.5 py-px"
            dot={false}
            label={taskStatusLabel(status)}
            status={status}
          />
        </>
      }
      onClose={onClose}
      testId="queue-log-modal"
      widthClass={panel.widthClass}
    >
      <TaskLogTimeline
        emptySlot={<TaskLogEmptyHint message={emptyMessage} />}
        listClassName="bg-panel-deep/60"
        logs={stream.logs}
        rowTestId="queue-log-line"
        topSlot={
          bannerMessage === null || bannerMessage === "" ? null : (
            <TaskLogErrorBanner>{bannerMessage}</TaskLogErrorBanner>
          )
        }
      />
    </TaskLogModalShell>
  );
};
