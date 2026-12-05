// readBoundedBuffer 的行为契约（#6063）：流式累加、超限即取消上游流、
// content-length 提前拒、无 body 时回落 arrayBuffer 并照样限流。
import { describe, expect, it, vi } from "vitest";

import { readBoundedBuffer } from "./read-bounded-buffer";

type FakeResponse = {
  arrayBuffer: () => Promise<ArrayBuffer>;
  body: ReadableStream<Uint8Array> | null;
  headers: { get: (key: string) => string | null };
};

function response(opts: {
  body?: ReadableStream<Uint8Array> | null;
  bytes?: ArrayBuffer;
  contentLength?: string | null;
}): Response {
  const fake: FakeResponse = {
    headers: { get: (key) => (key === "content-length" ? (opts.contentLength ?? null) : null) },
    body: opts.body ?? null,
    arrayBuffer: () => Promise.resolve(opts.bytes ?? new Uint8Array([1, 2, 3]).buffer),
  };
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试桩只需这三个字段，真 Response 不可构造
  return fake as unknown as Response;
}

function stream(
  chunks: Array<Uint8Array>,
  cancel = vi.fn(),
): { body: ReadableStream<Uint8Array>; cancel: ReturnType<typeof vi.fn> } {
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      const chunk = chunks[i];
      if (chunk === undefined) {
        controller.close();
      } else {
        controller.enqueue(chunk);
        i += 1;
      }
    },
    cancel,
  });
  return { body, cancel };
}

describe("readBoundedBuffer（#6063）", () => {
  it("逐块累加到 Buffer，正常读完不取消上游", async () => {
    const { body, cancel } = stream([new Uint8Array([1, 2]), new Uint8Array([3, 4])]);
    const buffer = await readBoundedBuffer(response({ body }), 10, "too big");
    expect([...buffer]).toEqual([1, 2, 3, 4]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it("超限即抛错并取消上游流（不是读完再判）", async () => {
    const { body, cancel } = stream([new Uint8Array([1, 2, 3]), new Uint8Array([4, 5, 6])]);
    await expect(readBoundedBuffer(response({ body }), 4, "too big")).rejects.toThrow("too big");
    expect(cancel).toHaveBeenCalled();
  });

  it("content-length 超限提前拒，连流都不读", async () => {
    const { body, cancel } = stream([new Uint8Array([1])]);
    await expect(
      readBoundedBuffer(response({ body, contentLength: "100" }), 10, "too big"),
    ).rejects.toThrow("too big");
    expect(cancel).not.toHaveBeenCalled();
  });

  it("无 body 回落 arrayBuffer，超限照样拒", async () => {
    const bytes = new Uint8Array([1, 2, 3, 4, 5]).buffer;
    await expect(readBoundedBuffer(response({ body: null, bytes }), 3, "too big")).rejects.toThrow(
      "too big",
    );
  });
});
