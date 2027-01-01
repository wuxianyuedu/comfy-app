"use client";

import { Table, TableBody, TableHead, TableHeader, TableRow } from "~/components/ui/table";

import type { QueueTaskLogTarget } from "./QueueTaskLogModal";
import type { QueueRow } from "./queue-monitor-config";
import type { QueueTaskParamRow } from "./queue-task-params";
import { RecentResultsRow } from "./RecentResultsRow";

const EMPTY_PARAM_ROWS: Array<QueueTaskParamRow> = [];

type RecentResultsTableProps = {
  expandedId: string | null;
  isBusy: (id: string) => boolean;
  onCancel: (row: QueueRow) => void;
  onCopy: (row: QueueRow) => void;
  onOpenFolder: (row: QueueRow) => void;
  onOpenLog: (task: QueueTaskLogTarget) => void;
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
 * 单行与动作组拆到 RecentResultsRow，让本表只管表头与行遍历。
 */
export const RecentResultsTable = (props: RecentResultsTableProps) => {
  const { expandedId, isBusy, paramRows, paramsLoading, rows, selectedIds } = props;
  return (
    <div className="border-border overflow-hidden rounded-xl border">
      <Table className="min-w-215">
        <TableHeader>
          <TableRow className="hover:bg-transparent">
            {props.onSelect ? <TableHead className="w-10">选择</TableHead> : null}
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
            const paramsExpanded = expandedId === row.id;
            return (
              <RecentResultsRow
                actions={props}
                busy={isBusy(row.id)}
                key={row.id}
                paramsExpanded={paramsExpanded}
                paramsLoading={paramsExpanded && paramsLoading}
                row={row}
                selected={selectedIds.has(row.id)}
                shownParamRows={paramsExpanded ? paramRows : EMPTY_PARAM_ROWS}
              />
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
};
