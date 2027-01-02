/* sequential-await: 同一事务内按创建顺序逐条批准，前一条落库后才能继续后一条 */
import "server-only";

import { db } from "~/server/db";
import {
  decideChangeWith,
  listAuditRecordsWith,
  listChangeRequestsWith,
  pendingChangesForProjectWith,
  proposeChangeWith,
  type AuditLogRow,
  type AuditRecordFilters,
  type ChangeRequestDb,
  type ChangeRequestRow,
  type ChangeRequestStatus,
  type ContentPatch,
} from "./change-request-core";
import type { AuditActorType } from "./audit-core";

export type {
  AuditRecordFilters,
  ChangeRequestRow,
  ChangeRequestStatus,
  ContentPatch,
} from "./change-request-core";
export { ChangeRequestConflictError } from "./change-request-core";

async function inTransaction<T>(fn: (exec: ChangeRequestDb) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => fn(tx), {
    behavior: "immediate",
  });
}

/**
 * AI 内容写入入口（剧本 / 角色 / 分镜 / 角色重做 / 定向改写）：
 * - 默认（stage / shot / off）：只落 pending 变更单，production 保持旧值，run 随即停在 awaiting_approval；
 * - 显式 auto 审批策略：提案后立刻按同一审批函数通过并生效（仍留「提案 + 批准」两条审计）。
 */
export async function writeAiContentPatch(input: {
  patch: ContentPatch;
  projectId: string;
  reason: string;
  run: { approvalMode?: string; runId?: string };
  userId: string;
}): Promise<{ requestId: string | null; status: "noop" | ChangeRequestStatus }> {
  const autoApprove = input.run.approvalMode === "auto";
  const result = await inTransaction((exec) =>
    proposeChangeWith(exec, {
      userId: input.userId,
      projectId: input.projectId,
      actorType: "ai",
      actorId: "run-engine",
      runId: input.run.runId ?? null,
      reason: input.reason,
      patch: input.patch,
      autoApprove,
      autoDecidedBy: "policy:auto",
      ip: "run-engine",
    }),
  );
  return { status: result.status, requestId: result.request?.id ?? null };
}

export async function proposeHumanChange(input: {
  ip?: string | undefined;
  patch: ContentPatch;
  projectId: string;
  reason: string;
  runId?: string | null | undefined;
  userId: string;
}): Promise<ChangeRequestRow> {
  const result = await inTransaction((exec) =>
    proposeChangeWith(exec, {
      userId: input.userId,
      projectId: input.projectId,
      actorType: "human",
      actorId: input.userId,
      runId: input.runId ?? null,
      reason: input.reason,
      patch: input.patch,
      ip: input.ip,
    }),
  );
  if (!result.request) {
    throw new Error("没有可提交的改动（内容与当前值一致）");
  }
  return result.request;
}

export async function decideChangeRequest(input: {
  decidedBy: string;
  decision: "approve" | "reject";
  ip?: string | undefined;
  note?: string | undefined;
  requestId: string;
  userId: string;
}): Promise<ChangeRequestRow> {
  return inTransaction((exec) =>
    decideChangeWith(exec, {
      requestId: input.requestId,
      userId: input.userId,
      decision: input.decision,
      decidedBy: input.decidedBy,
      actorType: "human",
      note: input.note,
      ip: input.ip,
    }),
  );
}

export async function listChangeRequests(filters: {
  actorType?: AuditActorType | undefined;
  limit?: number | undefined;
  projectId?: string | undefined;
  runId?: string | undefined;
  status?: ChangeRequestStatus | undefined;
  userId: string;
}): Promise<Array<ChangeRequestRow>> {
  return listChangeRequestsWith(db, filters);
}

export async function listAuditRecords(filters: AuditRecordFilters): Promise<Array<AuditLogRow>> {
  return listAuditRecordsWith(db, filters);
}

/**
 * run.approve / MCP approve 的统一前置：把该项目当前 run 的 pending 变更单按创建顺序逐条批准。
 * 只处理 pending；没有 pending 时零写入。返回批准条数。
 */
export async function approvePendingChangesForProject(input: {
  decidedBy: string;
  projectId: string;
  runId?: string | undefined;
  userId: string;
}): Promise<number> {
  return inTransaction(async (exec) => {
    const pending = await pendingChangesForProjectWith(exec, {
      userId: input.userId,
      projectId: input.projectId,
      runId: input.runId,
    });
    for (const request of pending) {
      await decideChangeWith(exec, {
        requestId: request.id,
        userId: input.userId,
        decision: "approve",
        decidedBy: input.decidedBy,
        actorType: "human",
        note: "随 run 审批通过",
      });
    }
    return pending.length;
  });
}

export async function pendingChangesForProject(input: {
  projectId: string;
  runId?: string;
  userId: string;
}): Promise<Array<ChangeRequestRow>> {
  return pendingChangesForProjectWith(db, input);
}
