"use client";

/**
 * 测试模型页的顶部提示与日志大屏弹窗（从 `ModelTestView` 拆出，守住视图热点上限）。
 */
import dynamic from "next/dynamic";
import type { ComponentProps } from "react";

import { Button } from "~/components/ui/button";
import type { QueueTaskLogTarget } from "~/components/studio/queue/QueueTaskLogModal";

import { ModelTestCatalogNotice } from "./ModelTestCatalogNotice";
import type { useModelTest } from "./hooks/use-model-test";

/* 「大屏查看日志」弹窗：与历史记录 / 队列页同一份（QueueTaskLogModal 按 taskId
 * 直连 SSE）。dynamic 加载断开它携带的重依赖（react18-json-view 等），与
 * HistoryList 的接法同款。 */
const QueueTaskLogModal = dynamic(() =>
  import("~/components/studio/queue/QueueTaskLogModal").then((m) => m.QueueTaskLogModal),
);

type ModelTestController = ReturnType<typeof useModelTest>;

/** 工作流库「测试」直送的落位结果提示：选中 = 报一句「点生成即可」，
 *  落不了 = 说清哪条判据没过。 */
export type ModelTestOpenNotice = { kind: "blocked" | "selected"; text: string };

/** 打开日志大屏时存一份目标快照（生成态变化不重挂弹窗、不重订 SSE）。 */
export function modelTestLogTarget(
  c: ModelTestController,
  cancelled: boolean,
): QueueTaskLogTarget | null {
  if (c.taskId === null || c.taskId === "") {
    return null;
  }
  return {
    id: c.taskId,
    status: c.generating
      ? "RUNNING"
      : c.error === null
        ? "SUCCEEDED"
        : cancelled
          ? "CANCELLED"
          : "FAILED",
    workflowName: c.selectedWorkflow?.name ?? c.selectedModel,
  };
}

export const ModelTestCatalogNoticeBar = ({
  errors,
  onRetry,
  retrying,
  visible,
}: {
  errors: ComponentProps<typeof ModelTestCatalogNotice>["errors"];
  onRetry: () => void;
  retrying: boolean;
  visible: boolean;
}) => {
  if (!visible) {
    return null;
  }
  return <ModelTestCatalogNotice errors={errors} onRetry={onRetry} retrying={retrying} />;
};

export const ModelTestOpenNoticeBanner = ({
  notice,
  onDismiss,
}: {
  notice: ModelTestOpenNotice | null;
  onDismiss: () => void;
}) => {
  if (notice === null) {
    return null;
  }
  return (
    <div
      className={`flex items-start gap-2 rounded-lg px-3 py-2 text-xs leading-relaxed ${
        notice.kind === "selected"
          ? "bg-info/10 text-info-strong"
          : "bg-warning/10 text-warning-strong"
      }`}
      data-testid="model-test-open-notice"
      role="status"
    >
      <span className="min-w-0 flex-1">{notice.text}</span>
      <Button className="h-auto shrink-0 p-0 text-xs underline" onClick={onDismiss} variant="ghost">
        知道了
      </Button>
    </div>
  );
};

export const ModelTestLogModal = ({
  onClose,
  task,
}: {
  onClose: () => void;
  task: QueueTaskLogTarget | null;
}) => {
  return <QueueTaskLogModal onClose={onClose} task={task} />;
};
