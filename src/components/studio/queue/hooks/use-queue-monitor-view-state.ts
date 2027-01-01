"use client";

import { useCallback, useEffect, useMemo } from "react";
import { formatDurationMs } from "~/lib/progress";
import type { QueueModelTreeController } from "./use-queue-model-tree";
import type { QueueMonitorController } from "./use-queue-monitor";
import type { QueueTaskLogTarget } from "../QueueTaskLogModal";
import type { QueueRow } from "../queue-monitor-config";
import {
  averageTerminalDurationMs,
  estimateQueuedWaitMs,
  offlineBannerText,
  offlineEmptyText,
  offlineRunningCardNote,
  runningHintText,
} from "../queue-monitor-config";

export function useQueueMonitorViewState({
  c,
  tree,
}: {
  c: QueueMonitorController;
  tree: QueueModelTreeController;
}) {
  const running = c.running;
  /* 按左树选中的模型过滤三段列表：位次保持真实队列序，不因筛选重排。 */
  const allRows = useMemo(
    () => [...c.runningRows, ...c.queued.map((entry) => entry.row), ...c.recent],
    [c.runningRows, c.queued, c.recent],
  );
  const keepIds = useMemo(() => tree.filterIds(allRows), [tree, allRows]);
  /* 三段过滤都进 memo：700+ 行的队列里，视图每次渲染重扫一遍是白干，
   * 而且新数组身份会击穿下游已 memo 的行组件。 */
  const runningRows = useMemo(
    () => c.runningRows.filter((row) => keepIds.has(row.id)),
    [c.runningRows, keepIds],
  );
  const queued = useMemo(
    () => c.queued.filter((entry) => keepIds.has(entry.row.id)),
    [c.queued, keepIds],
  );
  const recent = useMemo(() => c.recent.filter((row) => keepIds.has(row.id)), [c.recent, keepIds]);
  // 批量选择只作用于当前可见行：搜索/模型筛选变化后，隐藏项不应继续被批量操作。
  const { setVisibleIds } = c;
  useEffect(() => {
    if (!setVisibleIds) {
      return;
    }
    const ids = new Set<string>();
    for (const row of runningRows) {
      ids.add(row.id);
    }
    for (const entry of queued) {
      ids.add(entry.row.id);
    }
    for (const row of recent) {
      ids.add(row.id);
    }
    // oxlint-disable-next-line react-doctor/no-pass-data-to-parent -- 视图层把筛选后的可见行 id 同步给批量选择状态，避免隐藏项被误操作
    setVisibleIds(ids);
  }, [queued, recent, runningRows, setVisibleIds]);
  /* 虚拟列表的项形状在这里定型，位次文案也只算一次。 */
  const avgDurationMs = useMemo(() => averageTerminalDurationMs(c.recent), [c.recent]);
  const runningRemainingMs = c.running?.remainingMs ?? null;
  const queuedRows = useMemo(
    () =>
      queued.map(({ position, row }) => {
        const waitMs = c.paused
          ? null
          : estimateQueuedWaitMs(position, avgDurationMs, runningRemainingMs);
        const etaText = c.paused
          ? "暂停中，不估算"
          : waitMs === null
            ? "预计等待：估算中"
            : `预计等待：约 ${formatDurationMs(waitMs)}（估算）`;
        return {
          etaText,
          leading: position === null ? "排队中" : `第 ${String(position)} 位`,
          row,
        };
      }),
    [avgDurationMs, c.paused, queued, runningRemainingMs],
  );
  const totalQueueEtaText = c.paused
    ? "暂停中，不估算"
    : avgDurationMs === null
      ? "总预计等待：估算中"
      : `总预计等待：约 ${formatDurationMs(
          estimateQueuedWaitMs(c.stats.queued, avgDurationMs, runningRemainingMs) ??
            avgDurationMs * c.stats.queued,
        )}（估算）`;
  /* 空态判据看**未筛选**的全量：筛到一个不剩时不能误报「一条任务都没有」。 */
  const hasAny =
    running !== null || c.runningRows.length > 0 || c.queued.length > 0 || c.recent.length > 0;
  /* 「取消全部」的判据只看**还能取消**的行：终态任务留在「最近结果」里不算。
   * 用 `hasAny` 会让只有历史记录时也亮着按钮，点了只回一句「已取消 0 条」。 */
  const hasActive = running !== null || c.runningRows.length > 0 || c.queued.length > 0;
  const empty = offlineEmptyText();
  const banner = offlineBannerText();
  const runningHint = runningHintText(c.online, c.waitingCount);
  const offlineNote = offlineRunningCardNote();
  /* 树选中的用途收窄到三档（选中为空时给 image，selectedValue 为空串不会误亮叶子）。 */
  const treeKind = tree.selection?.kind;
  const treeCurrentKind: "image" | "video" | "chat" =
    treeKind === "video" || treeKind === "chat" ? treeKind : "image";

  /* 逐行闭包收在行组件自己的 render 里（QueueRowLine 已 memo），视图这里
   * 只传稳定 handler。controller 的六个方法本身是 useCallback 稳定的，逐个
   * 作为依赖：每 2s 的轮询不会换掉这些身份，否则行组件的 memo 等于没写。 */
  const {
    cancel,
    copyForReprint,
    moveToPosition,
    moveUp,
    openFolder,
    openLog,
    retry,
    toggleExpanded,
  } = c;
  const handleToggleParams = useCallback(
    (id: string) => {
      toggleExpanded(id);
    },
    [toggleExpanded],
  );
  const handleCancel = useCallback(
    (row: QueueRow) => {
      cancel(row.id, row.workflowName, row.status);
    },
    [cancel],
  );
  const handleMoveUp = useCallback(
    (row: QueueRow) => {
      void moveUp(row);
    },
    [moveUp],
  );
  const handleMoveToPosition = useCallback(
    (row: QueueRow, position: number) => {
      void moveToPosition(row, position);
    },
    [moveToPosition],
  );
  const handleRetry = useCallback(
    (row: QueueRow) => {
      void retry(row);
    },
    [retry],
  );
  const handleCopy = useCallback(
    (row: QueueRow) => {
      void copyForReprint(row);
    },
    [copyForReprint],
  );
  const handleOpenFolder = useCallback(
    (row: QueueRow) => {
      void openFolder(row);
    },
    [openFolder],
  );
  const handleOpenLog = useCallback(
    (task: QueueTaskLogTarget) => {
      openLog(task);
    },
    [openLog],
  );

  return {
    banner,
    empty,
    handleCancel,
    handleCopy,
    handleMoveToPosition,
    handleMoveUp,
    handleOpenFolder,
    handleOpenLog,
    handleRetry,
    handleToggleParams,
    hasActive,
    hasAny,
    keepIds,
    offlineNote,
    queued,
    queuedRows,
    recent,
    running,
    runningHint,
    runningRows,
    totalQueueEtaText,
    treeCurrentKind,
  };
}
