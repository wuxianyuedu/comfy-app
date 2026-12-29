"use client";

// 队列行动作组：参数 / 日志 / 排序 / 重试 / 输出目录 / 复制去重投 / 取消。
// 从 QueueRowParts 拆出以收窄行组件 props、降低圈复杂度。

import { useState } from "react";
import { ArrowUp, ChevronDown, Copy, FileText, FolderOpen, X } from "lucide-react";

import { Button } from "~/components/ui/button";
import { isRetryableTaskStatus, isTerminalTaskStatus } from "~/lib/task-state";

import { QueueMoveToPositionDialog } from "./QueueMoveToPositionDialog";
import type { QueueRow } from "./queue-monitor-config";

export type QueueRowActionCallbacks = {
  onCancel: (row: QueueRow) => void;
  onCopy: (row: QueueRow) => void;
  onMoveToPosition?: ((row: QueueRow, position: number) => void) | undefined;
  onMoveUp: (row: QueueRow) => void;
  onOpenFolder: (row: QueueRow) => void;
  onOpenLog: (row: QueueRow) => void;
  onRetry?: ((row: QueueRow) => void) | undefined;
  onToggleParams?: ((id: string) => void) | undefined;
};

export const QueueRowActions = ({
  actions,
  busy,
  paramsExpanded,
  row,
}: {
  actions: QueueRowActionCallbacks;
  busy: boolean;
  paramsExpanded: boolean;
  row: QueueRow;
}) => {
  const terminal = isTerminalTaskStatus(row.status);
  const [moveToPositionOpen, setMoveToPositionOpen] = useState(false);
  const { onCancel, onCopy, onMoveToPosition, onMoveUp, onOpenFolder, onOpenLog, onRetry } =
    actions;
  return (
    <span className="flex shrink-0 items-center gap-2">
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
      {/* 排队中还没有开始执行，没有日志可看：只在跑动 / 终态给入口。 */}
      {terminal || row.status === "RUNNING" ? (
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
      ) : null}
      {/* 只有真正排队中的行能调顺序：运行中 / 终态没有这个按钮，服务端也只认 QUEUED。 */}
      {row.status === "QUEUED" ? (
        <>
          <Button
            aria-label="把这一条提前到队首"
            className="text-ink-faint hover:text-primary-strong gap-1"
            disabled={busy}
            onClick={() => {
              onMoveUp(row);
            }}
            size="xs"
            variant="ghost"
          >
            <ArrowUp aria-hidden className="size-3" data-icon="inline-start" />
            {busy ? "处理中" : "提前"}
          </Button>
          {onMoveToPosition ? (
            <Button
              aria-label="移到…（指定位置）"
              className="text-ink-faint hover:text-primary-strong gap-1"
              disabled={busy}
              onClick={() => {
                setMoveToPositionOpen(true);
              }}
              size="xs"
              variant="ghost"
            >
              移到…
            </Button>
          ) : null}
          {onMoveToPosition && moveToPositionOpen ? (
            <QueueMoveToPositionDialog
              onClose={() => {
                setMoveToPositionOpen(false);
              }}
              onSubmit={(position) => {
                setMoveToPositionOpen(false);
                onMoveToPosition(row, position);
              }}
              rowLabel={row.workflowName}
            />
          ) : null}
        </>
      ) : null}
      {terminal ? (
        <>
          {isRetryableTaskStatus(row.status) && onRetry ? (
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
        </>
      ) : (
        <Button
          aria-label="取消这一条"
          className="text-ink-faint hover:text-primary-strong gap-1"
          disabled={busy}
          onClick={() => {
            onCancel(row);
          }}
          size="xs"
          variant="ghost"
        >
          <X aria-hidden className="size-3" data-icon="inline-start" />
          {busy ? "处理中" : "取消"}
        </Button>
      )}
    </span>
  );
};
