/**
 * 审计写入内核（不引 `server-only`）：Next 进程的 `audit()` 与工坊纯 Node 通道共用同一份
 * 字段口径，避免 `auditLog` 在两条宿主上漂成两套。
 *
 * 字段约定：
 * - `event`：稳定事件名（旧事件保留，新增见 AuditEvent）
 * - `actorType` / `actorId`：human（登录用户）或 ai（自主 run / AI 工具）；AI 必须带 `runId`
 * - `before` / `after`：JSON 文本；无值写 null，不把整包 payload 写进日志
 */
import type { db as AppDb } from "~/server/db";
import { auditLog } from "~/server/db/schema";
import { logger } from "~/lib/core/logger";

export type AuditEvent =
  | "login_failed"
  | "role_changed"
  | "permission_denied"
  | "post_deleted"
  | "data_exported"
  | "task_deleted"
  | "project_deleted"
  | "project_content_saved"
  | "settings_changed"
  | "change_requested"
  | "change_approved"
  | "change_rejected"
  | "share_created"
  | "share_revoked"
  | "share_accessed"
  | "share_denied"
  | "record_created"
  | "record_updated"
  | "record_deleted"
  | "record_approved"
  | "record_rejected"
  | "run_started"
  | "run_paused"
  | "run_resumed"
  | "run_approved"
  | "run_cancelled"
  | "run_finished"
  | "run_failed";

export type AuditActorType = "human" | "ai" | "system";

export type AuditDetails = {
  action?: string;
  actorId?: string | null;
  actorType?: AuditActorType;
  after?: unknown;
  before?: unknown;
  changeRequestId?: string | null;
  objectId?: string;
  objectType?: string;
  outcome?: string;
  projectId?: string | null;
  runId?: string | null;
};

/** 审计写入用的执行器（只取 insert）。 */
export type AuditExecutor = Pick<typeof AppDb, "insert">;

function toJsonText(value: unknown): string | null {
  if (value === undefined || value === null) {
    return null;
  }
  try {
    return JSON.stringify(value);
  } catch {
    return JSON.stringify({ unserializable: true });
  }
}

export async function auditWith(
  exec: AuditExecutor,
  params: {
    details?: AuditDetails;
    event: AuditEvent;
    ip: string;
    meta?: Record<string, unknown>;
    userId: string | null;
  },
): Promise<void> {
  const meta = params.meta ?? {};
  const details = params.details ?? {};
  logger.warn(
    {
      event: params.event,
      userId: params.userId,
      ip: params.ip,
      ...meta,
      actorType: details.actorType,
      actorId: details.actorId,
      runId: details.runId,
      action: details.action,
      objectType: details.objectType,
      objectId: details.objectId,
      outcome: details.outcome,
    },
    "audit",
  );
  await exec.insert(auditLog).values({
    event: params.event,
    userId: params.userId,
    ip: params.ip,
    meta: JSON.stringify(meta),
    actorType: details.actorType ?? null,
    actorId: details.actorId ?? params.userId,
    runId: details.runId ?? null,
    action: details.action ?? null,
    objectType: details.objectType ?? null,
    objectId: details.objectId ?? null,
    projectId: details.projectId ?? null,
    before: toJsonText(details.before),
    after: toJsonText(details.after),
    outcome: details.outcome ?? null,
    changeRequestId: details.changeRequestId ?? null,
  });
}
