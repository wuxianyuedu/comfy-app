import "server-only";

import type { ShareAccessResult } from "./share-access";

export function shareJsonError(status: number, reason: string, message: string): Response {
  return new Response(JSON.stringify({ error: message, reason }), {
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/json; charset=utf-8",
    },
    status,
  });
}

export function shareErrorResponse(result: Extract<ShareAccessResult, { ok: false }>): Response {
  return shareJsonError(result.status, result.reason, result.message);
}

function asciiFallback(fileName: string): string {
  const cleaned = [...fileName]
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      return code < 0x20 || code > 0x7e || char === '"' || char === "\\" ? "_" : char;
    })
    .join("");
  return cleaned === "" ? "download" : cleaned;
}

/** RFC 6266 / 5987 的 Content-Disposition：ASCII 兜底 + UTF-8 文件名。 */
export function shareContentDisposition(type: "attachment" | "inline", fileName: string): string {
  const encoded = encodeURIComponent(fileName).replaceAll("'", "%27");
  return `${type}; filename="${asciiFallback(fileName)}"; filename*=UTF-8''${encoded}`;
}
