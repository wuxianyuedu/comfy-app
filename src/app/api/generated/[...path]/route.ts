import path from "node:path";
import type { NextRequest } from "next/server";

import { generatedRoot, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { serveFileResponse } from "~/server/lib/file-stream-response";
import { requireRequestUser } from "~/server/auth/request-user";

/**
 * `/api/generated/[...path]` — 任务产物文件流（登录页与登录开关已移除，无会话按演示用户处理）。
 * 边界：路径穿越解析后必须仍在产物根内；产物根不在 `public/` 下（否则静态直发绕过全部判定）。
 * 产物不可变 → 长缓存安全但必须 `private`；Range 按 RFC 7233 单档 206/416/忽略回 200。
 * 分段/整档/缓存头与分享预览下载共用 `serveFileResponse` 一份实现。
 */
export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ path?: Array<string> }> },
): Promise<Response> {
  await requireRequestUser();

  const { path: segments } = await params;
  if (!segments || segments.length === 0) {
    return new Response("Not found", { status: 404 });
  }

  const root = generatedRoot();
  const abs = path.resolve(root, ...segments);
  if (!isWithinGeneratedRoot(abs, root)) {
    return new Response("Forbidden", { status: 403 });
  }
  return await serveFileResponse(req, abs, {
    cacheControl: "private, max-age=31536000, immutable",
  });
}
