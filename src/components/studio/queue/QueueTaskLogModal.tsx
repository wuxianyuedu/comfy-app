"use client";

/** QueueTaskLogModal —— 队列页「执行日志」弹窗，从任意一行点「日志」打开。
 * 按 taskId 直连 /api/tasks/:id/stream（useTaskLogStream）：服务端回放全量历史再增量推送 ——
 * 在跑实时跟、排队看开跑、已结束回放完整日志。
 * 交互同 WorkflowRunLogModal（居中大弹窗 + 级别筛选 + 自动滚动 + 加宽/收窄），时间线收在 logs/TaskLogTimeline；
 * 差异在头部：队列任务不在 workflow-run-store 登记表（无 workflowId），运行态取自流内 progress/终态帧。本文件只渲染。 */

import { useState } from "react";
import { FileText, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Dialog, DialogContent } from "~/components/ui/dialog";
import { Hint } from "~/components/ui/hint";
import { StatusBadge } from "~/components/ui/status-badge";
import { modalWidth } from "~/components/ui/dialog-width";
import { useWidePanel, WidePanelToggle } from "~/components/ui/wide-panel";
import { TaskLogEmptyHint, TaskLogTimeline } from "~/components/studio/logs/TaskLogTimeline";
import { WorkflowRunRawCliModal } from "~/components/studio/workflow-library/WorkflowRunRawCliModal";
import { useCancelTask } from "~/components/studio/project-canvas/hooks/use-cancel-task";
import { taskStatusLabel } from "~/lib/task-state";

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
  const stream = useTaskLogStream(task?.id ?? null);
  /* 「查看完整输出」弹窗：comfy-cli 未经截断的完整原文。 */
  const [rawOpen, setRawOpen] = useState(false);
  /* 加宽档与它的记忆收在`~/components/ui/wide-panel`（规范 16 §16.2.4.18）。 */
  const panel = useWidePanel("queue-task-log", LOG_WIDTH);
  /* 取消复用画布同款 hook（视图零 IO）。 */
  const { cancelling, cancel } = useCancelTask({
    taskId: task?.id ?? null,
    onFailed: () => undefined,
  });

  if (!task) {
    return null;
  }

  /* 徽标状态：流内终态 > 流内进度帧 > 打开那一刻的行状态。排队中的任务开跑、
   * 被取消、跑完，都在弹窗里直接翻面，不用等列表那边的轮询。 */
  const status = stream.settled
    ? stream.settled.ok
      ? "SUCCEEDED"
      : "FAILED"
    : stream.started
      ? "RUNNING"
      : task.status;
  /* 还没落定才谈得上「在跑」：raw-cli 弹窗据此决定要不要保持 1.5s 轮询。 */
  const running = !stream.settled && (stream.started || task.status === "RUNNING");
  const failureMessage = stream.settled && !stream.settled.ok ? stream.settled.message : null;
  /* 顶部错误条文案：流 settled 的失败信息优先，否则回退任务记录上的 error。
   * 收成 `string | null`（task.error 是可选项），视图只判一次。 */
  const bannerMessage = failureMessage ?? task.error ?? null;

  return (
    <Dialog
      onOpenChange={(next) => {
        if (!next) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        aria-label="执行日志"
        className="bg-transparent p-0 ring-0"
        data-testid="queue-log-modal"
        popupClassName={panel.widthClass}
        showCloseButton={false}
      >
        {/* 宽度只由弹窗外壳给一次（`popupClassName`）：内层面板若再带宽度类，会比被基类
            `max-w-[calc(100%-2rem)]` 封顶的外壳宽出 16px、向右溢出，加宽后左右留白
            不对称（ISSUE #4709，与 LogPanel 同形同修）。 */}
        <div className="border-border bg-panel flex h-[85vh] flex-col overflow-hidden rounded-2xl border shadow-2xl shadow-black/12 dark:shadow-black/60">
          {/* Header */}
          <div className="border-border bg-card flex h-12 shrink-0 items-center justify-between gap-3 border-b px-4">
            <div className="flex min-w-0 items-center gap-2">
              <FileText className="text-primary-strong shrink-0" size={16} />
              <span className="text-ink truncate text-sm font-semibold">执行日志</span>
              <Hint label={task.workflowName ?? undefined}>
                <span className="text-ink-muted text-2xs max-w-55 truncate">
                  {task.workflowName ?? "（未知工作流）"}
                </span>
              </Hint>
              <StatusBadge
                className="text-3xs px-1.5 py-px"
                dot={false}
                label={taskStatusLabel(status)}
                status={status}
              />
            </div>

            <div className="flex shrink-0 items-center gap-2">
              {!stream.settled && (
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
              <Hint label="查看 comfy-cli 完整输出（未经截断、可格式化 JSON）" wrap>
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong text-2xs rounded-md px-2 py-0.5"
                  data-testid="queue-log-raw"
                  onClick={() => {
                    setRawOpen(true);
                  }}
                  variant="ghost"
                >
                  查看完整输出
                </Button>
              </Hint>
              <WidePanelToggle
                className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                panel={panel}
              />
              <Hint accessibleName label="关闭">
                <Button
                  className="text-ink-muted hover:bg-subtle hover:text-ink-strong rounded-md"
                  onClick={onClose}
                  size="icon-sm"
                  variant="ghost"
                >
                  <X data-icon="inline-start" size={16} />
                </Button>
              </Hint>
            </div>
          </div>

          {/* 时间线主体（级别筛选 + 自动滚动 + 虚拟列表 + 底栏计数）—— 共享组件 */}
          <TaskLogTimeline
            emptySlot={
              <TaskLogEmptyHint
                message={
                  stream.settled && stream.logs.length === 0
                    ? "这条任务没有留下执行日志"
                    : "等待日志…"
                }
              />
            }
            listClassName="bg-panel-deep/60"
            logs={stream.logs}
            rowTestId="queue-log-line"
            topSlot={
              bannerMessage !== null && bannerMessage !== "" ? (
                <div className="border-destructive/30 bg-destructive/6 text-destructive mb-2 flex-col gap-1 rounded border p-2 text-sm">
                  <div className="wrap-break-word whitespace-pre-wrap">{bannerMessage}</div>
                </div>
              ) : null
            }
          />
        </div>
      </DialogContent>
      <WorkflowRunRawCliModal
        onClose={() => {
          setRawOpen(false);
        }}
        open={rawOpen}
        running={running}
        taskId={task.id}
      />
    </Dialog>
  );
};
