import "server-only";

import { createReadStream, promises as fs } from "node:fs";
import { Readable } from "node:stream";

import { contentTypeForPath } from "~/lib/media/mime-ext";
import { contentRangeHeader, resolveByteRange } from "~/server/lib/range-request";

/** Node 的 stream/web 与 DOM 的 ReadableStream 类型在 BYOB reader 上不兼容，
 * 运行时是同一个 Web 流规范对象 —— 用结构守卫代替不安全断言。 */
function isWebReadableStream(value: unknown): value is ReadableStream<Uint8Array> {
  return (
    typeof value === "object" &&
    value !== null &&
    "getReader" in value &&
    typeof value.getReader === "function"
  );
}

export type FileResponseOptions = {
  /** `private, max-age=...` 之类；分享链接会传 `no-store` 以便吊销立即生效。 */
  cacheControl: string;
  contentType?: string;
  /** 服务器生成的响应头（如 Content-Disposition）；未给则只用 Content-Type。 */
  headers?: Record<string, string>;
};

/**
 * 按 RFC 7233 单档 Range 返回磁盘文件（200 / 206 / 416）；404 / 读写失败按不存在处理。
 * 产物根与分享预览/下载共用这一份实现，避免两处 Range 语义漂移。
 */
export async function serveFileResponse(
  req: Request,
  abs: string,
  options: FileResponseOptions,
): Promise<Response> {
  const baseHeaders = {
    "Accept-Ranges": "bytes",
    "Cache-Control": options.cacheControl,
    ...options.headers,
  };
  let size: number;
  try {
    const st = await fs.stat(abs);
    if (!st.isFile()) {
      return new Response("Not found", { status: 404 });
    }
    size = st.size;
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const range = resolveByteRange(req.headers.get("range"), size);
  if (range.kind === "unsatisfiable") {
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": contentRangeHeader(null, size), ...baseHeaders },
    });
  }
  const contentType = options.contentType ?? contentTypeForPath(abs);
  const window = range.kind === "partial" ? range.window : null;

  if (!window) {
    const stream = createReadStream(abs, {
      autoClose: true,
      highWaterMark: 1024 * 1024,
      signal: req.signal,
    });
    const body: unknown = Readable.toWeb(stream);
    if (!isWebReadableStream(body)) {
      stream.destroy();
      return new Response("Not found", { status: 404 });
    }
    return new Response(body, {
      headers: { "Content-Type": contentType, ...baseHeaders },
    });
  }

  const start = window.start;
  const length = window.endInclusive - start + 1;
  let buf: Buffer;
  let effectiveWindow = window;
  try {
    const handle = await fs.open(abs, "r");
    try {
      buf = Buffer.allocUnsafe(Math.max(length, 0));
      const { bytesRead } = await handle.read(buf, 0, buf.length, start);
      if (bytesRead === 0 && buf.length > 0) {
        return new Response("Not found", { status: 404 });
      }
      if (bytesRead !== buf.length) {
        buf = buf.subarray(0, bytesRead);
        effectiveWindow = { start, endInclusive: start + bytesRead - 1 };
      }
    } finally {
      await handle.close();
    }
  } catch {
    return new Response("Not found", { status: 404 });
  }

  const headers = new Headers({ "Content-Type": contentType, ...baseHeaders });
  headers.set("Content-Range", contentRangeHeader(effectiveWindow, size));
  return new Response(new Uint8Array(buf), { status: 206, headers });
}
