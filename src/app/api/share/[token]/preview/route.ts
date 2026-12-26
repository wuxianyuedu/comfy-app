import type { NextRequest } from "next/server";

import { serveFileResponse } from "~/server/lib/file-stream-response";
import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";
import {
  shareContentDisposition,
  shareErrorResponse,
  shareJsonError,
} from "~/server/lib/share-http";
import {
  authorizeShareRequest,
  recordShareAccess,
  recordShareFailure,
} from "~/server/lib/share-access";
import { ensureWatermarkedPreview, SharePreviewError } from "~/server/share/share-preview";

/** `/api/share/<token>/preview`：预览档一律经水印刷录（只看档强制开启），支持 Range 拖进度条。 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const limited = rejectOverRateLimit(request, "share-preview", 240, 60_000);
  if (limited !== null) {
    return limited;
  }
  const { token } = await params;
  const result = await authorizeShareRequest({
    action: "preview",
    headers: request.headers,
    token,
  });
  if (!result.ok) {
    return shareErrorResponse(result);
  }
  if (result.target.media.kind !== "video") {
    return shareJsonError(409, "preview_unsupported", "当前分享对象不提供视频预览");
  }
  let previewPath: string;
  try {
    previewPath = await ensureWatermarkedPreview({
      record: result.record,
      sourcePath: result.target.media.sourcePath,
    });
  } catch (error) {
    const message = error instanceof SharePreviewError ? error.message : "生成预览失败";
    await recordShareFailure({
      action: "preview",
      headers: request.headers,
      reason: "preview_render_failed",
      result,
    });
    return shareJsonError(503, "preview_render_failed", message);
  }
  await recordShareAccess({ action: "preview", headers: request.headers, result });
  return await serveFileResponse(request, previewPath, {
    cacheControl: "private, no-store",
    contentType: "video/mp4",
    headers: {
      "Content-Disposition": shareContentDisposition("inline", result.target.media.fileName),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
