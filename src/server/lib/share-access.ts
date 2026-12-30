import "server-only";
import { eq } from "drizzle-orm";
import { verifyShareToken, type ShareTokenPayload } from "~/lib/share-token/token";
import { db } from "~/server/db";
import { shareLink } from "~/server/db/schema";
import { audit } from "~/server/lib/audit";
import { resolveShareTarget, type ShareResolvedTarget } from "./share-target";

export type ShareLinkRow = typeof shareLink.$inferSelect;

export type ShareAccessAction = "download" | "open" | "preview";

export type ShareAccessResult =
  | {
      ok: true;
      payload: ShareTokenPayload;
      record: ShareLinkRow;
      target: ShareResolvedTarget;
    }
  | {
      message: string;
      ok: false;
      reason: string;
      record?: ShareLinkRow | undefined;
      status: number;
    };

export function signingSecret(): string {
  const secret = process.env["BETTER_AUTH_SECRET"] ?? "";
  if (secret !== "") {
    return secret;
  }
  if (process.env.NODE_ENV === "production") {
    throw new Error("缺少 BETTER_AUTH_SECRET，无法签发或校验分享令牌");
  }
  return "comfyapp-dev-share-token-secret";
}

export function sessionFor(userId: string): { user: { id: string } } {
  return { user: { id: userId } };
}

async function findShareById(id: string): Promise<ShareLinkRow | null> {
  const rows = await db.select().from(shareLink).where(eq(shareLink.id, id)).limit(1);
  return rows[0] ?? null;
}

function pick<T>(fallback: T, ...candidates: Array<T | null | undefined>): T {
  for (const candidate of candidates) {
    if (candidate !== null && candidate !== undefined) {
      return candidate;
    }
  }
  return fallback;
}

function shareAuditFields(record?: ShareLinkRow, payload?: ShareTokenPayload) {
  return {
    objectId: pick(null, record?.objectId, payload?.oid),
    objectType: pick(null, record?.objectType, payload?.typ),
    permission: pick(null, record?.permission, payload?.perm),
    projectId: pick(null, record?.projectId),
    recipient: pick(null, record?.recipient, payload?.rcpt),
    shareId: pick("unknown", record?.id, payload?.sid),
    userId: pick(null, record?.userId),
    watermark: pick(null, record?.watermark),
  };
}

async function denyAccess(input: {
  action: ShareAccessAction;
  headers: Headers;
  message: string;
  payload?: ShareTokenPayload | undefined;
  reason: string;
  record?: ShareLinkRow | undefined;
  status: number;
}): Promise<ShareAccessResult> {
  const { record } = input;
  const fields = shareAuditFields(record, input.payload);
  await audit(
    "share_denied",
    {
      headers: input.headers,
      session: fields.userId === null ? null : sessionFor(fields.userId),
    },
    {
      action: input.action,
      objectId: fields.objectId,
      objectType: fields.objectType,
      permission: fields.permission,
      reason: input.reason,
      recipient: fields.recipient,
      shareId: fields.shareId,
      watermark: fields.watermark,
    },
    {
      action: input.action,
      actorId: fields.recipient === null ? null : `external:${fields.recipient}`,
      actorType: "human",
      objectId: fields.shareId,
      objectType: "share_link",
      outcome: input.reason,
      projectId: fields.projectId,
    },
  );
  return {
    message: input.message,
    ok: false,
    reason: input.reason,
    status: input.status,
    ...(record ? { record } : {}),
  };
}

function payloadMatchesRow(row: ShareLinkRow, payload: ShareTokenPayload): boolean {
  return (
    row.objectType === payload.typ &&
    row.objectId === payload.oid &&
    row.permission === payload.perm &&
    row.recipient === payload.rcpt &&
    row.expiresAt.getTime() === payload.exp
  );
}

/** 校验分享令牌 + 库内吊销/过期状态 + 权限档；失败返回状态码与原因并写 share_denied 审计。 */
export async function authorizeShareRequest(input: {
  action: ShareAccessAction;
  headers: Headers;
  token: string;
}): Promise<ShareAccessResult> {
  const nowMs = Date.now();
  const verified = verifyShareToken(input.token, signingSecret(), nowMs);
  if (!verified.ok) {
    const record =
      verified.payload === undefined
        ? undefined
        : ((await findShareById(verified.payload.sid)) ?? undefined);
    if (verified.reason === "expired") {
      return denyAccess({
        action: input.action,
        headers: input.headers,
        message: "分享链接已过期",
        payload: verified.payload,
        reason: "expired",
        record,
        status: 410,
      });
    }
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "分享链接无效",
      payload: verified.payload,
      reason: verified.reason,
      record,
      status: 403,
    });
  }
  const record = await findShareById(verified.payload.sid);
  if (!record) {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "分享链接不存在",
      payload: verified.payload,
      reason: "not_found",
      status: 404,
    });
  }
  if (record.revokedAt !== null) {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "分享链接已撤销",
      payload: verified.payload,
      reason: "revoked",
      record,
      status: 410,
    });
  }
  if (record.expiresAt.getTime() <= nowMs) {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "分享链接已过期",
      payload: verified.payload,
      reason: "expired",
      record,
      status: 410,
    });
  }
  if (!payloadMatchesRow(record, verified.payload)) {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "分享链接配置已变更，请重新获取链接",
      payload: verified.payload,
      reason: "invalid_token",
      record,
      status: 403,
    });
  }
  if (input.action === "download" && record.permission !== "download") {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "当前分享链接只允许预览，不可下载母版",
      payload: verified.payload,
      reason: "download_not_allowed",
      record,
      status: 403,
    });
  }
  const target = await resolveShareTarget(record.userId, record.objectType, record.objectId);
  if (!target) {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "分享对象暂不可用",
      payload: verified.payload,
      reason: "object_unavailable",
      record,
      status: 404,
    });
  }
  if (input.action === "preview" && target.media.kind === "archive") {
    return denyAccess({
      action: input.action,
      headers: input.headers,
      message: "评审包只支持下载，不提供视频预览",
      payload: verified.payload,
      reason: "preview_unsupported",
      record,
      status: 409,
    });
  }
  await db
    .update(shareLink)
    .set({ lastAccessedAt: new Date(nowMs) })
    .where(eq(shareLink.id, record.id));
  return { ok: true, payload: verified.payload, record, target };
}

/** 访问阶段失败（如预览渲染失败）也写 share_denied，避免只有成功访问才留痕。 */
export async function recordShareFailure(input: {
  action: ShareAccessAction;
  headers: Headers;
  reason: string;
  result: Extract<ShareAccessResult, { ok: true }>;
}): Promise<void> {
  const { record } = input.result;
  await audit(
    "share_denied",
    { headers: input.headers, session: sessionFor(record.userId) },
    {
      action: input.action,
      outcome: input.reason,
      shareId: record.id,
      permission: record.permission,
      watermark: record.watermark,
      recipient: record.recipient,
    },
    {
      action: input.action,
      actorId: `external:${record.recipient}`,
      actorType: "human",
      objectId: record.id,
      objectType: "share_link",
      outcome: input.reason,
      projectId: record.projectId,
    },
  );
}

/** 成功访问（打开 / 预览 / 下载）写审计，分享侧权限档 / 水印 / 有效期与审计读数一致。 */
export async function recordShareAccess(input: {
  action: ShareAccessAction;
  headers: Headers;
  result: Extract<ShareAccessResult, { ok: true }>;
}): Promise<void> {
  const { record } = input.result;
  const after = {
    expiresAt: record.expiresAt.toISOString(),
    objectId: record.objectId,
    objectType: record.objectType,
    permission: record.permission,
    recipient: record.recipient,
    watermark: record.watermark,
  };
  await audit(
    "share_accessed",
    { headers: input.headers, session: sessionFor(record.userId) },
    { action: input.action, outcome: "allowed", shareId: record.id, ...after },
    {
      action: input.action,
      actorId: `external:${record.recipient}`,
      actorType: "human",
      after,
      objectId: record.id,
      objectType: "share_link",
      outcome: "allowed",
      projectId: record.projectId,
    },
  );
}
