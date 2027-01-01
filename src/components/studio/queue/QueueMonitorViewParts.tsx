"use client";

// #6444 拆件：队列监控视图的三个**子区块组件**（在线富卡 / 列表分区 / 跑动中分区）
// 从 `QueueMonitorView.tsx` 搬出，守住 400 行函数长度与 max-lines 硬口径。
// 主视图仍从本文件导入这三件，调用方与渲染结构零改动。

import { Button } from "~/components/ui/button";
import { ListOrdered } from "lucide-react";
import { EmptyState } from "~/components/ui/empty-state";
import { Skeleton } from "~/components/ui/skeleton";
import { TruncatedText } from "~/components/ui/truncated-text";
import { ProgressBar } from "~/components/ui/progress-bar";
import { StatusBadge } from "~/components/ui/status-badge";
import { displayValue } from "~/lib/display-value";
import { taskStatusLabel } from "~/lib/task-state";

import type { QueueMonitorController, RunningCardView } from "./hooks/use-queue-monitor";
import type { QueueTaskLogTarget } from "./QueueTaskLogModal";
import type { QueueRow } from "./queue-monitor-config";
import { Field, RunningDetails, SectionHeading } from "./QueueMonitorParts";
import { QueueRowVirtualList } from "./QueueRowVirtualList";
import { RecentResultsTable } from "./RecentResultsTable";
import { RunningTiming } from "./RunningTiming";
import { QueueBatchBar } from "./QueueMonitorActions";

export const RunningCard = ({
  c,
  running,
}: {
  c: QueueMonitorController;
  running: RunningCardView;
}) => {
  return (
    <article className="bg-card border-border rounded-2xl border p-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="text-ink-bright min-w-0 flex-1 text-sm font-semibold">
          <TruncatedText className="block truncate">
            {displayValue(running.workflowName, { fallback: "（未知工作流）" })}
          </TruncatedText>
        </h3>
        <StatusBadge label={taskStatusLabel("RUNNING")} status="RUNNING" />
      </div>
      <ProgressBar className="mt-3" label="采样进度" value={running.progressPct} />
      <dl className="mt-3 grid gap-3 text-xs sm:grid-cols-2 lg:grid-cols-4">
        <RunningTiming
          progressPct={running.progressPct}
          progressValue={running.progressValue}
          startedAt={running.startedAt}
          stepsText={running.stepsText}
        />
        <Field label="当前节点">{running.nodeText}</Field>
        <Field label="主模型">{running.modelText}</Field>
      </dl>
      <div className="mt-3 flex justify-end gap-1">
        {/* #5075：展开统一输入 / 请求读数，与测试模型页同口径。 */}
        <Button
          aria-expanded={c.expandedId === running.id}
          aria-label="查看正在跑这条的统一输入与请求信息"
          className="gap-1"
          onClick={() => {
            c.toggleExpanded(running.id);
          }}
          size="xs"
          variant="ghost"
        >
          详情
        </Button>
        <Button
          aria-label="查看正在跑这条的执行日志"
          className="gap-1"
          onClick={() => {
            c.openLog({
              id: running.id,
              workflowName: running.workflowName,
              status: "RUNNING",
            });
          }}
          size="xs"
          variant="ghost"
        >
          日志
        </Button>
        <Button
          aria-label="取消正在跑的这条"
          className="border-border rounded-lg"
          disabled={c.isBusy(running.id)}
          onClick={() => {
            c.cancel(running.id, running.workflowName, "RUNNING");
          }}
          size="xs"
          variant="outline"
        >
          {c.isBusy(running.id) ? "处理中" : "取消这条"}
        </Button>
      </div>
      {c.expandedId === running.id ? (
        <RunningDetails
          detail={c.runningDetail}
          detailError={c.detailError}
          detailLoading={c.detailLoading}
          logs={c.runningLogs}
          onRetryDetail={c.retryDetail}
          paramRows={c.paramRows}
          progressPct={running.progressPct}
          settled={c.runningSettled}
        />
      ) : null}
    </article>
  );
};

export const QueueListSections = ({
  actions,
  c,
  filterLabel,
  onClearFilter,
  queued,
  queuedRows,
  recent,
  totalQueueEtaText,
}: {
  actions: {
    cancel: (row: QueueRow) => void;
    copy: (row: QueueRow) => void;
    moveToPosition: (row: QueueRow, position: number) => void;
    moveUp: (row: QueueRow) => void;
    openFolder: (row: QueueRow) => void;
    openLog: (task: QueueTaskLogTarget) => void;
    retry: (row: QueueRow) => void;
    toggleParams: (id: string) => void;
  };
  c: QueueMonitorController;
  filterLabel: string | null;
  onClearFilter: () => void;
  queued: Array<{ position: number | null; row: QueueRow }>;
  queuedRows: Array<{ etaText?: string; leading?: string; row: QueueRow }>;
  recent: Array<QueueRow>;
  totalQueueEtaText: string;
}) => {
  const {
    cancel: handleCancel,
    copy: handleCopy,
    moveToPosition: handleMoveToPosition,
    moveUp: handleMoveUp,
    openFolder: handleOpenFolder,
    openLog: handleOpenLog,
    retry: handleRetry,
    toggleParams: handleToggleParams,
  } = actions;
  return (
    <>
      <section aria-labelledby="queue-waiting-heading">
        <QueueBatchBar c={c} />
        <SectionHeading id="queue-waiting-heading">
          {`排队中（总计 ${String(c.stats.queued)} · 当前列表 ${String(queued.length)}）`}
        </SectionHeading>
        {!c.loading && queued.length > 0 ? (
          <p className="text-ink-faint mb-2 text-xs" role="status">
            {totalQueueEtaText}
          </p>
        ) : null}
        {c.loading ? (
          /* 加载期不出现「没有排队中的条目」：与队列行同形的骨架行。 */
          <div aria-label="加载队列" className="flex flex-col gap-2" role="status">
            {[0, 1, 2].map((i) => (
              <Skeleton className="h-24 w-full rounded-xl" key={i} />
            ))}
          </div>
        ) : queued.length > 0 ? (
          <QueueRowVirtualList
            expandedId={c.expandedId}
            isBusy={c.isBusy}
            onCancel={handleCancel}
            onCopy={handleCopy}
            onMoveToPosition={handleMoveToPosition}
            onMoveUp={handleMoveUp}
            onOpenFolder={handleOpenFolder}
            onOpenLog={handleOpenLog}
            onRetry={handleRetry}
            onSelect={c.toggleSelect}
            onToggleParams={handleToggleParams}
            paramRows={c.paramRows}
            paramsLoading={c.detailLoading}
            rows={queuedRows}
            selectedIds={c.selectedIds}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-ink-fainter flex items-center gap-1.5 text-xs">
              <ListOrdered aria-hidden className="size-3.5" />
              {filterLabel
                ? `在「${filterLabel}」下没有排队中的条目。`
                : "没有排队中的条目。提交新任务后它会出现在这里，位次按提交先后排。"}
            </p>
            {filterLabel ? (
              <Button
                className="rounded-lg px-2.5"
                onClick={onClearFilter}
                size="xs"
                variant="outline"
              >
                清除筛选
              </Button>
            ) : null}
          </div>
        )}
      </section>

      <section aria-labelledby="queue-recent-heading">
        <SectionHeading id="queue-recent-heading">最近结果</SectionHeading>
        {c.loading ? (
          <div aria-label="加载最近结果" className="flex flex-col gap-2" role="status">
            {[0, 1, 2].map((i) => (
              <Skeleton className="h-24 w-full rounded-xl" key={i} />
            ))}
          </div>
        ) : recent.length > 0 ? (
          <RecentResultsTable
            expandedId={c.expandedId}
            isBusy={c.isBusy}
            onCancel={handleCancel}
            onCopy={handleCopy}
            onOpenFolder={handleOpenFolder}
            onOpenLog={handleOpenLog}
            onRetry={handleRetry}
            onSelect={c.toggleSelect}
            onToggleParams={handleToggleParams}
            paramRows={c.paramRows}
            paramsLoading={c.detailLoading}
            rows={recent}
            selectedIds={c.selectedIds}
          />
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-ink-fainter text-xs">
              {filterLabel
                ? `在「${filterLabel}」下还没有跑完过的任务。`
                : c.todayOnly
                  ? "今日没有跑完的任务。"
                  : "还没有跑完过的任务。完整历史在侧栏「历史」里看。"}
            </p>
            {filterLabel ? (
              <Button
                className="rounded-lg px-2.5"
                onClick={onClearFilter}
                size="xs"
                variant="outline"
              >
                清除筛选
              </Button>
            ) : c.todayOnly ? (
              <Button
                className="rounded-lg px-2.5"
                onClick={c.clearTodayFilter}
                size="xs"
                variant="outline"
              >
                查看全部时间
              </Button>
            ) : null}
          </div>
        )}
      </section>
    </>
  );
};

export const QueueRunningSection = ({
  c,
  keepIds,
  offlineNote,
  running,
  runningHint,
  runningRows,
}: {
  c: QueueMonitorController;
  keepIds: ReadonlySet<string>;
  offlineNote: string;
  running: QueueMonitorController["running"];
  runningHint: { description: string; title: string };
  runningRows: QueueMonitorController["runningRows"];
}) => {
  return (
    <section aria-labelledby="queue-running-heading">
      <SectionHeading id="queue-running-heading">跑动中</SectionHeading>
      {c.loading ? (
        <div aria-label="加载跑动中" className="flex flex-col gap-3" role="status">
          {[0, 1].map((i) => (
            <Skeleton className="h-32 w-full rounded-2xl" key={i} />
          ))}
        </div>
      ) : running !== null && keepIds.has(running.id) ? (
        <RunningCard c={c} running={running} />
      ) : running === null && runningRows.length > 0 ? (
        <ol className="flex flex-col gap-3">
          {runningRows.map((row) => (
            <li className="bg-card border-border rounded-2xl border p-4" key={row.id}>
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-ink-bright min-w-0 flex-1 text-sm font-semibold">
                  <TruncatedText className="block truncate">
                    {displayValue(row.workflowName, {
                      fallback: "（未知工作流）",
                    })}
                  </TruncatedText>
                </h3>
                <StatusBadge label={taskStatusLabel("RUNNING")} status="RUNNING" />
              </div>
              <ProgressBar className="mt-3" label="采样进度" value={row.progress} />
              <p className="text-ink-fainter mt-2 text-xs">{offlineNote}</p>
              <div className="mt-3 flex justify-end gap-1">
                <Button
                  aria-label="查看正在跑这条的执行日志"
                  className="gap-1"
                  onClick={() => {
                    c.openLog({
                      id: row.id,
                      workflowName: row.workflowName,
                      status: row.status,
                      error: row.error,
                    });
                  }}
                  size="xs"
                  variant="ghost"
                >
                  日志
                </Button>
                <Button
                  aria-label="取消正在跑的这条"
                  className="border-border rounded-lg"
                  disabled={c.isBusy(row.id)}
                  onClick={() => {
                    c.cancel(row.id, row.workflowName, row.status);
                  }}
                  size="xs"
                  variant="outline"
                >
                  {c.isBusy(row.id) ? "处理中" : "取消这条"}
                </Button>
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <EmptyState
          description={runningHint.description}
          minHeightClass="min-h-30"
          title={runningHint.title}
          variant="hint"
        />
      )}
    </section>
  );
};
