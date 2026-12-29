import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

import { isRecord } from "~/lib/is-record";

/** FR-TM-05 分享令牌的签名与校验（纯函数，唯一口径）。
 *
 * 令牌格式：`base64url(payloadJson).base64url(hmacSha256)`。
 * payload 自带对象 / 权限档 / 过期时间，服务端每次都验签 + 查 `shareLink` 行（吊销状态），
 * 因此库里的吊销立即生效，不需要给已发出的链接换 token。
 */
export const SHARE_OBJECT_TYPES = ["film", "shot", "review_package"] as const;
export type ShareObjectType = (typeof SHARE_OBJECT_TYPES)[number];

export const SHARE_PERMISSIONS = ["view", "download"] as const;
export type SharePermission = (typeof SHARE_PERMISSIONS)[number];

/** 有效期默认 24 小时，允许 5 分钟 ~ 30 天。 */
export const SHARE_DEFAULT_TTL_SECONDS = 24 * 60 * 60;
export const SHARE_MIN_TTL_SECONDS = 5 * 60;
export const SHARE_MAX_TTL_SECONDS = 30 * 24 * 60 * 60;

export type ShareTokenPayload = {
  exp: number;
  oid: string;
  perm: SharePermission;
  rcpt: string;
  sid: string;
  typ: ShareObjectType;
  v: 1;
};

export type ShareTokenResult =
  | { ok: true; payload: ShareTokenPayload }
  | { ok: false; payload?: ShareTokenPayload; reason: "bad_signature" | "expired" | "malformed" };

export function isShareObjectType(value: unknown): value is ShareObjectType {
  return typeof value === "string" && (SHARE_OBJECT_TYPES as ReadonlyArray<string>).includes(value);
}

export function isSharePermission(value: unknown): value is SharePermission {
  return typeof value === "string" && (SHARE_PERMISSIONS as ReadonlyArray<string>).includes(value);
}

function isPayload(value: unknown): value is ShareTokenPayload {
  if (!isRecord(value)) {
    return false;
  }
  return (
    value["v"] === 1 &&
    typeof value["sid"] === "string" &&
    value["sid"] !== "" &&
    isShareObjectType(value["typ"]) &&
    typeof value["oid"] === "string" &&
    value["oid"] !== "" &&
    isSharePermission(value["perm"]) &&
    typeof value["rcpt"] === "string" &&
    typeof value["exp"] === "number" &&
    Number.isFinite(value["exp"])
  );
}

function signatureOf(payloadPart: string, secret: string): string {
  return createHmac("sha256", secret).update(payloadPart).digest("base64url");
}

function safeEqualText(left: string, right: string): boolean {
  const a = Buffer.from(left, "utf8");
  const b = Buffer.from(right, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 签发令牌；`payload.exp` 是毫秒时间戳。 */
export function signShareToken(payload: ShareTokenPayload, secret: string): string {
  const payloadPart = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${payloadPart}.${signatureOf(payloadPart, secret)}`;
}

export function verifyShareToken(
  token: string,
  secret: string,
  nowMs: number = Date.now(),
): ShareTokenResult {
  const parts = token.split(".");
  if (parts.length !== 2 || parts[0] === "" || parts[1] === "") {
    return { ok: false, reason: "malformed" };
  }
  const [payloadPart, signaturePart] = parts;
  if (!safeEqualText(signatureOf(payloadPart ?? "", secret), signaturePart ?? "")) {
    return { ok: false, reason: "bad_signature" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadPart ?? "", "base64url").toString("utf8"));
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (!isPayload(parsed)) {
    return { ok: false, reason: "malformed" };
  }
  if (nowMs >= parsed.exp) {
    return { ok: false, payload: parsed, reason: "expired" };
  }
  return { ok: true, payload: parsed };
}

export function createShareToken(
  input: {
    expiresAt: number;
    objectId: string;
    objectType: ShareObjectType;
    permission: SharePermission;
    recipient: string;
    shareId: string;
  },
  secret: string,
): { payload: ShareTokenPayload; token: string } {
  const payload: ShareTokenPayload = {
    exp: input.expiresAt,
    oid: input.objectId,
    perm: input.permission,
    rcpt: input.recipient,
    sid: input.shareId,
    typ: input.objectType,
    v: 1,
  };
  return { payload, token: signShareToken(payload, secret) };
}
