"use client";

import { useState } from "react";
import { Ban, Film, Pause, Play, RefreshCcw } from "lucide-react";

import { ViewActions } from "~/components/studio/panels/ViewActions";
import { Button } from "~/components/ui/button";
import { ConfirmDialog } from "~/components/ui/confirm-dialog";
import { Spinner } from "~/components/ui/spinner";
import { TimeAgo } from "~/components/ui/time-ago";

import type { QueueMonitorController } from "./hooks/use-queue-monitor";

/**
 * 顶部操作条：位次读数 + 暂停 / 恢复 + 取消全部 + 刷新（#5055 / #5064）。
 * 从主视图切出只为守住函数长度 400 行硬闸（§12.13）。
 */
export const QueueActionBar = ({
  cancelAllBusy,
  hasActive,
  lastSyncedAt,
  onOpenVideoQueue,
  pauseBusy,
  paused,
  pauseKnown,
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
  pauseKnown?: boolean | undefined;
  refresh: (showFeedback?: boolean) => void;
  refreshing: boolean;
  requestCancelAll: () => void;
  togglePause: () => void;
  waitingCount: number;
}) => {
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
        className="border-border text-ink-faint hover:text-ink-bright gap-1.5 rounded-lg px-3"
        disabled={pauseBusy || pauseKnown === false}
        onClick={togglePause}
        size="xs"
        variant="outline"
      >
        {paused ? (
          <Play aria-hidden className="size-3" data-icon="inline-start" />
        ) : (
          <Pause aria-hidden className="size-3" data-icon="inline-start" />
        )}
        {pauseKnown === false ? "暂停状态读取中" : paused ? "恢复生成" : "暂停生成"}
      </Button>
      <Button
        aria-label="打开取消全部确认"
        className="border-destructive/40 gap-1.5 rounded-lg px-3"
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
        className="border-border text-ink-faint hover:text-ink-bright gap-1.5 rounded-lg px-3"
        onClick={onOpenVideoQueue}
        size="xs"
        variant="outline"
      >
        <Film aria-hidden className="size-3" data-icon="inline-start" />
        视频队列
      </Button>
      <Button
        aria-label="刷新队列"
        className="border-border text-ink-faint hover:text-ink-bright gap-1.5 rounded-lg px-3"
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
};

/** 「取消全部」二次确认（ISSUE #5064）。 */
export const CancelAllDialog = ({
  busy,
  onClose,
  onConfirm,
  open,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  open: boolean;
}) => {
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
};

/** #5774：单条取消二次确认。 */
export const CancelSingleDialog = ({
  busy,
  onClose,
  onConfirm,
  target,
}: {
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
  target: { id: string; label: string; status: string } | null;
}) => {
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
};

/** 批量操作条（已选条目时显示）。 */
export const QueueBatchBar = ({ c }: { c: QueueMonitorController }) => {
  /* 「批量取消」的确认弹窗（替换 hook 里的 `window.confirm`，ISSUE #6444）。
   * 选中条数在弹窗里点名：它既是「要取消几条」的读数，也是「选错了没有」的核对面。 */
  const [confirmBatchCancel, setConfirmBatchCancel] = useState(false);
  if (c.selectedIds.size === 0) {
    return null;
  }
  const selectedQueuedCount = c.selectedQueuedCount ?? 0;
  const selectedFailedCount = c.selectedFailedCount ?? 0;
  return (
    <div className="border-border bg-card mb-3 flex flex-wrap items-center gap-2 rounded-xl border p-2 text-xs">
      <span className="text-ink-muted">
        已选 {c.selectedIds.size} 条（可取消排队 {c.selectedQueuedCount} 条 / 可重试失败{" "}
        {c.selectedFailedCount} 条）
      </span>
      <Button
        className="px-2"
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
        className="px-2"
        disabled={c.cancelAllBusy || selectedQueuedCount === 0}
        onClick={() => {
          setConfirmBatchCancel(true);
        }}
        size="xs"
        variant="outline"
      >
        批量取消排队
      </Button>
      <ConfirmDialog
        cancelLabel="返回"
        confirmLabel="确认取消"
        danger
        description={
          selectedQueuedCount === 0
            ? "选中项里没有仍在排队的任务 —— 正在运行的任务请逐条取消（行为不同：会中断生成）。"
            : `将取消选中的 ${String(selectedQueuedCount)} 条排队任务：它们不会再执行，已产出的文件（如有）不会删除。`
        }
        onClose={() => {
          setConfirmBatchCancel(false);
        }}
        onConfirm={() => {
          setConfirmBatchCancel(false);
          void c.batchCancel();
        }}
        open={confirmBatchCancel}
        pending={c.cancelAllBusy}
        title="批量取消排队任务？"
      />
      <Button
        className="px-2"
        disabled={c.cancelAllBusy || selectedQueuedCount === 0}
        onClick={() => {
          void c.batchMoveToFront();
        }}
        size="xs"
        variant="outline"
      >
        批量提前
      </Button>
      <Button
        className="px-2"
        disabled={selectedFailedCount === 0}
        onClick={() => {
          void c.batchRetryFailed();
        }}
        size="xs"
        variant="outline"
      >
        批量重试失败
      </Button>
      <Button className="px-2" onClick={c.clearSelection} size="xs" variant="ghost">
        清除选择
      </Button>
    </div>
  );
};

/** 列表底部：加载更多 / 失败重试（#5938）。 */
export const QueueListFooter = ({ c }: { c: QueueMonitorController }) => {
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
              className="border-border bg-subtle text-ink-strong hover:bg-surface-2 rounded-lg px-4"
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
            className="rounded-lg px-2.5"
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
};
