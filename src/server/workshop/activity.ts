// ── 工坊变更活动流（读 auditLog 的受控读口）────────────────────
// auditLog 是工坊桥写入的唯一留痕表（auditBridgeSave 落 before / after）；
// 这里把 before / after 压成可读摘要，供 MCP 工具 workshop_get_activity 与
// 冲突 / stale 提示共用。纯 Node 可用，不依赖界面侧 server-only 模块。
import { and, desc, eq, gte, lt, or } from "drizzle-orm";

import { clampInt } from "~/lib/clamp";
import { isPlainRecord } from "~/lib/is-record";
import { compareText } from "~/lib/ordered-set";
import { jsonEquals } from "~/lib/production/json-equals";
import { clampText } from "~/lib/text-clamp";
import { auditLog } from "~/server/db/schema";
import { workshopDb } from "./db";
import * as repo from "./repository";
import { updatedAtIso } from "./updated-at";

export type ActivityChange = {
  after: string;
  before: string;
  field: string;
  summary: string;
};

export type ActivityItem = {
  action: string;
  actor: string;
  at: string;
  changes: Array<ActivityChange>;
  objectId: string;
  objectType: string;
  summary: string;
};

export type ActiveActor = {
  actor: string;
  count: number;
  lastActiveAt: string;
  lastActivityAt: string;
};

export type WorkshopActivityInput = {
  actor?: string | undefined;
  before?: string | number | undefined;
  limit?: number | undefined;
  projectId?: string | undefined;
  sessionId?: string | undefined;
  since?: string | number | undefined;
  windowMinutes?: number | undefined;
};

export type WorkshopActivityResult = {
  activeActors: Array<ActiveActor>;
  hasMore: boolean;
  items: Array<ActivityItem>;
  nextBefore: string | null;
  projectId: string | null;
  windowMinutes: number;
};

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;
const DEFAULT_WINDOW_MINUTES = 10;

function parseJsonRecord(text: string | null): Record<string, unknown> | null {
  if (text === null || text.trim() === "") {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(text);
    return isPlainRecord(parsed) ? parsed : null;
  } catch {
    /* catch-ignore: 旧行 / 畸形 before-after 只按无值处理，活动流不因坏行失败 */
    return null;
  }
}

function shortValue(value: unknown): string {
  if (value === undefined) {
    return "（无）";
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "string") {
    return clampText(value.replaceAll(/\s+/g, " ").trim(), { maxLength: 80 });
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }
  if (Array.isArray(value)) {
    return `[${value.length} 项]`;
  }
  try {
    return clampText(JSON.stringify(value), { maxLength: 120 });
  } catch {
    /* catch-ignore: 不可序列化值降级为占位文本 */
    return "{…}";
  }
}

function describeFieldChange(field: string, before: unknown, after: unknown): ActivityChange {
  const beforeText = shortValue(before);
  const afterText = shortValue(after);
  return {
    field,
    before: beforeText,
    after: afterText,
    summary: `${field}: ${beforeText} → ${afterText}`,
  };
}

function arrayById(value: unknown): Map<string, Record<string, unknown>> | null {
  if (!Array.isArray(value)) {
    return null;
  }
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of value) {
    if (isPlainRecord(item) && typeof item["id"] === "string") {
      byId.set(item["id"], item);
    }
  }
  return byId;
}

function describeObjectArrayChange(
  field: string,
  before: unknown,
  after: unknown,
): Array<ActivityChange> {
  const beforeById = arrayById(before);
  const afterById = arrayById(after);
  if (beforeById === null || afterById === null) {
    return [describeFieldChange(field, before, after)];
  }
  const changes: Array<ActivityChange> = [];
  const ids = new Set([...beforeById.keys(), ...afterById.keys()]);
  for (const id of ids) {
    const oldItem = beforeById.get(id);
    const newItem = afterById.get(id);
    if (jsonEquals(oldItem, newItem)) {
      continue;
    }
    if (oldItem === undefined) {
      changes.push({
        field: `${field}:${id}`,
        before: "（无）",
        after: "新增",
        summary: `${field}:${id} 新增`,
      });
      continue;
    }
    if (newItem === undefined) {
      changes.push({
        field: `${field}:${id}`,
        before: "存在",
        after: "（无）",
        summary: `${field}:${id} 删除`,
      });
      continue;
    }
    const keys = new Set([...Object.keys(oldItem), ...Object.keys(newItem)]);
    let described = 0;
    for (const key of keys) {
      if (jsonEquals(oldItem[key], newItem[key])) {
        continue;
      }
      const change = describeFieldChange(`${field}:${id}.${key}`, oldItem[key], newItem[key]);
      changes.push(change);
      described += 1;
      if (described >= 3) {
        break;
      }
    }
    if (described === 0) {
      changes.push({
        field: `${field}:${id}`,
        before: "已修改",
        after: "已修改",
        summary: `${field}:${id} 已修改`,
      });
    }
  }
  return changes;
}

function describeChange(field: string, before: unknown, after: unknown): Array<ActivityChange> {
  if (field === "shots" || field === "characters" || field === "scenes") {
    return describeObjectArrayChange(field, before, after);
  }
  return [describeFieldChange(field, before, after)];
}

/** 把一条 auditLog 的 before / after 压成变更摘要（不把整包 JSON 喂给 AI）。 */
export function summarizeAuditChanges(
  beforeText: string | null,
  afterText: string | null,
): Array<ActivityChange> {
  const before = parseJsonRecord(beforeText);
  const after = parseJsonRecord(afterText);
  if (before === null && after === null) {
    return [];
  }
  const changes: Array<ActivityChange> = [];
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  for (const key of keys) {
    const beforeValue = before?.[key];
    const afterValue = after?.[key];
    if (jsonEquals(beforeValue, afterValue)) {
      continue;
    }
    changes.push(...describeChange(key, beforeValue, afterValue));
  }
  return changes;
}

function actionOf(row: typeof auditLog.$inferSelect): string {
  if (row.action !== null && row.action !== "") {
    return row.action;
  }
  if (row.event === "record_created") {
    return "create";
  }
  if (row.event === "record_updated") {
    return "update";
  }
  return row.event;
}

function actorOf(row: typeof auditLog.$inferSelect): string {
  if (row.actorId !== null && row.actorId !== "") {
    return row.actorId;
  }
  if (row.userId !== null && row.userId !== "") {
    return row.userId;
  }
  return "unknown";
}

function atOf(row: typeof auditLog.$inferSelect): string {
  return updatedAtIso(row.createdAt) ?? new Date(0).toISOString();
}

function summarizeRow(row: typeof auditLog.$inferSelect, changes: Array<ActivityChange>): string {
  if (changes.length > 0) {
    return clampText(changes.map((change) => change.summary).join("；"), { maxLength: 500 });
  }
  const action = actionOf(row);
  const objectType = row.objectType ?? "project";
  const objectId = row.objectId ?? row.projectId ?? "";
  return clampText(`${action} ${objectType}:${objectId}`, { maxLength: 200 });
}

function toActivityItem(row: typeof auditLog.$inferSelect): ActivityItem {
  const changes = summarizeAuditChanges(row.before, row.after);
  return {
    at: atOf(row),
    actor: actorOf(row),
    action: actionOf(row),
    objectType: row.objectType ?? "project",
    objectId: row.objectId ?? row.projectId ?? "",
    summary: summarizeRow(row, changes),
    changes,
  };
}

function parseTime(value: string | number | undefined, field: string): Date | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error(`${field} 不是合法时间：${String(value)}`);
    }
    return new Date(value);
  }
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`${field} 不是合法时间：${value}`);
  }
  return new Date(parsed);
}

async function resolveProjectId(input: WorkshopActivityInput): Promise<string | null> {
  if (input.sessionId !== undefined && input.sessionId !== "") {
    const state = await repo.getSession(input.sessionId);
    if (state === null) {
      throw new Error(`工坊会话不存在：${input.sessionId}`);
    }
    return state.projectId ?? null;
  }
  if (input.projectId !== undefined && input.projectId !== "") {
    return input.projectId;
  }
  throw new Error("需要提供 sessionId 或 projectId 之一");
}

async function loadActiveActors(
  projectId: string,
  windowMinutes: number,
): Promise<Array<ActiveActor>> {
  const windowStart = new Date(Date.now() - windowMinutes * 60_000);
  const rows = await workshopDb
    .select({
      actorId: auditLog.actorId,
      userId: auditLog.userId,
      createdAt: auditLog.createdAt,
    })
    .from(auditLog)
    .where(and(eq(auditLog.projectId, projectId), gte(auditLog.createdAt, windowStart)))
    .orderBy(desc(auditLog.createdAt));
  const byActor = new Map<string, { count: number; lastAt: string }>();
  for (const row of rows) {
    const actor = row.actorId ?? row.userId ?? "unknown";
    const at = updatedAtIso(row.createdAt) ?? new Date(0).toISOString();
    const existing = byActor.get(actor);
    if (existing === undefined) {
      byActor.set(actor, { count: 1, lastAt: at });
    } else {
      existing.count += 1;
      if (at > existing.lastAt) {
        existing.lastAt = at;
      }
    }
  }
  return [...byActor.entries()]
    .map(([actor, value]) => ({
      actor,
      lastActiveAt: value.lastAt,
      lastActivityAt: value.lastAt,
      count: value.count,
    }))
    .sort((a, b) => compareText(b.lastActiveAt, a.lastActiveAt));
}

/** 读取工坊项目的变更活动流 + 在场读数（默认近 10 分钟）。 */
export async function getWorkshopActivity(
  input: WorkshopActivityInput = {},
): Promise<WorkshopActivityResult> {
  const projectId = await resolveProjectId(input);
  const windowMinutes = input.windowMinutes ?? DEFAULT_WINDOW_MINUTES;
  if (projectId === null) {
    return {
      projectId: null,
      items: [],
      activeActors: [],
      hasMore: false,
      nextBefore: null,
      windowMinutes,
    };
  }
  const limit = clampInt(input.limit ?? DEFAULT_LIMIT, 1, MAX_LIMIT);
  const sinceDate = parseTime(input.since, "since");
  const beforeDate = parseTime(input.before, "before");
  const conditions = [eq(auditLog.projectId, projectId)];
  if (sinceDate !== undefined) {
    conditions.push(gte(auditLog.createdAt, sinceDate));
  }
  if (beforeDate !== undefined) {
    conditions.push(lt(auditLog.createdAt, beforeDate));
  }
  if (input.actor !== undefined && input.actor !== "") {
    const actorCondition = or(eq(auditLog.actorId, input.actor), eq(auditLog.userId, input.actor));
    if (actorCondition !== undefined) {
      conditions.push(actorCondition);
    }
  }
  const rows = await workshopDb
    .select()
    .from(auditLog)
    .where(and(...conditions))
    .orderBy(desc(auditLog.createdAt))
    .limit(limit + 1);
  const hasMore = rows.length > limit;
  const items = rows.slice(0, limit).map(toActivityItem);
  const lastAt = items.at(-1)?.at ?? null;
  const activeActors = await loadActiveActors(projectId, windowMinutes);
  return {
    projectId,
    items,
    activeActors,
    hasMore,
    nextBefore: hasMore ? lastAt : null,
    windowMinutes,
  };
}
