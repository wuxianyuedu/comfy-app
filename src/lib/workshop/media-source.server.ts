/* sequential-await: 流式读取必须逐块等待，无法并行 */
// ── 工坊服务端媒体源解析 ───────────────────────────────────────────────
// 把图片引用（data URL / 本地生成路径 / 绝对 URL）解析成原始字节，
// 从而可以 (a) 作为 data URL 转发给远程 API 通道，
// 或 (b) 当作首帧上传进本机 ComfyUI 的 input 目录。
import { clampInt } from "~/lib/clamp";
import { errorText } from "~/lib/error-message";
import "server-only";

import { promises as fs } from "node:fs";
import { fileURLToPath } from "node:url";

import { isRecord } from "~/lib/is-record";
import { cancelBodyReader } from "~/lib/network/cancel-body-reader";
import { artifactDiskPath, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { isInlineMedia, parseDataUrl, toDataUrl } from "~/lib/media/data-url";
import { DEFAULT_IMAGE_MIME, extOfPath, mimeForExt } from "~/lib/media/mime-ext";
import { isUnsafeOutboundUrlError, safeFetch } from "~/lib/network/outbound-url.server";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";

const MAX_BYTES = 24 * 1024 * 1024;

/* 服务端相对的产物地址（/api/generated/... 与历史留下的 /generated/...）→ 磁盘路径。
 * 解析与越界判据都在 `~/lib/media/output-paths` 那一处：本文件此前自己写了一份，
 * 而那份的越界判据少了 `path.sep` 边界（同级的 `generatedX` 目录会被算作根内）。 */
function localPathFor(src: string): string | null {
  return artifactDiskPath(src);
}

/** 历史 ComfyUI 产出留下的合法 file:// 地址：只在应用产物根内可读，越界一律拒绝。 */
function fileUrlWithinGeneratedRoot(src: string): string {
  let abs: string;
  try {
    abs = fileURLToPath(src);
  } catch {
    throw new Error(`本地文件地址不合法: ${src.slice(0, 80)}`);
  }
  if (!isWithinGeneratedRoot(abs)) {
    throw new Error("本地文件地址不在产物根内");
  }
  return abs;
}

export type ResolvedMedia = {
  buffer: Buffer;
  mime: string;
};

/** 流式读响应正文（逐块计数、超限即止并在 finally 里取消上游流）。 */
async function readBodyBuffer(body: ReadableStream<Uint8Array>): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒真，保留运行期防御判据
      if (!value) {
        continue;
      }
      total += value.byteLength;
      if (total > MAX_BYTES) {
        throw new Error("图片超过 24MB 上限");
      }
      chunks.push(value);
    }
  } finally {
    /* 超限抛出时取消流（收口在 `cancelBodyReader`）：releaseLock 不停上游；
     * 正常读完时 cancel 是无操作。 */
    cancelBodyReader(reader);
  }
  return Buffer.concat(chunks, total);
}

/** 没有流式正文时整段读入；同样守住大小上限。 */
async function readBodyArrayBuffer(res: Response): Promise<Buffer> {
  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error("图片超过 24MB 上限");
  }
  return buffer;
}

/**
 * 从 data URL、本地生成路径或绝对 http(s) URL 加载图片字节。
 * 源不可用时抛出带可读说明的错误。
 */
export async function resolveMediaBytes(src: string, _origin: string): Promise<ResolvedMedia> {
  if (isInlineMedia(src)) {
    return decodeInlineMedia(src);
  }
  if (src.startsWith("file://")) {
    return readLocalMedia(fileUrlWithinGeneratedRoot(src));
  }
  if (src.startsWith("/")) {
    return readLocalMedia(generatedPathOf(src));
  }
  if (/^https?:\/\//.test(src)) {
    return fetchRemoteMedia(src);
  }
  throw new Error(`不支持的图片来源: ${src.slice(0, 64)}`);
}

/* 「怎么读回一个 data URL 的 MIME 与载荷」只有一处定义
 *（`~/lib/media/data-url`，规范 16 §16.2.4.56）。 */
function decodeInlineMedia(src: string): ResolvedMedia {
  const parsed = parseDataUrl(src);
  if (!parsed) {
    throw new Error("data URL 格式无效");
  }
  const buffer = Buffer.from(parsed.base64, "base64");
  if (buffer.byteLength === 0) {
    throw new Error("data URL 解码为空");
  }
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error("图片超过 24MB 上限");
  }
  return { buffer, mime: parsed.mime };
}

function generatedPathOf(src: string): string {
  const abs = localPathFor(src);
  if (abs === null) {
    throw new Error(`无法定位本地生成文件: ${src}`);
  }
  return abs;
}

async function readLocalMedia(abs: string): Promise<ResolvedMedia> {
  const buffer = await fs.readFile(abs);
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error("图片超过 24MB 上限");
  }
  /* `mimeForExt` 收的是**扩展名**，不是路径 —— 传整条路径时它永远查不到，
   * 于是这一支此前**恒**回 `image/png`（webp / jpeg 的产物被标成 png 发给
   * 远程通道）。取扩展名走 `extOfPath`（与 `contentTypeForPath` 同一把尺）。 */
  return { buffer, mime: mimeForExt(extOfPath(abs)) ?? DEFAULT_IMAGE_MIME };
}

async function fetchRemoteMedia(src: string): Promise<ResolvedMedia> {
  let res: Response;
  try {
    res = await safeFetch(src, {
      signal: AbortSignal.timeout(30_000),
      scenario: "remote-media",
    });
  } catch (error) {
    const detail = isUnsafeOutboundUrlError(error)
      ? error.message
      : errorText(error, "拉取参考图失败").replace(/^拉取参考图失败：/u, "");
    throw new Error(`拉取参考图失败：${detail}`, { cause: error });
  }
  if (!res.ok) {
    throw new Error(`拉取参考图失败 (${res.status})`);
  }
  assertContentLengthWithinLimit(res);
  const buffer = res.body ? await readBodyBuffer(res.body) : await readBodyArrayBuffer(res);
  const mime = res.headers.get("content-type")?.split(";")[0] ?? undefined;
  return {
    buffer,
    /* 类型头说不是图（网关错误页的 text/html、空类型头）时按 URL 的扩展名回落 ——
     * 同样要先取扩展名再查表，见上面本地分支那条注释。 */
    mime:
      mime?.startsWith("image/") === true
        ? mime
        : (mimeForExt(extOfPath(src)) ?? DEFAULT_IMAGE_MIME),
  };
}

function assertContentLengthWithinLimit(res: Response): void {
  const len = res.headers.get("content-length");
  if (len === null) {
    return;
  }
  const n = Number(len);
  if (Number.isFinite(n) && n > MAX_BYTES) {
    throw new Error("图片超过 24MB 上限");
  }
}

/* 与 resolveMediaBytes 相同，只是返回内联 data URL（给远程 API 用）。 */
export async function resolveMediaDataUrl(src: string, _origin: string): Promise<string> {
  const { buffer, mime } = await resolveMediaBytes(src, _origin);
  return toDataUrl(buffer, mime);
}

/* 解析并收窄上游响应的 JSON 体。 */
export async function readUpstreamJson(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    /* SAFETY: 类型断言已复核 */
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error(
      `上游返回非 JSON (${res.status}): ${clampText(text, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
    );
  }
}

/* 从 unknown 响应体里按默认值取字符串字段（请求侧守卫）。 */
export function strField(rec: Record<string, unknown>, key: string): string | undefined {
  const v: unknown = rec[key];
  return typeof v === "string" && v.trim().length > 0 ? v : undefined;
}

/* 从 unknown 响应体里取一个带上下界的整数字段。 */
export function intField(
  rec: Record<string, unknown>,
  key: string,
  min: number,
  max: number,
): number | undefined {
  const v: unknown = rec[key];
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : Number.NaN;
  if (!Number.isFinite(n)) {
    return undefined;
  }
  const clamped = clampInt(n, min, max);
  return clamped;
}

/* 为需要「记录守卫」的路由处理器再导出一次。 */
export { isRecord };
