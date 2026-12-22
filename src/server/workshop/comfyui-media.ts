/* sequential-await: 流式读取必须逐块等待，无法并行 */
// #6444 拆件：本地 ComfyUI 通道的**媒体与设置写回层**（会话输出目录 / 远程媒体读取上限 /
// 拉取到缓冲 / 设置持久化）。依赖设置层，方向单一。

import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { cancelBodyReader } from "~/lib/network/cancel-body-reader";
import { safeFetch } from "~/lib/network/outbound-url-core";
import {
  artifactDiskPath,
  artifactUrl,
  generatedRoot,
  isWithinGeneratedRoot,
} from "~/lib/media/output-paths";
import { safeFileNameSegment } from "~/lib/safe-name";
import { base64PayloadOf, isInlineMedia } from "~/lib/media/data-url";

import type { ComfySettings } from "./comfyui-settings";
import { settingsMemo } from "./comfyui-settings";

/** ComfyUI 产物落在应用产物根下（/api/generated/workshop-outputs[/{sessionId}]），
 *  UI 与 MCP 都能直接用同一个产物地址取回（不再暴露 file:// 或读不到的 data/ 路径）。 */
export function outputDirForSession(sessionId?: string): string {
  const base = path.join(generatedRoot(), "workshop-outputs");
  if (sessionId !== undefined && sessionId !== "") {
    const safe = safeFileNameSegment(sessionId);
    return path.join(base, safe);
  }
  return base;
}

/** 产物磁盘路径 → 应用产物 URL（根外抛错，防止把无关文件当产物回出去）。 */
export function outputArtifactUrlFor(filePath: string): string {
  const root = generatedRoot();
  const rel = path.relative(root, filePath);
  if (rel === "" || rel.startsWith("..") || path.isAbsolute(rel)) {
    throw new Error(`ComfyUI 产物不在产物根内: ${filePath}`);
  }
  return artifactUrl(rel.split(path.sep).map(encodeURIComponent));
}

/** 远程媒体下载上限：只挡异常大体积，不改变正常参考图/首帧流程。 */
export const MAX_REMOTE_MEDIA_BYTES = 24 * 1024 * 1024;

export async function readResponseBufferCapped(res: Response, maxBytes: number): Promise<Buffer> {
  const len = res.headers.get("content-length");
  if (len !== null) {
    const n = Number(len);
    if (Number.isFinite(n) && n > maxBytes) {
      throw new Error(`媒体超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
    }
  }
  if (!res.body) {
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new Error(`媒体超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
    }
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      /* `done` 已在上面 break，此处 value 必为 Uint8Array（非空对象恒真，
       * 原来那层 `if (value)` 是死分支）。 */
      total += value.byteLength;
      if (total > maxBytes) {
        throw new Error(`媒体超过 ${Math.floor(maxBytes / 1024 / 1024)}MB 上限`);
      }
      chunks.push(value);
    }
  } finally {
    /* 超限抛出时取消流（收口在 `cancelBodyReader`，ISSUE #4796）：releaseLock
     * 不停上游，剩余字节会继续进无人读取的 socket 直到超时（ISSUE #4218）；
     * 正常读完时 cancel 是无操作。 */
    cancelBodyReader(reader);
  }
  return Buffer.concat(chunks, total);
}

/** 把远程 URL / data URL 归一为可上传的 Buffer。 */
export async function fetchToBuffer(ref: string): Promise<Buffer> {
  if (isInlineMedia(ref)) {
    /* 「怎么取 data URL 的 base64 载荷」只有一处定义
     *（`~/lib/media/data-url`，规范 16 §16.2.4.56）。
     * 收口前这里写的是 `ref.slice(ref.indexOf(",") + 1)` —— 缺逗号时
     * `indexOf` 给 `-1`，`slice(0)` 会把**整个 data URL** 当 base64
     * 交给 `Buffer.from`（它跳过非法字符）→ 静默解出垃圾字节。 */
    const base64 = base64PayloadOf(ref);
    if (base64 === null) {
      throw new Error("参考图 data URL 格式无效");
    }
    const buf = Buffer.from(base64, "base64");
    if (buf.byteLength > MAX_REMOTE_MEDIA_BYTES) {
      throw new Error(`媒体超过 ${Math.floor(MAX_REMOTE_MEDIA_BYTES / 1024 / 1024)}MB 上限`);
    }
    return buf;
  }
  if (ref.startsWith("/") || ref.startsWith("file://")) {
    const abs = localMediaPath(ref);
    if (abs === null || !isWithinGeneratedRoot(abs)) {
      throw new Error(`参考图不在产物根内: ${ref.slice(0, 80)}`);
    }
    const buf = await fs.readFile(abs);
    if (buf.byteLength > MAX_REMOTE_MEDIA_BYTES) {
      throw new Error(`媒体超过 ${Math.floor(MAX_REMOTE_MEDIA_BYTES / 1024 / 1024)}MB 上限`);
    }
    return buf;
  }
  const res = await safeFetch(ref, {
    signal: AbortSignal.timeout(30_000),
    /* 参考图引用按「远程媒体」口径校验：只放行公网目标（#4724）。 */
    scenario: "remote-media",
  });
  if (!res.ok) {
    throw new Error(`获取参考图失败 (${res.status})`);
  }
  return readResponseBufferCapped(res, MAX_REMOTE_MEDIA_BYTES);
}

/** 持久化 ComfyUI 通道配置（checkpoint / 自定义图模板）。 */
export async function saveComfySettings(patch: Partial<ComfySettings>): Promise<ComfySettings> {
  return settingsMemo.save(patch);
}

function localMediaPath(ref: string): string | null {
  if (ref.startsWith("/")) {
    return artifactDiskPath(ref);
  }
  try {
    return fileURLToPath(ref);
  } catch {
    return null;
  }
}
