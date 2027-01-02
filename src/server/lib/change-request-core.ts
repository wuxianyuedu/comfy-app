/**
 * FR-TM-04 改动变更单内核（不引 `server-only`）：Next 与工坊纯 Node 通道共用一套
 * 「提案 → 审批/驳回 → 生效/留痕」语义。数据库由调用方传入（Next 的 `db` / MCP 的 `workshopDb`），
 * 审批事务由外层包装器开启，本模块只做查询与写语句。
 */
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq } from "drizzle-orm";
import { clampInt } from "~/lib/clamp";
import { isRecord } from "~/lib/is-record";
import { logger } from "~/lib/core/logger";
import { syncProductionEntities } from "~/lib/core/production-entities";
import type { db as AppDb } from "~/server/db";
import { auditLog, changeRequest, production } from "~/server/db/schema";
import { parseJsonColumn } from "~/server/db/json-columns";
import { auditWith, type AuditActorType } from "./audit-core";
import {
  changedOnly,
  contentFieldsOf,
  parsePatchText,
  pickPatch,
  statusOf,
  type ChangeRequestStatus,
  type ContentPatch,
} from "./change-request-fields";

export type ChangeRequestDb = Pick<typeof AppDb, "delete" | "insert" | "select" | "update">;
export type { ChangeRequestStatus, ContentPatch } from "./change-request-fields";
export type ChangeRequestRow = typeof changeRequest.$inferSelect;

/** 审批时提案基线（request.before）与当前内容不一致 —— 拒批并保留 pending。 */
export class ChangeRequestConflictError extends Error {
  readonly fields: Array<string>;
  constructor(fields: Array<string>, current: ContentPatch) {
    const summary = fields.map((field) => `${field}=${summaryOf(fieldValue(current, field))}`);
    super(
      `变更单基线已过期：${fields.join("、")} 在提案后已被修改（当前值摘要：${summary.join("；")}）；请重新提案或确认后再覆盖`,
    );
    this.name = "ChangeRequestConflictError";
    this.fields = fields;
  }
}

function summaryOf(value: unknown): string {
  const text = JSON.stringify(value ?? null) ?? "null";
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

function fieldValue(fields: ContentPatch, field: string): unknown {
  switch (field) {
    case "scriptMarkdown": {
      return fields.scriptMarkdown;
    }
    case "scriptReview": {
      return fields.scriptReview;
    }
    case "characters": {
      return fields.characters;
    }
    case "scenes": {
      return fields.scenes;
    }
    case "shots": {
      return fields.shots;
    }
    default: {
      return undefined;
    }
  }
}

/** 审批前校验 patch 覆盖到的每个字段：提案时 before 必须仍等于当前值。 */
function assertBaselineMatches(
  request: ChangeRequestRow,
  currentContent: ContentPatch,
  patch: ContentPatch,
): void {
  const parsedBefore = safeParse(request.before);
  const before = isRecord(parsedBefore) ? parsedBefore : {};
  const conflicts = Object.keys(patch).filter(
    (field) =>
      JSON.stringify(before[field] ?? null) !==
      JSON.stringify(fieldValue(currentContent, field) ?? null),
  );
  if (conflicts.length > 0) {
    throw new ChangeRequestConflictError(conflicts, currentContent);
  }
}
export type AuditLogRow = typeof auditLog.$inferSelect;
export type ProposeChangeInput = {
  actorId?: string | null | undefined;
  actorType: AuditActorType;
  /** 仅显式 auto 审批策略可用：提案与审批同一调用内完成，仍各留一条审计。 */
  autoApprove?: boolean | undefined;
  autoDecidedBy?: string | undefined;
  ip?: string | undefined;
  patch: ContentPatch;
  projectId: string;
  reason: string;
  runId?: string | null | undefined;
  userId: string;
};

export type DecisionInput = {
  actorType?: AuditActorType | undefined;
  decidedBy: string;
  decision: "approve" | "reject";
  ip?: string | undefined;
  note?: string | undefined;
  requestId: string;
  userId: string;
};

function jsonText(value: unknown): string {
  return JSON.stringify(value ?? null);
}

async function readProduction(exec: ChangeRequestDb, projectId: string) {
  const rows = await exec.select().from(production).where(eq(production.id, projectId)).limit(1);
  return rows[0];
}

function toPatchValues(projectId: string, patch: ContentPatch): Record<string, unknown> {
  const values: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.scriptMarkdown !== undefined) {
    values["scriptMarkdown"] = patch.scriptMarkdown;
  }
  if (patch.scriptReview !== undefined) {
    values["scriptReview"] = parseJsonColumn(
      "production.scriptReview",
      patch.scriptReview,
      projectId,
    );
  }
  if (patch.characters !== undefined) {
    values["characters"] = parseJsonColumn("production.characters", patch.characters, projectId);
  }
  if (patch.scenes !== undefined) {
    values["scenes"] = parseJsonColumn("production.scenes", patch.scenes, projectId);
  }
  if (patch.shots !== undefined) {
    values["shots"] = parseJsonColumn("production.shots", patch.shots, projectId);
  }
  return values;
}

async function syncPatchEntities(
  exec: ChangeRequestDb,
  projectId: string,
  patch: ContentPatch,
): Promise<void> {
  if (patch.scenes !== undefined || patch.shots !== undefined) {
    await syncProductionEntities(exec, projectId, {
      scenes: patch.scenes,
      shots: patch.shots,
    });
  }
}

/**
 * 提案：当前行是 before，合并 patch 得到 after；只有字段真的变了才落一行 pending。
 * `autoApprove` 也要先写 pending 再走同一审批函数，确保两步审计都在。
 */
export async function proposeChangeWith(
  exec: ChangeRequestDb,
  input: ProposeChangeInput,
): Promise<
  { request: null; status: "noop" } | { request: ChangeRequestRow; status: ChangeRequestStatus }
> {
  const row = await readProduction(exec, input.projectId);
  if (!row) {
    throw new Error(`找不到生产数据：${input.projectId}`);
  }
  const patch = pickPatch(input.patch);
  if (Object.keys(patch).length === 0) {
    return { status: "noop", request: null };
  }
  const beforeAll = contentFieldsOf(row);
  const afterAll: ContentPatch = { ...beforeAll, ...patch };
  const before = changedOnly(beforeAll, afterAll);
  if (Object.keys(before).length === 0) {
    return { status: "noop", request: null };
  }
  const id = randomUUID();
  const now = new Date();
  const inserted = await exec
    .insert(changeRequest)
    .values({
      id,
      userId: row.userId,
      projectId: input.projectId,
      objectType: "project_content",
      objectId: input.projectId,
      action: "update",
      actorType: input.actorType,
      actorId: input.actorId ?? null,
      runId: input.runId ?? null,
      reason: input.reason,
      patch: jsonText(patch),
      before: jsonText(before),
      after: jsonText(afterAll),
      status: "pending",
      createdAt: now,
      updatedAt: now,
    })
    .returning();
  const request = inserted[0];
  if (!request) {
    throw new Error("变更单写入失败");
  }
  await auditWithSafe(exec, {
    event: "change_requested",
    userId: input.userId,
    ip: input.ip ?? "unknown",
    meta: { project: input.projectId, reason: input.reason, fields: Object.keys(before) },
    details: {
      actorType: input.actorType,
      actorId: input.actorId ?? input.userId,
      runId: input.runId ?? null,
      action: "propose_change",
      objectType: "project_content",
      objectId: input.projectId,
      projectId: input.projectId,
      before,
      after: afterAll,
      outcome: "pending",
      changeRequestId: id,
    },
  });
  if (input.autoApprove === true) {
    const approved = await decideChangeWith(exec, {
      requestId: id,
      userId: input.userId,
      decision: "approve",
      decidedBy: input.autoDecidedBy ?? "policy:auto",
      actorType: "system",
      note: "auto 审批策略自动通过",
      ip: input.ip,
    });
    return { status: statusOf(approved.status), request: approved };
  }
  return { status: "pending", request };
}

async function auditWithSafe(
  exec: ChangeRequestDb,
  params: Parameters<typeof auditWith>[1],
): Promise<void> {
  try {
    await auditWith(exec, params);
  } catch (error: unknown) {
    logger.warn({ err: error, event: params.event }, "变更单审计落库失败，已跳过");
  }
}

/**
 * 审批/驳回：批准才把 patch 写进 production，且以审批瞬间的最新行为底；驳回一行不改。
 * 对象级 RBAC 由路由层决定谁可调用；数据层按变更单 / 项目定位，不再以操作者 userId 过滤。
 */
export async function decideChangeWith(
  exec: ChangeRequestDb,
  input: DecisionInput,
): Promise<ChangeRequestRow> {
  const rows = await exec
    .select()
    .from(changeRequest)
    .where(eq(changeRequest.id, input.requestId))
    .limit(1);
  const request = rows[0];
  if (!request) {
    throw new Error(`变更单不存在：${input.requestId}`);
  }
  if (request.status !== "pending") {
    return request;
  }
  const now = new Date();
  if (input.decision === "reject") {
    const updated = await exec
      .update(changeRequest)
      .set({
        status: "rejected",
        decidedBy: input.decidedBy,
        decisionNote: input.note ?? "",
        decidedAt: now,
        updatedAt: now,
      })
      .where(eq(changeRequest.id, request.id))
      .returning();
    await auditWithSafe(exec, {
      event: "change_rejected",
      userId: input.userId,
      ip: input.ip ?? "unknown",
      meta: {
        project: request.projectId,
        reason: input.note ?? "",
        requestReason: request.reason,
        changeRequestId: request.id,
      },
      details: {
        actorType: input.actorType ?? "human",
        actorId: input.decidedBy,
        runId: request.runId,
        action: "reject",
        objectType: request.objectType,
        objectId: request.objectId,
        projectId: request.projectId,
        before: safeParse(request.after),
        after: null,
        outcome: "rejected",
        changeRequestId: request.id,
      },
    });
    return updated[0] ?? { ...request, status: "rejected" };
  }

  const current = await readProduction(exec, request.projectId);
  if (!current) {
    throw new Error(`项目生产数据已不存在，无法应用变更单：${request.projectId}`);
  }
  const patch = parsePatchText(request.patch);
  const currentContent = contentFieldsOf(current);
  assertBaselineMatches(request, currentContent, patch);
  const updatedContent: ContentPatch = { ...currentContent, ...patch };
  await exec
    .update(production)
    .set(toPatchValues(request.projectId, patch))
    .where(eq(production.id, request.projectId));
  await syncPatchEntities(exec, request.projectId, patch);
  const updated = await exec
    .update(changeRequest)
    .set({
      status: "approved",
      decidedBy: input.decidedBy,
      decisionNote: input.note ?? "",
      decidedAt: now,
      updatedAt: now,
    })
    .where(eq(changeRequest.id, request.id))
    .returning();
  const before = changedOnly(currentContent, updatedContent);
  await auditWithSafe(exec, {
    event: "change_approved",
    userId: input.userId,
    ip: input.ip ?? "unknown",
    meta: {
      project: request.projectId,
      changeRequestId: request.id,
      reason: input.note ?? "",
      fields: Object.keys(before),
    },
    details: {
      actorType: input.actorType ?? "human",
      actorId: input.decidedBy,
      runId: request.runId,
      action: "approve",
      objectType: request.objectType,
      objectId: request.objectId,
      projectId: request.projectId,
      before,
      after: updatedContent,
      outcome: "applied",
      changeRequestId: request.id,
    },
  });
  return updated[0] ?? { ...request, status: "approved" };
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return {};
  }
}

export async function listChangeRequestsWith(
  exec: ChangeRequestDb,
  filters: {
    actorType?: AuditActorType | undefined;
    limit?: number | undefined;
    projectId?: string | undefined;
    runId?: string | undefined;
    status?: ChangeRequestStatus | undefined;
    userId: string;
  },
): Promise<Array<ChangeRequestRow>> {
  const conditions = filters.projectId
    ? [eq(changeRequest.projectId, filters.projectId)]
    : [eq(changeRequest.userId, filters.userId)];
  if (filters.status) {
    conditions.push(eq(changeRequest.status, filters.status));
  }
  if (filters.actorType) {
    conditions.push(eq(changeRequest.actorType, filters.actorType));
  }
  if (filters.runId) {
    conditions.push(eq(changeRequest.runId, filters.runId));
  }
  return exec
    .select()
    .from(changeRequest)
    .where(and(...conditions))
    .orderBy(desc(changeRequest.createdAt))
    .limit(clampInt(filters.limit ?? 50, 1, 200));
}

export async function pendingChangesForProjectWith(
  exec: ChangeRequestDb,
  input: { projectId: string; runId?: string | undefined; userId: string },
): Promise<Array<ChangeRequestRow>> {
  const conditions = [
    eq(changeRequest.projectId, input.projectId),
    eq(changeRequest.status, "pending"),
  ];
  if (input.runId) {
    conditions.push(eq(changeRequest.runId, input.runId));
  }
  return exec
    .select()
    .from(changeRequest)
    .where(and(...conditions))
    .orderBy(asc(changeRequest.createdAt));
}

export type AuditRecordFilters = {
  actorId?: string | undefined;
  actorType?: AuditActorType | undefined;
  event?: string | undefined;
  limit?: number | undefined;
  objectId?: string | undefined;
  objectType?: string | undefined;
  projectId?: string | undefined;
  runId?: string | undefined;
  userId: string;
};

export async function listAuditRecordsWith(
  exec: ChangeRequestDb,
  filters: AuditRecordFilters,
): Promise<Array<typeof auditLog.$inferSelect>> {
  const conditions = filters.projectId
    ? [eq(auditLog.projectId, filters.projectId)]
    : [eq(auditLog.userId, filters.userId)];
  if (filters.objectType) {
    conditions.push(eq(auditLog.objectType, filters.objectType));
  }
  if (filters.objectId) {
    conditions.push(eq(auditLog.objectId, filters.objectId));
  }
  if (filters.actorType) {
    conditions.push(eq(auditLog.actorType, filters.actorType));
  }
  if (filters.actorId) {
    conditions.push(eq(auditLog.actorId, filters.actorId));
  }
  if (filters.runId) {
    conditions.push(eq(auditLog.runId, filters.runId));
  }
  if (filters.event) {
    conditions.push(eq(auditLog.event, filters.event));
  }
  return exec
    .select()
    .from(auditLog)
    .where(and(...conditions))
    .orderBy(desc(auditLog.createdAt))
    .limit(clampInt(filters.limit ?? 50, 1, 200));
}

export function parseChangePatch(text: string): unknown {
  return safeParse(text);
}
