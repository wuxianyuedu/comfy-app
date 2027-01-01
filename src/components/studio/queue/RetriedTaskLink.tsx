"use client";

// 队列终态行上的「已重试 → 新任务」入口：把原任务和重试产生的新任务关联起来，
// 点击打开新任务的日志 / 状态弹层，不再让用户对着两条互不相干的记录猜。

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";

import type { QueueTaskLogTarget } from "./QueueTaskLogModal";
import type { QueueRow } from "./queue-monitor-config";

export const RetriedTaskLink = ({
  onOpen,
  row,
}: {
  onOpen: (task: QueueTaskLogTarget) => void;
  row: QueueRow;
}) => {
  const retriedTaskId = row.retriedTaskId;
  if (typeof retriedTaskId !== "string" || retriedTaskId === "") {
    return null;
  }
  return (
    <Hint label={`原任务已重试为新任务 ${retriedTaskId}`}>
      <Button
        aria-label={`已重试，查看新任务 ${retriedTaskId}`}
        className="text-ink-faint hover:text-primary-strong gap-1"
        onClick={() => {
          onOpen({
            id: retriedTaskId,
            status: "QUEUED",
            workflowName: row.workflowName,
          });
        }}
        size="xs"
        variant="ghost"
      >
        已重试 → 新任务
      </Button>
    </Hint>
  );
};
