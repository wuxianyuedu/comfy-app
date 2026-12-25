import type { NextRequest } from "next/server";

import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";
import { shareErrorResponse } from "~/server/lib/share-http";
import { authorizeShareRequest, recordShareAccess } from "~/server/lib/share-access";

/**
 * `/share/<token>`：只做校验与转发，不直接吐文件。
 * 默认跳预览（带水印）；`?download=1` 且链接为可下载档时跳干净母版下载。
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const limited = rejectOverRateLimit(request, "share-open", 60, 60_000);
  if (limited !== null) {
    return limited;
  }
  const { token } = await params;
  const wantsDownload = request.nextUrl.searchParams.get("download") === "1";
  const action = wantsDownload ? "download" : "open";
  const result = await authorizeShareRequest({ action, headers: request.headers, token });
  if (!result.ok) {
    return shareErrorResponse(result);
  }
  await recordShareAccess({ action, headers: request.headers, result });
  const useDownload =
    wantsDownload ||
    (result.target.media.kind === "archive" && result.record.permission === "download");
  const encoded = encodeURIComponent(token);
  const targetPath = useDownload
    ? `/api/share/${encoded}/download`
    : `/api/share/${encoded}/preview`;
  return Response.redirect(new URL(targetPath, request.url), 302);
}
