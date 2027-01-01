"use client";

// 最近结果表格的单行与动作组：从 RecentResultsTable 拆出，收窄 props 与圈复杂度。

import { ChevronDown, Copy, FileText, FolderOpen } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { StatusBadge } from "~/components/ui/status-badge";
import { TableCell, TableRow } from "~/components/ui/table";
import { TimeAgo } from "~/components/ui/time-ago";
import { TruncatedText } from "~/components/ui/truncated-text";
import { displayValue } from "~/lib/display-value";
import { formatDurationMs } from "~/lib/progress";
import { hasRetriedTask, isRetryableTaskStatus, taskStatusLabel } from "~/lib/task-state";

import type { QueueTaskLogTarget } from "./QueueTaskLogModal";
import type { QueueRow } from "./queue-monitor-config";
import { promptSummary, queueTaskDurationMs, shortTaskId } from "./queue-monitor-config";
import type { QueueTaskParamRow } from "./queue-task-params";
import { QueueParamTable } from "./QueueMonitorParts";
import { RetriedTaskLink } from "./RetriedTaskLink";

export type RecentResultsRowCallbacks = {
  onCopy: (row: QueueRow) => void;
  onOpenFolder: (row: QueueRow) => void;
  onOpenLog: (task: QueueTaskLogTarget) => void;
  onRetry?: (row: QueueRow) => void;
  onSelect?: (id: string) => void;
  onToggleParams?: (id: string) => void;
};

const RecentResultsRowActions = ({
  actions,
  busy,
  paramsExpanded,
  row,
}: {
  actions: RecentResultsRowCallbacks;
  busy: boolean;
  paramsExpanded: boolean;
  row: QueueRow;
}) => {
  const retried = hasRetriedTask(row.retriedTaskId);
  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      {actions.onToggleParams ? (
        <Button
          aria-expanded={paramsExpanded}
          aria-label="查看这一条的输入参数"
          className="text-ink-faint hover:text-primary-strong gap-1"
          onClick={() => {
            actions.onToggleParams?.(row.id);
          }}
          size="xs"
          variant="ghost"
        >
          <ChevronDown
            aria-hidden
            className={`size-3 transition-transform ${paramsExpanded ? "rotate-180" : ""}`}
            data-icon="inline-start"
          />
          参数
        </Button>
      ) : null}
      <Button
        aria-label="查看这一条的执行日志"
        className="text-ink-faint hover:text-primary-strong gap-1"
        onClick={() => {
          actions.onOpenLog(row);
        }}
        size="xs"
        variant="ghost"
      >
        <FileText aria-hidden className="size-3" data-icon="inline-start" />
        日志
      </Button>
      {isRetryableTaskStatus(row.status) && actions.onRetry ? (
        <>
          <RetriedTaskLink onOpen={actions.onOpenLog} row={row} />
          <Hint
            label={
              retried ? "该任务已重试过，请查看新任务；确需再次生成请用「复制去重投」" : undefined
            }
            wrap={retried}
          >
            <Button
              aria-label={retried ? "该任务已重试过" : "重试这一条失败任务"}
              className="text-ink-faint hover:text-primary-strong gap-1"
              disabled={busy || retried}
              onClick={() => {
                actions.onRetry?.(row);
              }}
              size="xs"
              variant="ghost"
            >
              重试
            </Button>
          </Hint>
        </>
      ) : null}
      <Button
        aria-label="打开这一条的输出目录"
        className="text-ink-faint hover:text-primary-strong gap-1"
        disabled={busy}
        onClick={() => {
          actions.onOpenFolder(row);
        }}
        size="xs"
        variant="ghost"
      >
        <FolderOpen aria-hidden className="size-3" data-icon="inline-start" />
        输出目录
      </Button>
      <Button
        aria-label="复制去重投（复制这一条的提交内容，回画布改完再投一次）"
        className="text-ink-faint hover:text-primary-strong gap-1"
        disabled={busy}
        onClick={() => {
          actions.onCopy(row);
        }}
        size="xs"
        variant="ghost"
      >
        <Copy aria-hidden className="size-3" data-icon="inline-start" />
        复制去重投
      </Button>
    </div>
  );
};

/** 产物缩略或「无产物」占位。 */
const RecentResultsCover = ({ row }: { row: QueueRow }) =>
  row.cover ? (
    <a
      aria-label={row.outputCount > 1 ? `查看产物（共 ${row.outputCount} 个）` : "查看产物"}
      className="border-border bg-canvas-deep relative mt-0.5 block size-10 shrink-0 overflow-hidden rounded-md border"
      href={row.cover}
      rel="noreferrer"
      target="_blank"
    >
      <MediaThumbnail className="h-full w-full object-cover" src={row.cover} />
      {row.outputCount > 1 ? (
        <span className="text-3xs absolute right-0 bottom-0 rounded-tl bg-black/60 px-1 text-white">
          {row.outputCount}
        </span>
      ) : null}
    </a>
  ) : (
    <span className="border-border text-ink-fainter text-3xs mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-md border border-dashed">
      无产物
    </span>
  );

export const RecentResultsRow = ({
  actions,
  busy,
  paramsExpanded,
  paramsLoading,
  row,
  selected,
  shownParamRows,
}: {
  actions: RecentResultsRowCallbacks;
  busy: boolean;
  paramsExpanded: boolean;
  paramsLoading: boolean;
  row: QueueRow;
  selected: boolean;
  shownParamRows: Array<QueueTaskParamRow>;
}) => {
  const summary = promptSummary(row.prompt);
  const durationMs = queueTaskDurationMs(row);
  return (
    <TableRow className="align-top" data-state={selected ? "selected" : undefined} key={row.id}>
      {actions.onSelect ? (
        <TableCell className="w-10">
          <input
            aria-label={`选择任务 ${row.workflowName}`}
            checked={selected}
            className="accent-primary size-4"
            onChange={() => {
              actions.onSelect?.(row.id);
            }}
            type="checkbox"
          />
        </TableCell>
      ) : null}
      <TableCell className="text-ink-faint text-xs whitespace-nowrap">
        <div className="flex flex-col gap-0.5">
          <TimeAgo fallback="时间未知" value={(row.finishedAt ?? row.createdAt).getTime()} />
          <Hint label={row.id}>
            <span className="text-ink-fainter text-3xs font-mono">{shortTaskId(row.id)}</span>
          </Hint>
        </div>
      </TableCell>
      <TableCell className="min-w-0 whitespace-normal">
        <div className="flex min-w-0 items-start gap-2">
          <RecentResultsCover row={row} />
          <div className="min-w-0">
            <TruncatedText className="text-ink block truncate text-sm">
              {displayValue(row.workflowName)}
            </TruncatedText>
            {summary ? (
              <TruncatedText className="text-ink-faint text-2xs block truncate">
                {summary}
              </TruncatedText>
            ) : null}
            {row.error ? (
              <TruncatedText className="text-danger-strong mt-0.5 block truncate text-xs">
                {row.error}
              </TruncatedText>
            ) : null}
            {paramsExpanded ? (
              <div className="mt-2 min-w-0">
                <QueueParamTable detailLoading={paramsLoading} paramRows={shownParamRows} />
              </div>
            ) : null}
          </div>
        </div>
      </TableCell>
      <TableCell className="whitespace-normal">
        {row.modelName ? (
          <TruncatedText className="bg-subtle text-ink-muted text-2xs inline-block max-w-32 truncate rounded-full px-2 py-0.5">
            {row.modelName}
          </TruncatedText>
        ) : (
          <span className="text-ink-fainter text-xs">{displayValue(null)}</span>
        )}
      </TableCell>
      <TableCell>
        <StatusBadge label={taskStatusLabel(row.status)} status={row.status} />
      </TableCell>
      <TableCell className="text-ink-faint text-right text-xs whitespace-nowrap tabular-nums">
        {displayValue(durationMs === null ? null : formatDurationMs(durationMs))}
      </TableCell>
      <TableCell>
        <RecentResultsRowActions
          actions={actions}
          busy={busy}
          paramsExpanded={paramsExpanded}
          row={row}
        />
      </TableCell>
    </TableRow>
  );
};
