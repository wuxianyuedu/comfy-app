/**
 * 一致性读数的本机图片字节读取（纯 Node 宿主安全，不挂 server-only）：
 * MCP stdio/http 入口不带 Next 的 react-server 条件，任何 server-only 静态边都会在
 * 加载期 throw。这里只解析本机产物根内的图片地址与内联 data URL，不发起出网请求。
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

import { errorText } from "~/lib/error-message";
import { base64PayloadOf } from "~/lib/media/data-url";
import { artifactDiskPath, isWithinGeneratedRoot } from "~/lib/media/output-paths";

/** 图片读取结果：失败留可读原因，由调用方记「没量到」，不中断整集读数。 */
export type ConsistencyMediaOutcome =
  | { bytes: Uint8Array; ok: true }
  | { ok: false; reason: string };

const MAX_BYTES = 24 * 1024 * 1024;

async function readWithinRoot(abs: string): Promise<ConsistencyMediaOutcome> {
  if (!isWithinGeneratedRoot(abs)) {
    return { ok: false, reason: "图片地址不在产物根内" };
  }
  try {
    const bytes = await readFile(abs);
    return bytes.byteLength > MAX_BYTES
      ? { ok: false, reason: "图片超过 24MB 上限" }
      : { bytes, ok: true };
  } catch (error_: unknown) {
    return { ok: false, reason: errorText(error_, "读取镜头图失败") };
  }
}

/** 解析 `/api/generated/...`、产物根内 `file://` 与内联 data URL 的图片字节。 */
export async function loadConsistencyBytes(src: string): Promise<ConsistencyMediaOutcome> {
  const base64 = base64PayloadOf(src);
  if (base64 !== null) {
    const bytes = Buffer.from(base64, "base64");
    return bytes.byteLength > MAX_BYTES
      ? { ok: false, reason: "图片超过 24MB 上限" }
      : { bytes, ok: true };
  }
  if (src.startsWith("data:")) {
    return { ok: false, reason: "data URL 格式无效" };
  }
  if (src.startsWith("file://")) {
    try {
      return await readWithinRoot(fileURLToPath(src));
    } catch {
      return { ok: false, reason: "本地文件地址不合法" };
    }
  }
  if (src.startsWith("/")) {
    const abs = artifactDiskPath(src);
    return abs === null ? { ok: false, reason: "图片地址不在产物根内" } : await readWithinRoot(abs);
  }
  return { ok: false, reason: "一致性读数只解析本机产物图，远端地址不支持" };
}
