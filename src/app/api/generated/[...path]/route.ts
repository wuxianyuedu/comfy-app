import { promises as fs } from "node:fs";
import path from "node:path";
import type { NextRequest } from "next/server";

import { sniffContentType } from "~/lib/media/mime-ext";
import { casSha256FromSegments } from "~/lib/media/output-layout";
import { casObjectDiskPath, generatedRoot, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { serveFileResponse } from "~/server/lib/file-stream-response";
import { auditPermissionDenied, createStorageAuthzContext } from "~/server/lib/storage-authz";
import { requireRequestUser } from "~/server/auth/request-user";

/**
 * `/api/generated/[...path]` — 任务产物文件流（登录页与登录开关已移除，无会话按演示用户处理）。
 * 边界：路径穿越解析后必须仍在产物根内；产物根不在 `public/` 下（否则静态直发绕过全部判定）。
 * CAS 逻辑地址（`objects/sha256/<前两位>/<完整 sha256>`）只认 64 位小写 hex 的规范形状，
 * 无扩展名对象按文件头给 `Content-Type`；历史 `/api/generated/...` 路径继续可读。
 * 产物不可变 → 长缓存安全但必须 `private`；Range 按 RFC 7233 单档 206/416/忽略回 200。
 * 分段/整档/缓存头与分享预览下载共用 `serveFileResponse` 一份实现。
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path?: Array<string> }> },
): Promise<Response> {
  const user = await requireRequestUser();

  const { path: segments } = await params;
  if (!segments || segments.length === 0) {
    return new Response("Not found", { status: 404 });
  }

  const root = generatedRoot();
  const resolved = path.resolve(root, ...segments);
  if (!isWithinGeneratedRoot(resolved, root)) {
    return new Response("Forbidden", { status: 403 });
  }

  let target = resolved;
  let contentType: string | undefined;
  let sha256: string | null = null;
  if (segments[0] === "objects") {
    sha256 = casSha256FromSegments(segments);
    const casPath = sha256 === null ? null : casObjectDiskPath(sha256, root);
    if (casPath === null) {
      return new Response("Not found", { status: 404 });
    }
    target = casPath;
  }

  if (user !== null) {
    const authorizer = await createStorageAuthzContext(user.id);
    const access = authorizer.checkArtifact(`/api/generated/${segments.join("/")}`);
    if (!access.allowed) {
      await auditPermissionDenied({
        action: "view",
        headers: req.headers,
        objectId: sha256 ?? segments.join("/"),
        objectType: "artifact",
        path: "/api/generated",
        projectId: access.projectId,
        reason: access.reason,
        role: access.role,
        userId: user.id,
      });
      return new Response("Forbidden", { status: 403 });
    }
  }

  if (sha256 !== null) {
    const head = await readHead(target);
    if (head !== null) {
      contentType = sniffContentType(head) ?? "application/octet-stream";
    }
  }
  return await serveFileResponse(req, target, {
    cacheControl: "private, max-age=31536000, immutable",
    ...(contentType === undefined ? {} : { contentType }),
  });
}

async function readHead(abs: string, length = 64): Promise<Uint8Array | null> {
  try {
    const handle = await fs.open(abs, "r");
    try {
      const buffer = Buffer.allocUnsafe(length);
      const { bytesRead } = await handle.read(buffer, 0, length, 0);
      return buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
