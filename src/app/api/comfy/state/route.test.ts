/**
 * `GET /api/comfy/state` —— 设置页「运行态变了」的长轮询通道（路由只翻 `?since=` 与 HTTP 帧）。
 * 出口：有更新 → 200 + 载荷；窗口内无更新 → 204（客户端据此再发一轮）；不带 `since` → 立刻回当前快照。
 * `await connection()` 不能掉（长轮询被缓存就成了永远回同一个答案）。
 */
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { noteComfyStateChange, resetComfyStateWatchForTest } from "~/lib/comfyui/state-watch";

beforeEach(() => {
  resetComfyStateWatchForTest();
});

async function get(query = ""): Promise<Response> {
  const { GET } = await import("./route");
  return GET(new Request(`http://localhost/api/comfy/state${query}`));
}

vi.mock("next/server", async (importOriginal) => {
  const actual = await importOriginal();
  const { nextServerConnectionMockBoundary } =
    await import("../../../../../tests/helpers/wire-mock-boundary");
  return nextServerConnectionMockBoundary(actual);
});

describe("GET /api/comfy/state", () => {
  it("since 之后有更新 → 200 + 那次变化的载荷", async () => {
    noteComfyStateChange("ready", "ComfyUI 已就绪");
    const res = await get("?since=0");
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({
      seq: 1,
      kind: "ready",
      detail: "ComfyUI 已就绪",
    });
  });

  it("不带 since → 立刻回当前快照（首帧与「错过一次变化」同一段代码）", async () => {
    noteComfyStateChange("start", "用户启动了 ComfyUI");
    const res = await get();
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ seq: 1, kind: "start" });
  });

  it("坏参数（非数字 / 负数）当 0 处理，不抛错", async () => {
    noteComfyStateChange("exit", "ComfyUI 进程退出");
    await expect((await get("?since=abc")).json()).resolves.toMatchObject({
      seq: 1,
    });
    await expect((await get("?since=-3")).json()).resolves.toMatchObject({
      seq: 1,
    });
  });

  it("Cache Components：GET 显式 connection()，不再用旧 route segment config", async () => {
    const mod = await import("./route");
    expect("dynamic" in mod).toBe(false);
    expect("runtime" in mod).toBe(false);
    const src = readFileSync(new URL("route.ts", import.meta.url), "utf8");
    expect(src).toContain("await connection()");
  });
});
