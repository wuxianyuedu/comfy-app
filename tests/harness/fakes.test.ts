import { describe, expect, it } from "vitest";

import { createFakeClock, createFakeComfy, createFakeIds } from "./fakes";

import { isRecord } from "~/lib/is-record";

function readString(payload: unknown, key: string): string {
  if (!isRecord(payload)) {
    throw new Error(`响应不是对象：${key}`);
  }
  const value = payload[key];
  if (typeof value !== "string") {
    throw new Error(`响应缺少字符串字段：${key}`);
  }
  return value;
}

describe("tests/harness 边界 fake", () => {
  it("createFakeClock 手动推进与设置时间，install 恢复真实时钟", () => {
    const clock = createFakeClock("2026-01-01T00:00:00.000Z");
    expect(clock.iso()).toBe("2026-01-01T00:00:00.000Z");
    expect(clock.advance(1500).toISOString()).toBe("2026-01-01T00:00:01.500Z");
    expect(clock.set("2026-02-03T04:05:06.000Z").getTime()).toBe(
      Date.parse("2026-02-03T04:05:06.000Z"),
    );
    const restore = clock.install();
    try {
      expect(Date.now()).toBe(Date.parse("2026-02-03T04:05:06.000Z"));
      clock.advance(1000);
      expect(Date.now()).toBe(Date.parse("2026-02-03T04:05:07.000Z"));
    } finally {
      restore();
    }
  });

  it("createFakeIds 生成确定性序号并可重置", () => {
    const ids = createFakeIds("task");
    expect(ids.next()).toBe("task-1");
    expect(ids.next("other")).toBe("other-2");
    expect(ids.peek()).toBe(2);
    ids.reset();
    expect(ids.next()).toBe("task-1");
    ids.reset(10);
    expect(ids.next()).toBe("task-11");
  });

  it("createFakeComfy：handler 模式完成 prompt → history → 产物下载", async () => {
    const comfy = createFakeComfy();
    try {
      expect((await comfy.handle(new Request("http://fake/system_stats"))).status).toBe(200);
      const promptRes = await comfy.fetch("http://fake/prompt", {
        method: "POST",
        body: JSON.stringify({ client_id: "test", prompt: {} }),
      });
      const promptBody: unknown = await promptRes.json();
      expect(promptBody).toMatchObject({ prompt_id: "fake-prompt-1", number: 1 });
      expect(comfy.prompts).toHaveLength(1);
      const promptId = readString(promptBody, "prompt_id");

      const pending = await comfy.handle(new Request(`http://fake/api/history/${promptId}`));
      expect(await pending.json()).toEqual({});

      comfy.complete(promptId, { filename: "shot.png", nodeId: "7" });
      const done = await comfy.handle(new Request(`http://fake/api/history/${promptId}`));
      const doneBody: unknown = await done.json();
      expect(doneBody).toMatchObject({
        [promptId]: {
          status: { completed: true, status_str: "success" },
          outputs: { "7": { images: [{ filename: "shot.png", type: "output" }] } },
        },
      });

      const view = await comfy.handle(new Request("http://fake/api/view?filename=shot.png"));
      expect(view.headers.get("content-type")).toBe("image/png");
      expect((await view.arrayBuffer()).byteLength).toBeGreaterThan(0);
    } finally {
      await comfy.close();
    }
  });

  it("createFakeComfy：autoComplete 自动成功、fail 登记失败、listen 起真实 HTTP 服务", async () => {
    const comfy = createFakeComfy({ autoComplete: true });
    try {
      const url = await comfy.listen();
      expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
      const promptRes = await fetch(`${url}/prompt`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({}),
      });
      const promptBody: unknown = await promptRes.json();
      const promptId = readString(promptBody, "prompt_id");
      const historyRes = await fetch(`${url}/history/${promptId}`);
      const historyBody: unknown = await historyRes.json();
      expect(historyBody).toMatchObject({
        [promptId]: { status: { status_str: "success" } },
      });

      comfy.fail(promptId, "boom");
      const failedRes = await fetch(`${url}/history/${promptId}`);
      expect(await failedRes.json()).toMatchObject({
        [promptId]: { status: { status_str: "error" } },
      });
      const unknownRes = await fetch(`${url}/not-a-route`);
      expect(unknownRes.status).toBe(404);
    } finally {
      await comfy.close();
    }
  });
});
