"use client";

// 队列与运行 · **运行详情**（#6471 从 `QueueMonitorParts` 拆出）：统一输入 / 请求信息 /
// 生成进度 / 执行日志 / 请求返回四块读数。

import { useState } from "react";

import { Button } from "~/components/ui/button";

import { RequestDetailSection } from "~/components/workshop/ModelTestRequestDetail";
import { QueueParamTable } from "./QueueRowParts";
import { TaskLogTimeline } from "~/components/studio/logs/TaskLogTimeline";
import { SectionLabel } from "~/components/ui/section-label";
import { KeyValueRows } from "~/components/ui/key-value-rows";
import { ProgressBar } from "~/components/ui/progress-bar";
import type { TaskLogEntry } from "~/lib/workshop/generation-client";
import type { RouterOutputs } from "~/trpc/react";

import { runningRequestRow, type QueueTaskParamRow } from "./queue-task-params";

/**
 * 运行中任务的四块读数（#5075 / #5093）：统一输入 / 请求信息 / 生成进度 /
 * 执行日志 / 请求返回。与测试模型页同款部件，日志只在展开时由 hook 订阅。
 * 真实的上游请求是实时 dry-run、没有随任务落库，这里如实标注。
 */
export const RunningDetails = ({
  detail,
  detailError,
  detailLoading,
  logs,
  onRetryDetail,
  progressPct,
  settled,
  paramRows,
}: {
  detail: Pick<
    NonNullable<RouterOutputs["task"]["detail"]>,
    "id" | "modelName" | "params" | "prompt" | "status" | "workflowName"
  > | null;
  detailError?: string | null | undefined;
  detailLoading: boolean;
  logs: Array<TaskLogEntry>;
  onRetryDetail?: (() => void) | undefined;
  paramRows: Array<QueueTaskParamRow>;
  progressPct: number;
  settled: { message?: string | undefined; ok: boolean } | null;
}) => {
  const [excerptPretty, setExcerptPretty] = useState(true);
  return (
    <div className="border-border-subtle bg-canvas-deep mt-2 flex flex-col gap-3 rounded-lg border p-3">
      <div>
        <SectionLabel>统一输入（提交时的参数）</SectionLabel>
        <QueueParamTable
          detailError={detailError}
          detailLoading={detailLoading}
          onRetry={onRetryDetail}
          paramRows={paramRows}
        />
      </div>
      <div>
        <SectionLabel>请求信息</SectionLabel>
        {detail === null ? (
          detailError ? (
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-danger-strong">{detailError}</span>
              {onRetryDetail ? (
                <Button
                  className="h-auto px-0 underline underline-offset-2"
                  onClick={onRetryDetail}
                  size="xs"
                  type="button"
                  variant="ghost"
                >
                  重试
                </Button>
              ) : null}
            </div>
          ) : (
            <p className="text-ink-fainter text-xs">
              {detailLoading ? "正在读取任务详情…" : "没有读取到这条任务的请求信息。"}
            </p>
          )
        ) : (
          <RequestDetailSection
            excerptPretty={excerptPretty}
            generating={false}
            generatingSince={null}
            onExcerptPretty={setExcerptPretty}
            rows={[runningRequestRow(detail)]}
            sent
            variant="request"
          />
        )}
        <p className="text-ink-soft text-2xs mt-2">
          实际请求（模型适配器翻译后发往上游的读数）是实时预览，没有随任务落库；这里显示的是提交时落库的统一输入。
        </p>
      </div>
      <div>
        <SectionLabel>生成进度</SectionLabel>
        <ProgressBar label="采样进度" value={progressPct} />
      </div>
      <div>
        <SectionLabel>执行日志</SectionLabel>
        <div className="custom-scrollbar max-h-64 overflow-y-auto">
          <TaskLogTimeline
            emptySlot={<p className="text-ink-fainter text-xs">等待日志…</p>}
            listClassName="bg-canvas rounded-lg"
            logs={logs}
          />
        </div>
      </div>
      <div>
        <SectionLabel>请求返回</SectionLabel>
        <KeyValueRows
          className="border-border-subtle overflow-hidden rounded-lg border"
          items={[
            {
              id: "status",
              key: "状态",
              raw: settled === null ? "执行中" : settled.ok ? "已完成" : "失败",
            },
            { id: "summary", key: "返回摘要", raw: settled?.message ?? "尚未落定" },
            { id: "logs", key: "日志行数", raw: String(logs.length) },
          ]}
          keyWrap
          layout="table"
          mono={false}
        />
      </div>
    </div>
  );
};
