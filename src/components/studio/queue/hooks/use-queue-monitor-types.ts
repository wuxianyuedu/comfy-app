"use client";

// 队列与运行 · 契约层（#6471 从 `use-queue-monitor` 拆出）：
// 分页常量、状态筛选 → 查询参数的映射，以及视图只消费的那两份形状。
// 本文件不引 React / tRPC —— 任何一层都能安全引用它。

import type { RouterOutputs } from "~/trpc/react";

import type { QueueTaskLogTarget } from "../QueueTaskLogModal";
import type { QueueRow, QueueStats, QueueStatusFilter } from "../queue-monitor-config";
import type { queueTaskParamRows } from "../queue-task-params";
import type { useTaskLogStream } from "./use-task-log-stream";

export const QUEUE_PAGE_SIZE = 60;
export const QUEUE_STATUS_QUERY: Record<QueueStatusFilter, string | undefined> = {
  active: "QUEUED,RUNNING",
  all: undefined,
  cancelled: "CANCELLED",
  failed: "FAILED,TIMEOUT",
  queued: "QUEUED",
  running: "RUNNING",
  succeeded: "SUCCEEDED",
  terminal: "SUCCEEDED,FAILED,TIMEOUT,CANCELLED",
};

/** 正在跑那条的展示卡（数值都已算成字符串或百分比，视图只渲染）。 */
export type RunningCardView = {
  elapsedText: string;
  id: string;
  modelText: string;
  nodeText: string;
  progressPct: number;
  progressValue: number | null;
  /** 平均速度（`12.58 it/s`）；步数或耗时拿不到时「—」。 */
  rateText: string;
  remainingMs: number | null;
  remainingText: string;
  startedAt: number;
  /** 采样步数（`553/8196`）；progressNode 没带时「—」。 */
  stepsText: string;
  workflowName: string;
};

export type QueueMonitorController = {
  batchCancel: () => Promise<void>;
  batchMoveToFront: () => Promise<void>;
  batchRetryFailed: () => Promise<void>;
  cancel: (id: string, label: string, status?: string) => void;
  cancelAllBusy: boolean;
  cancelAllOpen: boolean;
  cancelConfirm: { id: string; label: string; status: string } | null;
  clearSelection: () => void;
  /** 清除「仅今日」时间范围（状态筛选保留）。 */
  clearTodayFilter: () => void;
  closeCancelAll: () => void;
  closeCancelConfirm: () => void;
  closeLog: () => void;
  confirmCancel: () => Promise<void>;
  confirmCancelAll: () => Promise<void>;
  copyForReprint: (row: QueueRow) => Promise<void>;
  detailError: string | null;
  detailLoading: boolean;
  expandedId: string | null;
  hasMore: boolean;
  isBusy: (id: string) => boolean;
  lastSyncedAt: number | null;
  loadedCount: number;
  loadError: string | null;
  loading: boolean;
  loadingMore: boolean;
  loadMore: () => void;
  logRow: QueueTaskLogTarget | null;
  matchedCount: number;
  moveToPosition: (row: QueueRow, targetPosition: number) => Promise<void>;
  moveUp: (row: QueueRow) => Promise<void>;
  online: boolean;
  openFolder: (row: QueueRow) => Promise<void>;
  openLog: (task: QueueTaskLogTarget) => void;
  paramRows: Array<ReturnType<typeof queueTaskParamRows>[number]>;
  pauseBusy: boolean;
  paused: boolean;
  pauseKnown?: boolean;
  queued: Array<{ position: number | null; row: QueueRow }>;
  recent: Array<QueueRow>;
  refresh: (showFeedback?: boolean) => void;
  refreshError: string | null;
  refreshing: boolean;
  requestCancel: (id: string, label: string, status: string) => void;
  requestCancelAll: () => void;
  retry: (row: QueueRow) => Promise<void>;
  retryDetail: () => void;
  running: RunningCardView | null;
  runningDetail: Pick<
    NonNullable<RouterOutputs["task"]["detail"]>,
    "id" | "modelName" | "params" | "prompt" | "status" | "workflowName"
  > | null;
  runningLogs: ReturnType<typeof useTaskLogStream>["logs"];
  runningRows: Array<QueueRow>;
  runningSettled: ReturnType<typeof useTaskLogStream>["settled"];
  search: string;
  selectAllLoaded: (ids?: Array<string>) => void;
  selectedFailedCount?: number;
  selectedIds: Set<string>;
  selectedQueuedCount?: number;
  /** 今日完成 / 失败卡：同时设置状态与今日范围。 */
  selectTodayFilter: (filter: "succeeded" | "failed") => void;
  setSearch: (value: string) => void;
  setStatusFilter: (value: QueueStatusFilter) => void;
  setVisibleIds?: (ids: ReadonlySet<string>) => void;
  stats: QueueStats;
  statusFilter: QueueStatusFilter;
  /** 当前列表是否只看今日（时间范围来自「今日完成 / 今日失败」卡）。 */
  todayOnly: boolean;
  toggleExpanded: (id: string) => void;
  togglePause: () => void;
  toggleSelect: (id: string) => void;
  total: number | null;
  waitingCount: number;
};
