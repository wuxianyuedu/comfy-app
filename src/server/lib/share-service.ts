import "server-only";

import { randomUUID } from "node:crypto";
import { desc, eq } from "drizzle-orm";

import type { RbacRole } from "~/lib/auth/rbac";

import {
  createShareToken,
  isShareObjectType,
  isSharePermission,
  SHARE_DEFAULT_TTL_SECONDS,
  SHARE_MAX_TTL_SECONDS,
  SHARE_MIN_TTL_SECONDS,
  type ShareObjectType,
  type SharePermission,
} from "~/lib/share-token/token";
import { db } from "~/server/db";
import { shareLink } from "~/server/db/schema";
import { audit } from "~/server/lib/audit";
import { sessionFor, signingSecret, type ShareLinkRow } from "./share-access";
import { resolveShareTargetDetailed, SHARE_SOURCE_PERMISSION } from "./share-target";
import { auditPermissionDenied, createStorageAuthzContext } from "./storage-authz";

export type { ShareLinkRow } from "./share-access";
export type ShareLinkStatus = "active" | "expired" | "revoked";
export type ShareLinkView = ShareLinkRow & { status: ShareLinkStatus };

export class ShareServiceError extends Error {
  readonly code: "BAD_REQUEST" | "NOT_FOUND";

  constructor(message: string, code: "BAD_REQUEST" | "NOT_FOUND" = "BAD_REQUEST") {
    super(message);
    this.name = "ShareServiceError";
    this.code = code;
  }
}

const LOOPBACK_HOST_RE = /^127(?:\.\d{1,3}){3}$/u;
const LOOPBACK_HOSTS = new Set(["localhost", "::1", "[::1]", "0.0.0.0", "::", "[::]"]);

function normalizeShareBase(raw: string | null | undefined, allowLoopback: boolean): string | null {
  const text = (raw ?? "").trim();
  if (text === "") {
    return null;
  }
  try {
    const url = new URL(text);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    if (url.username !== "" || url.password !== "" || url.search !== "" || url.hash !== "") {
      return null;
    }
    const hostname = url.hostname.toLowerCase();
    if (!allowLoopback && (LOOPBACK_HOSTS.has(hostname) || LOOPBACK_HOST_RE.test(hostname))) {
      return null;
    }
    const pathname = url.pathname.replace(/\/+$/u, "");
    return `${url.origin}${pathname}`;
  } catch {
    /* catch-ignore: 非法基址按未配置处理，回退可信来源或相对 path */
    return null;
  }
}

/** 分享基址只认显式公共配置或非环回的可信 Origin；都不成立时只返回相对 path。 */
export function buildShareUrl(token: string, origin?: string | null): string {
  const base =
    normalizeShareBase(process.env["SHARE_PUBLIC_BASE_URL"], false) ??
    normalizeShareBase(origin, false) ??
    "";
  const path = `/share/${encodeURIComponent(token)}`;
  return base === "" ? path : `${base}${path}`;
}

function normalizeShareTtl(seconds: number | undefined): number {
  const ttl = seconds ?? SHARE_DEFAULT_TTL_SECONDS;
  if (!Number.isInteger(ttl) || ttl < SHARE_MIN_TTL_SECONDS || ttl > SHARE_MAX_TTL_SECONDS) {
    throw new ShareServiceError(
      `有效期需在 ${SHARE_MIN_TTL_SECONDS / 60} 分钟到 ${SHARE_MAX_TTL_SECONDS / 86_400} 天之间`,
    );
  }
  return ttl;
}

export function shareStatusOf(row: ShareLinkRow, nowMs: number = Date.now()): ShareLinkStatus {
  if (row.revokedAt !== null) {
    return "revoked";
  }
  return row.expiresAt.getTime() <= nowMs ? "expired" : "active";
}

export type CreateShareLinkInput = {
  expiresInSeconds?: number | undefined;
  headers: Headers;
  objectId: string;
  objectType: string;
  origin?: string | null | undefined;
  permission: string;
  recipient: string;
  userId: string;
  watermark?: boolean | undefined;
};

/** 创建分享链接：校验对象归属与配置 → 落 shareLink 行 → 签发 HMAC 令牌 → 写 share_created 审计。 */
export async function createShareLink(input: CreateShareLinkInput): Promise<{
  createdAt: string;
  expiresAt: string;
  id: string;
  objectId: string;
  objectType: ShareObjectType;
  path: string;
  permission: SharePermission;
  recipient: string;
  token: string;
  url: string;
  watermark: boolean;
}> {
  if (!isShareObjectType(input.objectType)) {
    throw new ShareServiceError("不支持的分享对象类型");
  }
  if (!isSharePermission(input.permission)) {
    throw new ShareServiceError("不支持的分享权限档");
  }
  const recipient = input.recipient.trim();
  if (recipient === "" || recipient.length > 80) {
    throw new ShareServiceError("被分享者标识需为 1~80 个字符");
  }
  const ttlSeconds = normalizeShareTtl(input.expiresInSeconds);
  const watermark = input.watermark ?? true;
  if (input.permission === "view" && !watermark) {
    throw new ShareServiceError("只看权限档必须开启预览水印");
  }
  if (input.objectType === "review_package" && input.permission !== "download") {
    throw new ShareServiceError("评审包只支持可下载权限档，不支持仅预览");
  }
  const resolution = await resolveShareTargetDetailed(
    input.userId,
    input.objectType,
    input.objectId,
  );
  if (resolution.status === "denied") {
    const requiredAction = SHARE_SOURCE_PERMISSION[input.objectType]?.action ?? "view";
    await auditPermissionDenied({
      action: requiredAction,
      headers: input.headers,
      objectId: resolution.info.objectId,
      objectType: resolution.info.objectType,
      path: "/share",
      projectId: resolution.info.projectId,
      reason: resolution.info.reason,
      role: resolution.info.role,
      userId: input.userId,
    });
    throw new ShareServiceError("分享对象不存在或暂无可分享内容", "NOT_FOUND");
  }
  if (resolution.status === "not_found") {
    throw new ShareServiceError("分享对象不存在或暂无可分享内容", "NOT_FOUND");
  }
  const target = resolution.target;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlSeconds * 1000);
  const id = `shr_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const { token } = createShareToken(
    {
      expiresAt: expiresAt.getTime(),
      objectId: input.objectId,
      objectType: input.objectType,
      permission: input.permission,
      recipient,
      shareId: id,
    },
    signingSecret(),
  );
  await db.insert(shareLink).values({
    createdAt: now,
    expiresAt,
    id,
    objectId: input.objectId,
    objectType: input.objectType,
    permission: input.permission,
    projectId: target.projectId,
    recipient,
    updatedAt: now,
    userId: input.userId,
    watermark,
  });
  const auditAfter = {
    expiresAt: expiresAt.toISOString(),
    objectId: input.objectId,
    objectType: input.objectType,
    permission: input.permission,
    recipient,
    watermark,
  };
  await audit(
    "share_created",
    { headers: input.headers, session: sessionFor(input.userId) },
    { path: "/share", project: target.projectId, shareId: id, ...auditAfter },
    {
      action: "create",
      actorId: input.userId,
      actorType: "human",
      after: auditAfter,
      objectId: id,
      objectType: "share_link",
      outcome: "created",
      projectId: target.projectId,
    },
  );
  const path = `/share/${encodeURIComponent(token)}`;
  return {
    createdAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
    id,
    objectId: input.objectId,
    objectType: input.objectType,
    path,
    permission: input.permission,
    recipient,
    token,
    url: buildShareUrl(token, input.origin),
    watermark,
  };
}

/** 列出自己的分享链接（带 active / expired / revoked 状态；不回吐令牌）。 */
export async function listShareLinks(userId: string): Promise<Array<ShareLinkView>> {
  const rows = await db
    .select()
    .from(shareLink)
    .where(eq(shareLink.userId, userId))
    .orderBy(desc(shareLink.createdAt));
  const now = Date.now();
  return rows.map((row) => ({ ...row, status: shareStatusOf(row, now) }));
}

/** 撤销分享链接（软删 revokedAt；已发出的令牌立即失效）。 */
export async function revokeShareLink(input: {
  headers: Headers;
  id: string;
  userId: string;
}): Promise<{ alreadyRevoked: boolean; revoked: boolean }> {
  const rows = await db.select().from(shareLink).where(eq(shareLink.id, input.id)).limit(1);
  const row = rows[0];
  if (!row) {
    return { alreadyRevoked: false, revoked: false };
  }
  if (row.userId !== input.userId) {
    let allowed = false;
    let role: RbacRole | null = null;
    if (row.projectId !== null) {
      const authorizer = await createStorageAuthzContext(input.userId);
      const access = authorizer.checkProject(row.projectId, "edit", "project");
      allowed = access.allowed;
      role = access.role;
    }
    if (!allowed) {
      await auditPermissionDenied({
        action: "edit",
        headers: input.headers,
        objectId: row.id,
        objectType: "share_link",
        path: "/share.revoke",
        projectId: row.projectId,
        reason: "forbidden",
        role,
        userId: input.userId,
      });
      return { alreadyRevoked: false, revoked: false };
    }
  }
  if (row.revokedAt !== null) {
    return { alreadyRevoked: true, revoked: false };
  }
  const now = new Date();
  await db
    .update(shareLink)
    .set({ revokedAt: now, updatedAt: now })
    .where(eq(shareLink.id, row.id));
  await audit(
    "share_revoked",
    { headers: input.headers, session: sessionFor(input.userId) },
    { project: row.projectId, shareId: row.id },
    {
      action: "revoke",
      actorId: input.userId,
      actorType: "human",
      after: { revokedAt: now.toISOString(), status: "revoked" },
      before: { revokedAt: null, status: "active" },
      objectId: row.id,
      objectType: "share_link",
      outcome: "revoked",
      projectId: row.projectId,
    },
  );
  return { alreadyRevoked: false, revoked: true };
}
