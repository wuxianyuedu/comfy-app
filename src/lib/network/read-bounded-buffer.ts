/**
 * `read-bounded-buffer.ts` — Response 体的**限流读 + 超限取消**唯一出口（ISSUE #6063）。
 * @module network/read-bounded-buffer
 *
 * `await res.arrayBuffer()` 把整包吃进内存再判大小：上限 20MB 落实成「先吃下再判」。
 * 这里走 `res.body.getReader()` 逐块累加，超限立刻抛错并在 `finally` 里经
 * `cancelBodyReader` 取消上游流（只 `releaseLock` 不停上游时，剩余字节继续进无人读的
 * socket 直到超时，ISSUE #4218）。`content-length` 命中上限时提前拒，省掉整包下载。
 * 没有 body（测试桩 / 老环境）时回落 `arrayBuffer()`，大小判据照旧。
 */
import { cancelBodyReader } from "./cancel-body-reader";

/** 把 Response 体读成 Buffer，超过 `maxBytes` 抛 `Error(message)` 并取消上游流。 */
export async function readBoundedBuffer(
  res: Response,
  maxBytes: number,
  message: string,
): Promise<Buffer> {
  const len = res.headers.get("content-length");
  if (len !== null) {
    const n = Number(len);
    if (Number.isFinite(n) && n > maxBytes) {
      throw new Error(message);
    }
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (res.body === null || res.body === undefined) {
    const buffer = Buffer.from(await res.arrayBuffer());
    if (buffer.byteLength > maxBytes) {
      throw new Error(message);
    }
    return buffer;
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
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      if (value !== undefined) {
        total += value.byteLength;
        if (total > maxBytes) {
          throw new Error(message);
        }
        chunks.push(value);
      }
    }
  } finally {
    cancelBodyReader(reader);
  }
  return Buffer.concat(chunks, total);
}
