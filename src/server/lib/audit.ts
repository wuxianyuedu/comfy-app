import "server-only";

import { db } from "~/server/db";
import { logger } from "~/server/lib/logger";
import { auditWith, type AuditDetails, type AuditEvent } from "./audit-core";
import { resolveAuditIp } from "./audit-ip";

export type { AuditActorType, AuditDetails, AuditEvent } from "./audit-core";

/**
 * 审计日志（安全事件留痕）：登录失败、提权、删除、导出、AI 变更单与所有 tRPC/REST 写操作。
 * 先打结构化日志再落库；审计写入失败绝不阻塞主流程。before/after 结构化落列，不整包进日志。
 * 用法：await audit("login_failed", { session, headers }, { email }, { actorType: "human" })
 */
export async function audit(
  event: AuditEvent,
  ctx: {
    headers: Headers;
    session: { user?: { id: string } } | null;
  },
  meta: Record<string, unknown> = {},
  details: AuditDetails = {},
): Promise<void> {
  const ip = resolveAuditIp(ctx.headers);
  const userId = ctx.session?.user?.id ?? null;
  try {
    await auditWith(db, { event, userId, ip, meta, details });
  } catch (error: unknown) {
    // 审计失败不能影响主流程，只记日志
    logger.error({ error, event }, "audit_write_failed");
  }
}
