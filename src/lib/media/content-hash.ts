/**
 * `content-hash.ts` — 内容寻址对象库的 SHA-256 哈希出口（FR-TM-06）。
 * @module media/content-hash — 整文件哈希（Node 标准库 `node:crypto`），不引外部依赖
 */
import "server-only";

import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";

/** 内存字节的 64 位小写十六进制 SHA-256。 */
export function sha256HexBytes(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** 磁盘文件的整文件 SHA-256（流式读取，不把大视频整份读进内存）。 */
export async function sha256FileHex(filePath: string): Promise<string> {
  return await new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.on("error", (error) => {
      reject(error);
    });
    stream.on("end", () => {
      resolve(hash.digest("hex"));
    });
  });
}
