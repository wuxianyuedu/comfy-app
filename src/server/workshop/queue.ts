// ── 共享 GPU 队列读数（纯函数 + 类型）────────────────────────
// 任务表 QUEUED / RUNNING 行 + 应用内成片合成账本 → 可读队列快照：
// FIFO 排位、运行中剩余时间、基于历史耗时的预计等待。纯 Node 可用，
// MCP / tRPC / 应用执行器共用同一份口径。
import { asRecord } from "~/lib/is-record";
import { clampInt } from "~/lib/clamp";

export type QueueTaskKind = "compose" | "image" | "tts" | "video";

export type QueueTaskStatus = "pending" | "running";

export type QueueTaskItem = {
  actor: string;
  etaSeconds?: number | undefined;
  kind: QueueTaskKind;
  progress: number;
  queuePosition: number;
  shotId: string | null;
  startedAt: string | null;
  status: QueueTaskStatus;
  taskId: string;
};

export type WorkshopQueueStatus = {
  activeCount: number;
  generatedAt: string;
  items: Array<QueueTaskItem>;
  queuedCount: number;
  runningCount: number;
  tasks: Array<QueueTaskItem>;
};

export type QueueTaskRow = {
  claimedAt: Date | number | string | null;
  createdAt: Date | number | string;
  finishedAt: Date | number | string | null;
  id: string;
  params: unknown;
  priority: number;
  progress: number;
  projectId: string | null;
  shotId: string | null;
  sortOrder: number;
  status: string;
  type: string;
  userId?: string | null | undefined;
  workflowName: string;
};

export type QueueHistoryRow = {
  claimedAt: Date | number | string | null;
  createdAt: Date | number | string;
  finishedAt: Date | number | string | null;
  type: string;
  workflowName: string;
};

export type ComposeQueueEntry = {
  actor?: string | undefined;
  projectId?: string | null | undefined;
  sessionId: string;
  startedAt: Date | number | string;
  status: "failed" | "pending" | "running" | "succeeded";
  taskId: string;
};

export type BuildQueueInput = {
  activeTasks: Array<QueueTaskRow>;
  composeTasks?: Array<ComposeQueueEntry> | undefined;
  history?: Array<QueueHistoryRow> | undefined;
  now?: Date | undefined;
  projectId?: string | null | undefined;
};

const ROUGH_SECONDS: Record<QueueTaskKind, number> = {
  compose: 120,
  image: 30,
  tts: 30,
  video: 600,
};

const HISTORY_SAMPLE = 20;
const MAX_PROGRESS = 100;

function timeMs(value: Date | number | string | null | undefined): number | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.getTime();
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

function isoOf(value: Date | number | string | null | undefined): string | null {
  const ms = timeMs(value);
  return ms === null ? null : new Date(ms).toISOString();
}

function actorOfParams(params: unknown): string {
  const record = asRecord(params);
  if (record === null) {
    return "workshop-bridge";
  }
  for (const key of ["actor", "actorId", "agent", "agentId"]) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  const meta = asRecord(record["meta"]);
  if (meta !== null) {
    for (const key of ["agent", "actor", "actorId"]) {
      const value = meta[key];
      if (typeof value === "string" && value.trim() !== "") {
        return value.trim();
      }
    }
  }
  return "workshop-bridge";
}

/** 任务类型 / 工作流名 → 队列 kind（image / video / compose / tts）。 */
export function classifyQueueKind(type: string, workflowName = ""): QueueTaskKind {
  const token = `${type} ${workflowName}`.toUpperCase();
  if (/COMPOSE|合成/.test(token)) {
    return "compose";
  }
  if (/TTS|AUDIO|VOICE|LIPSYNC|配音/.test(token)) {
    return "tts";
  }
  if (/T2V|I2V|FLF|VIDEO|2V|2VA|视频/.test(token)) {
    return "video";
  }
  return "image";
}

function averageDurations(history: ReadonlyArray<QueueHistoryRow>): Map<QueueTaskKind, number> {
  const samples = new Map<QueueTaskKind, Array<number>>();
  for (const row of history) {
    const finished = timeMs(row.finishedAt);
    const started = timeMs(row.claimedAt) ?? timeMs(row.createdAt);
    if (finished === null || started === null) {
      continue;
    }
    const seconds = (finished - started) / 1000;
    if (!Number.isFinite(seconds) || seconds <= 0) {
      continue;
    }
    const kind = classifyQueueKind(row.type, row.workflowName);
    const list = samples.get(kind) ?? [];
    list.push(seconds);
    if (list.length > HISTORY_SAMPLE) {
      list.shift();
    }
    samples.set(kind, list);
  }
  const averages = new Map<QueueTaskKind, number>();
  for (const [kind, values] of samples) {
    if (values.length === 0) {
      continue;
    }
    const sum = values.reduce((total, value) => total + value, 0);
    const average = sum / values.length;
    if (Number.isFinite(average) && average > 0) {
      averages.set(kind, average);
    }
  }
  return averages;
}

function durationFor(kind: QueueTaskKind, averages: ReadonlyMap<QueueTaskKind, number>): number {
  return averages.get(kind) ?? ROUGH_SECONDS[kind];
}

function progressOf(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return clampInt(value, 0, MAX_PROGRESS);
}

function compareQueued(a: QueueTaskRow, b: QueueTaskRow): number {
  if (a.priority !== b.priority) {
    return b.priority - a.priority;
  }
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  const aCreated = timeMs(a.createdAt) ?? 0;
  const bCreated = timeMs(b.createdAt) ?? 0;
  if (aCreated !== bCreated) {
    return aCreated - bCreated;
  }
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function etaOrUndefined(value: number): number | undefined {
  if (!Number.isFinite(value)) {
    return undefined;
  }
  return Math.max(0, Math.round(value));
}

function buildItem(
  row: QueueTaskRow,
  queuePosition: number,
  etaSeconds: number | undefined,
): QueueTaskItem {
  return {
    actor: actorOfParams(row.params),
    ...(etaSeconds === undefined ? {} : { etaSeconds }),
    kind: classifyQueueKind(row.type, row.workflowName),
    progress: progressOf(row.progress),
    queuePosition,
    shotId: row.shotId,
    startedAt: isoOf(row.claimedAt),
    status: row.status === "RUNNING" ? "running" : "pending",
    taskId: row.id,
  };
}

/** 由任务行 / 历史耗时 / 合成账本生成队列快照（FIFO 排位 + 预计等待）。 */
export function buildQueueSnapshot(input: BuildQueueInput): WorkshopQueueStatus {
  const nowMs = input.now?.getTime() ?? Date.now();
  const projectId = input.projectId ?? null;
  const averages = averageDurations(input.history ?? []);
  const activeTasks = input.activeTasks.filter(
    (row) =>
      (row.status === "QUEUED" || row.status === "RUNNING") &&
      (projectId === null || row.projectId === projectId),
  );
  const runningRows = activeTasks
    .filter((row) => row.status === "RUNNING")
    .sort((a, b) => (timeMs(a.claimedAt) ?? 0) - (timeMs(b.claimedAt) ?? 0));
  const queuedRows = activeTasks.filter((row) => row.status === "QUEUED").sort(compareQueued);

  const runningItems: Array<QueueTaskItem> = [];
  let runningRemaining = 0;
  for (const row of runningRows) {
    const kind = classifyQueueKind(row.type, row.workflowName);
    const total = durationFor(kind, averages);
    const started = timeMs(row.claimedAt) ?? timeMs(row.createdAt);
    const elapsed = started === null ? 0 : Math.max(0, (nowMs - started) / 1000);
    const remaining = Math.max(0, total - elapsed);
    runningRemaining += remaining;
    runningItems.push(buildItem(row, 0, etaOrUndefined(remaining)));
  }

  const queuedItems: Array<QueueTaskItem> = [];
  let queuedAhead = 0;
  for (const [index, row] of queuedRows.entries()) {
    const kind = classifyQueueKind(row.type, row.workflowName);
    const own = durationFor(kind, averages);
    const eta = runningRemaining + queuedAhead + own;
    queuedItems.push(buildItem(row, index, etaOrUndefined(eta)));
    queuedAhead += own;
  }

  const composeEntries = (input.composeTasks ?? []).filter(
    (entry) =>
      (entry.status === "running" || entry.status === "pending") &&
      (projectId === null || entry.projectId === projectId),
  );
  const composeItems: Array<QueueTaskItem> = composeEntries.map((entry) => {
    const started = timeMs(entry.startedAt);
    const elapsed = started === null ? 0 : Math.max(0, (nowMs - started) / 1000);
    const remaining = Math.max(0, ROUGH_SECONDS.compose - elapsed);
    return {
      actor: entry.actor ?? "workshop-bridge",
      ...(etaOrUndefined(remaining) === undefined ? {} : { etaSeconds: etaOrUndefined(remaining) }),
      kind: "compose",
      progress: 0,
      queuePosition: 0,
      shotId: null,
      startedAt: isoOf(entry.startedAt),
      status: entry.status === "running" ? "running" : "pending",
      taskId: entry.taskId,
    };
  });

  const items = [...runningItems, ...composeItems, ...queuedItems];
  return {
    activeCount: items.length,
    generatedAt: new Date(nowMs).toISOString(),
    items,
    queuedCount: queuedItems.length,
    runningCount: runningItems.length + composeItems.length,
    tasks: items,
  };
}

/** 单个任务在队列中的读数（完成 / 不存在时返回 undefined，不造 NaN）。 */
export function queueInfoForTask(
  snapshot: WorkshopQueueStatus,
  taskId: string,
): { etaSeconds?: number; queuePosition: number } | undefined {
  const item = snapshot.items.find((entry) => entry.taskId === taskId);
  if (item === undefined) {
    return undefined;
  }
  return {
    ...(item.etaSeconds === undefined ? {} : { etaSeconds: item.etaSeconds }),
    queuePosition: item.queuePosition,
  };
}
