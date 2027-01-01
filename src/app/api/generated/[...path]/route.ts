import { promises as fs } from "node:fs";
import type { NextRequest } from "next/server";

import { contentTypeForPath, sniffContentType } from "~/lib/media/mime-ext";
import { casSha256FromSegments } from "~/lib/media/output-layout";
import { artifactDiskPath, artifactUrl } from "~/lib/media/output-paths";
import { serveFileResponse } from "~/server/lib/file-stream-response";
import { auditPermissionDenied, createStorageAuthzContext } from "~/server/lib/storage-authz";
import { requireRequestUser } from "~/server/auth/request-user";

const GENERATED_FILE_CSP = "default-src 'none'; sandbox";

const ACTIVE_CONTENT_EXT = /\.(?:svgz?|html?|xhtml|xml|js|mjs|cjs)$/i;
const ACTIVE_CONTENT_TYPE =
  /^(?:image\/svg\+xml|text\/html|application\/xhtml\+xml|text\/xml|application\/xml|text\/javascript|application\/javascript)\b/i;

function isActiveGeneratedContent(
  segments: Array<string>,
  contentType: string | undefined,
): boolean {
  const name = segments[segments.length - 1] ?? "";
  if (ACTIVE_CONTENT_EXT.test(name)) {
    return true;
  }
  return contentType !== undefined && ACTIVE_CONTENT_TYPE.test(contentType);
}

/**
 * `/api/generated/[...path]` — 任务产物文件流（登录页与登录开关已移除，无会话按演示用户处理）。
 * 边界：路径穿越解析后必须仍在产物根内（主根或只读 previousRoots）；产物根不在 `public/` 下
 * （否则静态直发绕过全部判定）。CAS 逻辑地址（`objects/sha256/<前两位>/<完整 sha256>`）只认
 * 64 位小写 hex 的规范形状，无扩展名对象按文件头给 `Content-Type`；历史 `/api/generated/...`
 * 路径继续可读。产物不可变 → 长缓存安全但必须 `private`；Range 按 RFC 7233 单档 206/416/
 * 忽略回 200。分段/整档/缓存头与分享预览下载共用 `serveFileResponse` 一份实现。
 */
async function denyArtifactAccess(params: {
  access: { projectId: string | null; reason: string; role: string | null };
  req: NextRequest;
  segments: Array<string>;
  sha256: string | null;
  userId: string;
}): Promise<Response> {
  await auditPermissionDenied({
    action: "view",
    headers: params.req.headers,
    objectId: params.sha256 ?? params.segments.join("/"),
    objectType: "artifact",
    path: "/api/generated",
    projectId: params.access.projectId,
    reason: params.access.reason,
    role: params.access.role,
    userId: params.userId,
  });
  return new Response("Forbidden", { status: 403 });
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path?: Array<string> }> },
): Promise<Response> {
  const user = await requireRequestUser();
  const { path: segments } = await params;
  if (!segments || segments.length === 0) {
    return new Response("Not found", { status: 404 });
  }

  const isCas = segments[0] === "objects";
  const sha256 = isCas ? casSha256FromSegments(segments) : null;
  const abs = artifactDiskPath(artifactUrl(segments.map(encodeURIComponent)));
  if (abs === null) {
    return new Response(isCas && sha256 === null ? "Not found" : "Forbidden", {
      status: isCas && sha256 === null ? 404 : 403,
    });
  }

  if (user !== null) {
    const authorizer = await createStorageAuthzContext(user.id);
    const access = authorizer.checkArtifact(artifactUrl(segments.map(encodeURIComponent)));
    if (!access.allowed) {
      return denyArtifactAccess({ access, req, segments, sha256, userId: user.id });
    }
  }

  const contentType = await resolveGeneratedContentType(abs, isCas);
  return serveFileResponse(req, abs, generatedResponseOptions(segments, abs, contentType));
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

async function resolveGeneratedContentType(
  abs: string,
  isCas: boolean,
): Promise<string | undefined> {
  if (!isCas) {
    return undefined;
  }
  const head = await readHead(abs);
  if (head === null) {
    return undefined;
  }
  return sniffContentType(head) ?? "application/octet-stream";
}

function generatedResponseOptions(
  segments: Array<string>,
  abs: string,
  contentType: string | undefined,
): Parameters<typeof serveFileResponse>[2] {
  const effectiveType = contentType ?? contentTypeForPath(abs);
  const active = isActiveGeneratedContent(segments, effectiveType);
  return {
    cacheControl: "private, max-age=31536000, immutable",
    ...(active
      ? { contentType: "application/octet-stream" }
      : contentType === undefined
        ? {}
        : { contentType }),
    headers: {
      "Content-Security-Policy": GENERATED_FILE_CSP,
      "X-Content-Type-Options": "nosniff",
      ...(active ? { "Content-Disposition": "attachment" } : {}),
    },
  };
}
