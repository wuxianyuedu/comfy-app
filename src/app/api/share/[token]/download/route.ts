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
import { buildReviewPackageForProject } from "~/server/review-package/build-review-package";
import { StorageAccessDeniedError } from "~/server/lib/storage-authz";

/** `/api/share/<token>/download`：只有 `download` 权限档可拿到干净母版；`view` 档在此被拒并写审计。 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const limited = rejectOverRateLimit(request, "share-download", 30, 60_000);
  if (limited !== null) {
    return limited;
  }
  const { token } = await params;
  const result = await authorizeShareRequest({
    action: "download",
    headers: request.headers,
    token,
  });
  if (!result.ok) {
    return shareErrorResponse(result);
  }
  const { record, target } = result;
  if (target.media.kind === "archive") {
    let built: Awaited<ReturnType<typeof buildReviewPackageForProject>>;
    try {
      built = await buildReviewPackageForProject(record.userId, record.objectId, {
        auditPath: "/share.download",
        headers: request.headers,
        requiredAction: "edit",
      });
    } catch (error) {
      if (error instanceof StorageAccessDeniedError) {
        return shareJsonError(403, "forbidden", "分享对象包含无权访问的存储产物");
      }
      throw error;
    }
    if (!built) {
      await recordShareFailure({
        action: "download",
        headers: request.headers,
        reason: "object_unavailable",
        result,
      });
      return shareJsonError(404, "object_unavailable", "分享对象暂不可用");
    }
    await recordShareAccess({ action: "download", headers: request.headers, result });
    return new Response(new Uint8Array(built.zip), {
      headers: {
        "Cache-Control": "private, no-store",
        "Content-Disposition": shareContentDisposition("attachment", target.media.fileName),
        "Content-Length": String(built.zip.length),
        "Content-Type": "application/zip",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }
  await recordShareAccess({ action: "download", headers: request.headers, result });
  return await serveFileResponse(request, target.media.sourcePath, {
    cacheControl: "private, no-store",
    headers: {
      "Content-Disposition": shareContentDisposition("attachment", target.media.fileName),
      "X-Content-Type-Options": "nosniff",
    },
  });
}
