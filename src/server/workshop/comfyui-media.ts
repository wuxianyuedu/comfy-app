// #6444 拆件：本地 ComfyUI 通道的**媒体与设置写回层**（会话输出目录 / 远程媒体读取上限 /
// 拉取到缓冲 / 设置持久化）。依赖设置层，方向单一。

import path from "node:path";

import { cancelBodyReader } from "~/lib/network/cancel-body-reader";
import { safeFetch } from "~/lib/network/outbound-url-core";
import { safeFileNameSegment } from "~/lib/safe-name";
import { base64PayloadOf, isInlineMedia } from "~/lib/media/data-url";

import { OUTPUT_DIR, type ComfySettings, settingsMemo } from "./comfyui-settings";

export function outputDirForSession(sessionId?: string): string {
  if (sessionId !== undefined && sessionId !== "") {
    const safe = safeFileNameSegment(sessionId);
    return path.join(OUTPUT_DIR, safe);
  }
  return OUTPUT_DIR;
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
      // oxlint-disable-next-line eslint/no-await-in-loop -- 流式读取必须逐块等待，无法并行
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
