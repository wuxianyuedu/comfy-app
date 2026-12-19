"use client";

import { ChevronDown, Copy, FileText, FolderOpen } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Hint } from "~/components/ui/hint";
import { MediaThumbnail } from "~/components/ui/media-thumbnail";
import { StatusBadge } from "~/components/ui/status-badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "~/components/ui/table";
import { TimeAgo } from "~/components/ui/time-ago";
import { TruncatedText } from "~/components/ui/truncated-text";
import { displayValue } from "~/lib/display-value";
import { formatDurationMs } from "~/lib/progress";
import { taskStatusLabel } from "~/lib/task-state";

import type { QueueRow } from "./queue-monitor-config";
import { promptSummary, queueTaskDurationMs, shortTaskId } from "./queue-monitor-config";
import type { QueueTaskParamRow } from "./queue-task-params";
import { QueueParamTable } from "./QueueMonitorParts";

const EMPTY_PARAM_ROWS: Array<QueueTaskParamRow> = [];

type RecentResultsTableProps = {
  expandedId: string | null;
  isBusy: (id: string) => boolean;
  onCancel: (row: QueueRow) => void;
  onCopy: (row: QueueRow) => void;
  onOpenFolder: (row: QueueRow) => void;
  onOpenLog: (row: QueueRow) => void;
  onRetry?: (row: QueueRow) => void;
  onSelect?: (id: string) => void;
  onToggleParams?: (id: string) => void;
  paramRows: Array<QueueTaskParamRow>;
  paramsLoading: boolean;
  rows: Array<QueueRow>;
  selectedIds: ReadonlySet<string>;
};

/**
 * 最近结果表格：把已结束任务按行列铺开，便于扫读状态/耗时/模型/动作。
 * 交互（展开参数、重试、复制去重投、打开目录/日志）与原列表保持一致。
 */
export const RecentResultsTable = ({
  expandedId,
  isBusy,
  onCancel: _onCancel,
  onCopy,
  onOpenFolder,
  onOpenLog,
  onRetry,
  onSelect,
  onToggleParams,
  paramRows,
  paramsLoading,
  rows,
  selectedIds,
}: RecentResultsTableProps) => {
  // _onCancel 保留签名对齐（最近结果全是终态，不展示取消）；不触发未使用告警。
  void _onCancel;
  return (
    <div className="border-border overflow-hidden rounded-xl border">
      <Table className="min-w-215">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {onSelect ? <TableHead className="w-10">选择</TableHead> : null}
            <TableHead className="w-24">时间</TableHead>
            <TableHead>任务</TableHead>
            <TableHead className="w-36">模型</TableHead>
            <TableHead className="w-24">状态</TableHead>
            <TableHead className="w-24 text-right">耗时</TableHead>
            <TableHead className="w-65 text-right">操作</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((row) => {
            const busy = isBusy(row.id);
            const paramsExpanded = expandedId === row.id;
            const shownParamRows = paramsExpanded ? paramRows : EMPTY_PARAM_ROWS;
            const summary = promptSummary(row.prompt);
            const durationMs = queueTaskDurationMs(row);
            return (
              <TableRow
                className="align-top"
                data-state={selectedIds.has(row.id) ? "selected" : undefined}
                key={row.id}
              >
                {onSelect ? (
                  <TableCell className="w-10">
                    <input
                      aria-label={`选择任务 ${row.workflowName}`}
                      checked={selectedIds.has(row.id)}
                      className="accent-primary size-4"
                      onChange={() => {
                        onSelect(row.id);
                      }}
                      type="checkbox"
                    />
                  </TableCell>
                ) : null}
                <TableCell className="text-ink-faint text-xs whitespace-nowrap">
                  <div className="flex flex-col gap-0.5">
                    <TimeAgo
                      fallback="时间未知"
                      value={(row.finishedAt ?? row.createdAt).getTime()}
                    />
                    <Hint label={row.id}>
                      <span className="text-ink-fainter text-3xs font-mono">
                        {shortTaskId(row.id)}
                      </span>
                    </Hint>
                  </div>
                </TableCell>
                <TableCell className="min-w-0 whitespace-normal">
                  <div className="flex min-w-0 items-start gap-2">
                    {row.cover ? (
                      <a
                        aria-label={
                          row.outputCount > 1 ? `查看产物（共 ${row.outputCount} 个）` : "查看产物"
                        }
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
                    )}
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
                          <QueueParamTable
                            detailLoading={paramsLoading}
                            paramRows={shownParamRows}
                          />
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
                  <div className="flex flex-wrap items-center justify-end gap-1">
                    {onToggleParams ? (
                      <Button
                        aria-expanded={paramsExpanded}
                        aria-label="查看这一条的输入参数"
                        className="text-ink-faint hover:text-primary-strong gap-1"
                        onClick={() => {
                          onToggleParams(row.id);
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
                        onOpenLog(row);
                      }}
                      size="xs"
                      variant="ghost"
                    >
                      <FileText aria-hidden className="size-3" data-icon="inline-start" />
                      日志
                    </Button>
                    {row.status === "FAILED" && onRetry ? (
                      <Button
                        aria-label="重试这一条失败任务"
                        className="text-ink-faint hover:text-primary-strong gap-1"
                        disabled={busy}
                        onClick={() => {
                          onRetry(row);
                        }}
                        size="xs"
                        variant="ghost"
                      >
                        重试
                      </Button>
                    ) : null}
                    <Button
                      aria-label="打开这一条的输出目录"
                      className="text-ink-faint hover:text-primary-strong gap-1"
                      disabled={busy}
                      onClick={() => {
                        onOpenFolder(row);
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
                        onCopy(row);
                      }}
                      size="xs"
                      variant="ghost"
                    >
                      <Copy aria-hidden className="size-3" data-icon="inline-start" />
                      复制去重投
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};
