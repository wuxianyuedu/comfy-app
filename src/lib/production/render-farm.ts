/**
 * FR-TM-07 Render Farm 纯判据（浏览器 / Node 双端可加载，无 IO、无时钟读取）：
 *   · 节点能力 / 心跳在线 / 实测速率归一；
 *   · 领活配额（全局 / 项目 / 用户 / 时段）与优先级候选选择；
 *   · 夜间批量执行窗口（本地时钟 HH:MM，支持跨午夜与星期过滤）。
 *
 * 真正写库与领取在仓储 / 派发层；成本估算在 `render-farm-cost.ts`。
 */
import { z } from "zod";

import { asRecord } from "~/lib/is-record";

const HHMM_RE = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/** 节点心跳超过该时长未更新视为离线（宿主默认 5s 一跳，留足抖动窗口）。 */
export const RENDER_NODE_ONLINE_TTL_MS = 30_000;

/** 节点能力声明（显存 / 已装模型 / 并发）。 */
export type RenderNodeCapabilities = {
  gpuCount: number;
  maxConcurrency: number;
  models: Array<string>;
  vramMb: number;
};

/** 节点实测速率（用于成本估算标定）。 */
export type RenderNodeRates = {
  apiCallsPerGeneration?: number;
  gpuSecondsPerImage?: number;
  gpuSecondsPerVideo?: number;
};

/** 节点行（仓储读出的规范化形状）。 */
export type RenderNodeRecord = {
  bootId: string;
  capabilities: RenderNodeCapabilities;
  id: string;
  lastSeenAt: Date;
  name: string;
  rates: RenderNodeRates;
};

/** 节点心跳写入输入。 */
export type RenderNodeHeartbeatInput = {
  bootId?: string;
  capabilities?: unknown;
  name?: string;
  nodeId: string;
  rates?: unknown;
  seenAt?: Date;
};

/** 夜间批量 / 执行窗口：本地时钟 HH:MM，days 为 0(周日)~6(周六)，空数组 = 每天。 */
export type ExecutionWindow = {
  days: Array<number>;
  end: string;
  start: string;
};

export const executionWindowInputSchema = z.object({
  days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  end: z.string().regex(HHMM_RE, "结束时间需为 HH:MM"),
  start: z.string().regex(HHMM_RE, "开始时间需为 HH:MM"),
});

export type ExecutionWindowInput = z.input<typeof executionWindowInputSchema>;

/** 配额配置（缺项 = 不限制；timeWindows 在时段内额外限 activeTotal）。 */
export type FarmTimeWindowQuota = {
  end: string;
  maxActive?: number;
  start: string;
};

export type FarmQuotaPolicy = {
  maxActiveByProject?: Record<string, number>;
  maxActiveByUser?: Record<string, number>;
  maxActiveTotal?: number;
  timeWindows?: Array<FarmTimeWindowQuota>;
};

/** 领活候选（领取前判决用）。 */
export type FarmCandidate = {
  id: string;
  priority: number;
  projectId: string | null;
  type: string;
  userId: string;
};

/** 当前 RUNNING 任务用量快照。 */
export type FarmUsageSnapshot = {
  activeByProject: Record<string, number>;
  activeByUser: Record<string, number>;
  activeTotal: number;
};

/** 正在跑的任务归属行（只需要这两列算配额）。 */
export type FarmActiveTaskRow = {
  projectId: string | null;
  userId: string;
};

function finitePositive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function finiteNonNegativeInt(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}

function parseClockMinutes(value: string): number {
  const [hours, minutes] = value.split(":");
  return Number(hours) * 60 + Number(minutes);
}

function isWithinClockRange(start: string, end: string, now: Date): boolean {
  if (!HHMM_RE.test(start) || !HHMM_RE.test(end)) {
    return true;
  }
  const startMin = parseClockMinutes(start);
  const endMin = parseClockMinutes(end);
  if (startMin === endMin) {
    return true;
  }
  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  return nowMin >= startMin || nowMin < endMin;
}

/** 外部 JSON → 执行窗口；非法形状返回 null（不阻断既有 run）。 */
export function normalizeExecutionWindow(raw: unknown): ExecutionWindow | null {
  if (raw === null || raw === undefined) {
    return null;
  }
  const parsed = executionWindowInputSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const days = [...new Set(parsed.data.days ?? [])].sort((a, b) => a - b);
  return { days, end: parsed.data.end, start: parsed.data.start };
}

/** 当前本地时刻是否在窗口内（按窗口开启日判 days；跨午夜时次日凌晨仍算前一日）。 */
export function isWithinExecutionWindow(window: ExecutionWindow | null, now: Date): boolean {
  if (window === null) {
    return true;
  }
  if (!isWithinClockRange(window.start, window.end, now)) {
    return false;
  }
  if (window.days.length === 0) {
    return true;
  }
  const startMin = parseClockMinutes(window.start);
  const endMin = parseClockMinutes(window.end);
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const afterMidnight = startMin > endMin && nowMin >= 0 && nowMin < endMin;
  const activeDay = afterMidnight ? (now.getDay() + 6) % 7 : now.getDay();
  return window.days.includes(activeDay);
}

/** 窗口外停点理由；窗口内返回 null。 */
export function executionWindowStopReason(
  window: ExecutionWindow | null,
  now: Date,
): string | null {
  if (isWithinExecutionWindow(window, now)) {
    return null;
  }
  const daysText = window && window.days.length > 0 ? `（星期 ${window.days.join(",")}）` : "";
  return `执行窗口外（${window?.start ?? ""}–${window?.end ?? ""}${daysText}，本地时间）：停在下一个付费动作之前；窗口内点继续即可放行`;
}

function readStringArray(value: unknown): Array<string> {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: Array<string> = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() !== "") {
      out.push(item);
    }
  }
  return out;
}

/** 节点能力宽容归一：缺省 1 卡 / 1 并发 / 0 显存 / 空模型表。 */
export function normalizeRenderNodeCapabilities(raw: unknown): RenderNodeCapabilities {
  const rec = asRecord(raw);
  if (!rec) {
    return { gpuCount: 1, maxConcurrency: 1, models: [], vramMb: 0 };
  }
  return {
    gpuCount: Math.max(1, finiteNonNegativeInt(rec["gpuCount"], 1)),
    maxConcurrency: Math.max(1, finiteNonNegativeInt(rec["maxConcurrency"], 1)),
    models: readStringArray(rec["models"]),
    vramMb: finiteNonNegativeInt(rec["vramMb"], 0),
  };
}

/** 节点实测速率归一：只保留正数，缺项即「没量到」。 */
export function normalizeRenderNodeRates(raw: unknown): RenderNodeRates {
  const rec = asRecord(raw);
  if (!rec) {
    return {};
  }
  const api = finitePositive(rec["apiCallsPerGeneration"]);
  const image = finitePositive(rec["gpuSecondsPerImage"]);
  const video = finitePositive(rec["gpuSecondsPerVideo"]);
  return {
    ...(api === undefined ? {} : { apiCallsPerGeneration: api }),
    ...(image === undefined ? {} : { gpuSecondsPerImage: image }),
    ...(video === undefined ? {} : { gpuSecondsPerVideo: video }),
  };
}

/** 心跳节点是否在线（lastSeenAt 距今不超过 TTL）。 */
export function isRenderNodeOnline(
  node: Pick<RenderNodeRecord, "lastSeenAt">,
  now: Date = new Date(),
  ttlMs: number = RENDER_NODE_ONLINE_TTL_MS,
): boolean {
  const age = now.getTime() - node.lastSeenAt.getTime();
  return age >= 0 && age <= ttlMs;
}

function readPositiveRecord(raw: unknown): Record<string, number> | undefined {
  const rec = asRecord(raw);
  if (!rec) {
    return undefined;
  }
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(rec)) {
    const positive = finitePositive(value);
    if (key !== "" && positive !== undefined) {
      out[key] = Math.floor(positive);
    }
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

function readTimeWindows(raw: unknown): Array<FarmTimeWindowQuota> | undefined {
  if (!Array.isArray(raw)) {
    return undefined;
  }
  const windows: Array<FarmTimeWindowQuota> = [];
  for (const item of raw) {
    const rec = asRecord(item);
    if (rec === null) {
      continue;
    }
    const start = typeof rec["start"] === "string" ? rec["start"] : "";
    const end = typeof rec["end"] === "string" ? rec["end"] : "";
    if (!HHMM_RE.test(start) || !HHMM_RE.test(end)) {
      continue;
    }
    const maxActive = finitePositive(rec["maxActive"]);
    windows.push({
      end,
      ...(maxActive === undefined ? {} : { maxActive: Math.floor(maxActive) }),
      start,
    });
  }
  return windows.length === 0 ? undefined : windows;
}

/** 配额配置宽容归一：非法条目丢弃，缺项 = 不限制。 */
export function normalizeFarmQuotaPolicy(raw: unknown): FarmQuotaPolicy {
  const rec = asRecord(raw);
  if (!rec) {
    return {};
  }
  const total = finitePositive(rec["maxActiveTotal"]);
  const byProject = readPositiveRecord(rec["maxActiveByProject"]);
  const byUser = readPositiveRecord(rec["maxActiveByUser"]);
  const timeWindows = readTimeWindows(rec["timeWindows"]);
  return {
    ...(total === undefined ? {} : { maxActiveTotal: Math.floor(total) }),
    ...(byProject === undefined ? {} : { maxActiveByProject: byProject }),
    ...(byUser === undefined ? {} : { maxActiveByUser: byUser }),
    ...(timeWindows === undefined ? {} : { timeWindows }),
  };
}

/** 由 RUNNING 任务归属行汇总配额用量。 */
export function farmUsageFromActiveRows(rows: ReadonlyArray<FarmActiveTaskRow>): FarmUsageSnapshot {
  const activeByProject: Record<string, number> = {};
  const activeByUser: Record<string, number> = {};
  let activeTotal = 0;
  for (const row of rows) {
    activeTotal += 1;
    activeByUser[row.userId] = (activeByUser[row.userId] ?? 0) + 1;
    if (row.projectId !== null && row.projectId !== "") {
      activeByProject[row.projectId] = (activeByProject[row.projectId] ?? 0) + 1;
    }
  }
  return { activeByProject, activeByUser, activeTotal };
}

function totalQuotaReason(usage: FarmUsageSnapshot, policy: FarmQuotaPolicy): string | null {
  if (policy.maxActiveTotal === undefined || usage.activeTotal < policy.maxActiveTotal) {
    return null;
  }
  return `全局在跑配额已满（${usage.activeTotal}/${policy.maxActiveTotal}）`;
}

function projectQuotaReason(
  candidate: FarmCandidate,
  usage: FarmUsageSnapshot,
  policy: FarmQuotaPolicy,
): string | null {
  const projectId = candidate.projectId;
  const limit = projectId ? policy.maxActiveByProject?.[projectId] : undefined;
  if (projectId === null || limit === undefined) {
    return null;
  }
  const active = usage.activeByProject[projectId] ?? 0;
  return active >= limit ? `项目配额已满（${active}/${limit}）` : null;
}

function userQuotaReason(
  candidate: FarmCandidate,
  usage: FarmUsageSnapshot,
  policy: FarmQuotaPolicy,
): string | null {
  const limit = policy.maxActiveByUser?.[candidate.userId];
  if (limit === undefined) {
    return null;
  }
  const active = usage.activeByUser[candidate.userId] ?? 0;
  return active >= limit ? `用户配额已满（${active}/${limit}）` : null;
}

function timeWindowQuotaReasons(
  usage: FarmUsageSnapshot,
  policy: FarmQuotaPolicy,
  now: Date,
): Array<string> {
  const reasons: Array<string> = [];
  for (const window of policy.timeWindows ?? []) {
    if (
      window.maxActive !== undefined &&
      isWithinClockRange(window.start, window.end, now) &&
      usage.activeTotal >= window.maxActive
    ) {
      reasons.push(
        `时段配额已满（${window.start}–${window.end}：${usage.activeTotal}/${window.maxActive}）`,
      );
    }
  }
  return reasons;
}

function quotaDenialReasons(
  candidate: FarmCandidate,
  usage: FarmUsageSnapshot,
  policy: FarmQuotaPolicy,
  now: Date,
): Array<string> {
  const reasons: Array<string> = [];
  for (const reason of [
    totalQuotaReason(usage, policy),
    projectQuotaReason(candidate, usage, policy),
    userQuotaReason(candidate, usage, policy),
  ]) {
    if (reason !== null) {
      reasons.push(reason);
    }
  }
  reasons.push(...timeWindowQuotaReasons(usage, policy, now));
  return reasons;
}

/** 单条候选是否允许领取；返回空数组 = 允许。 */
export function farmQuotaDenialReasons(
  candidate: FarmCandidate,
  usage: FarmUsageSnapshot,
  policy: FarmQuotaPolicy,
  now: Date = new Date(),
): Array<string> {
  return quotaDenialReasons(candidate, usage, policy, now);
}

/** 按优先级从候选里选第一条未被配额挡住的；没有返回 null（候选留在 QUEUED）。 */
export function pickFarmCandidate(
  candidates: ReadonlyArray<FarmCandidate>,
  usage: FarmUsageSnapshot,
  policy: FarmQuotaPolicy,
  now: Date = new Date(),
): FarmCandidate | null {
  const ordered = [...candidates].sort((a, b) => b.priority - a.priority);
  for (const candidate of ordered) {
    if (quotaDenialReasons(candidate, usage, policy, now).length === 0) {
      return candidate;
    }
  }
  return null;
}
