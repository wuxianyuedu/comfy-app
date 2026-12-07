"use client";

import { Ban, Film, Pause, Play, RefreshCcw } from "lucide-react";

import { ViewActions } from "~/components/studio/ViewActions";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Spinner } from "~/components/ui/spinner";
import { TimeAgo } from "~/components/ui/time-ago";

import type { QueueMonitorController } from "./hooks/use-queue-monitor";

/**
 * 顶部操作条：位次读数 + 暂停 / 恢复 + 取消全部 + 刷新（#5055 / #5064）。
 * 从主视图切出只为守住函数长度 400 行硬闸（§12.13）。
 */
export function QueueActionBar({
  cancelAllBusy,
  hasActive,
  lastSyncedAt,
  onOpenVideoQueue,
  pauseBusy,
  paused,
  refresh,
  refreshing,
  requestCancelAll,
  togglePause,
  waitingCount,
}: {
  cancelAllBusy: boolean;
  hasActive: boolean;
  lastSyncedAt: number | null;
  onOpenVideoQueue: () => void;
  pauseBusy: boolean;
  paused: boolean;
  refresh: (showFeedback?: boolean) => void;
  refreshing: boolean;
  requestCancelAll: () => void;
  togglePause: () => void;
  waitingCount: number;
}) {
  return (
    <ViewActions>
      <span className="text-ink-faint text-xs tabular-nums">{`待执行 ${String(waitingCount)}`}</span>
      <span className="text-ink-faint text-xs">
        {lastSyncedAt === null ? (
          "等待同步"
        ) : (
          <>
            最后同步 <TimeAgo value={lastSyncedAt} />
          </>
        )}
      </span>
      {paused ? (
        <span className="bg-warning/10 text-warning-strong rounded-full px-2.5 py-0.5 text-xs font-medium">
          生图已暂停
        </span>
      ) : null}
      <Button
        aria-label={paused ? "恢复生成" : "暂停生成"}
        className="border-border text-ink-faint hover:text-ink-bright h-auto gap-1.5 rounded-lg px-3 py-1.5"
        disabled={pauseBusy}
        onClick={togglePause}
        size="xs"
        variant="outline"
      >
        {paused ? (
          <Play aria-hidden className="size-3" data-icon="inline-start" />
        ) : (
          <Pause aria-hidden className="size-3" data-icon="inline-start" />
        )}
        {paused ? "恢复生成" : "暂停生成"}
      </Button>
      <Button
        aria-label="打开取消全部确认"
        className="border-destructive/40 h-auto gap-1.5 rounded-lg px-3 py-1.5"
        disabled={!hasActive || cancelAllBusy}
        onClick={requestCancelAll}
        size="xs"
        variant="danger"
      >
        <Ban aria-hidden className="size-3" data-icon="inline-start" />
        取消全部
      </Button>
      <Button
        aria-label="打开视频队列"
        className="border-border text-ink-faint hover:text-ink-bright h-auto gap-1.5 rounded-lg px-3 py-1.5"
        onClick={onOpenVideoQueue}
        size="xs"
        variant="outline"
      >
        <Film aria-hidden className="size-3" data-icon="inline-start" />
        视频队列
      </Button>
      <Button
        aria-label="刷新队列"
        className="border-border text-ink-faint hover:text-ink-bright h-auto gap-1.5 rounded-lg px-3 py-1.5"
        disabled={refreshing}
        onClick={() => {
          refresh(true);
        }}
        size="xs"
        variant="outline"
      >
        {refreshing ? (
          <Spinner aria-hidden className="size-3" />
        ) : (
          <RefreshCcw aria-hidden className="size-3" data-icon="inline-start" />
        )}
        刷新
      </Button>
    </ViewActions>
  );
}

/** 「取消全部」二次确认（ISSUE #5064）。 */
export function CancelAllDialog({
  busy,
  onClose,
  onConfirm,
  open,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
}) {
  return (
    <ConfirmDialog
      cancelLabel="返回"
      confirmLabel="取消全部任务"
      danger
      description="将取消当前所有未结束的任务：正在生成的这一条会被中断，排队中的条目一并作废且不可恢复。已经生成的文件不会删除，可在「历史」里查到取消记录。"
      onClose={onClose}
      onConfirm={onConfirm}
      open={open}
      pending={busy}
      title="取消全部任务？"
    />
  );
}

/** #5774：单条取消二次确认。 */
export function CancelSingleDialog({
  busy,
  onClose,
  onConfirm,
  target,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  target: { id: string; label: string; status: string } | null;
}) {
  const running = target?.status === "RUNNING";
  return (
    <ConfirmDialog
      cancelLabel="返回"
      confirmLabel={running ? "确认取消任务" : "确认取消排队任务"}
      danger={running}
      description={
        target === null
          ? ""
          : running
            ? `将取消「${target.label}」：当前生成会被中断且不可恢复，已产出的文件不会删除。`
            : `将取消排队任务「${target.label}」：任务不会再执行，已产出的文件（如有）不会删除。`
      }
      onClose={onClose}
      onConfirm={onConfirm}
      open={target !== null}
      pending={busy}
      title={running ? "取消正在运行的任务？" : "取消这条排队任务？"}
    />
  );
}

/** 批量操作条（已选条目时显示）。 */
export function QueueBatchBar({ c }: { c: QueueMonitorController }) {
  if (c.selectedIds.size === 0) return null;
  return (
    <div className="border-border bg-card mb-3 flex flex-wrap items-center gap-2 rounded-xl border p-2 text-xs">
      <span className="text-ink-muted">已选 {c.selectedIds.size} 条（当前已加载）</span>
      <Button
        className="h-auto px-2 py-1"
        onClick={() => {
          c.selectAllLoaded(
            c.loadedCount > 0
              ? [...c.runningRows, ...c.queued.map((e) => e.row), ...c.recent].map((r) => r.id)
              : [],
          );
        }}
        size="xs"
        variant="outline"
      >
        全选已加载
      </Button>
      <Button
        className="h-auto px-2 py-1"
        disabled={c.cancelAllBusy}
        onClick={() => {
          void c.batchCancel();
        }}
        size="xs"
        variant="outline"
      >
        批量取消排队
      </Button>
      <Button
        className="h-auto px-2 py-1"
        onClick={() => {
          void c.batchMoveToFront();
        }}
        size="xs"
        variant="outline"
      >
        批量提前
      </Button>
      <Button
        className="h-auto px-2 py-1"
        onClick={() => {
          void c.batchRetryFailed();
        }}
        size="xs"
        variant="outline"
      >
        批量重试失败
      </Button>
      <Button className="h-auto px-2 py-1" onClick={c.clearSelection} size="xs" variant="ghost">
        清除选择
      </Button>
    </div>
  );
}

/** 列表底部：加载更多 / 失败重试（#5938）。 */
export function QueueListFooter({ c }: { c: QueueMonitorController }) {
  return (
    <div className="border-border-subtle flex flex-wrap items-center justify-center gap-3 border-t pt-5">
      {c.loading && c.loadedCount === 0 ? (
        <span className="text-ink-muted text-xs" role="status">
          正在读取任务…
        </span>
      ) : c.loadError === null ? (
        <>
          <span className="text-ink-muted text-xs tabular-nums">
            {c.total === null
              ? `已加载 ${c.loadedCount} 个任务`
              : `已加载 ${c.loadedCount} / ${c.total} 个任务`}
            {c.todayOnly ? "（仅今日）" : ""}
          </span>
          {c.hasMore ? (
            <Button
              className="border-border bg-subtle text-ink-strong hover:bg-surface-2 h-auto rounded-lg px-4 py-1.5"
              disabled={c.loadingMore}
              onClick={c.loadMore}
              size="xs"
              variant="outline"
            >
              {c.loadingMore ? "加载中…" : "加载更多"}
            </Button>
          ) : c.loadedCount > 0 ? (
            <span className="text-ink-fainter text-2xs">已全部加载</span>
          ) : null}
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2" role="alert">
          <span className="text-danger-strong text-xs">
            任务加载失败（可能是服务未启动或网络中断）。
          </span>
          <Button
            className="h-auto rounded-lg px-2.5 py-1"
            onClick={() => {
              c.refresh(true);
            }}
            size="xs"
            variant="outline"
          >
            重试
          </Button>
        </div>
      )}
    </div>
  );
}
