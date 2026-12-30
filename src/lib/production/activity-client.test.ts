import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchProjectActivity } from "./activity-client";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockFetch(body: unknown, ok = true, status = ok ? 200 : 500) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => new Response(JSON.stringify(body), { status })),
  );
}

describe("fetchProjectActivity", () => {
  it("成功时返回解析后的活动条目", async () => {
    mockFetch({
      items: [
        {
          createdAt: "2026-11-27T10:00:00.000Z",
          event: "project_content_saved",
          id: "a1",
          source: "d-win",
        },
        { createdAt: "2026-11-27T11:00:00.000Z", event: "other_event", id: "a2" },
        { bad: true },
      ],
    });
    const result = await fetchProjectActivity("proj_1");
    expect(result).toEqual({
      error: null,
      ok: true,
      items: [
        {
          createdAt: "2026-11-27T10:00:00.000Z",
          event: "project_content_saved",
          id: "a1",
          source: "d-win",
        },
        { createdAt: "2026-11-27T11:00:00.000Z", event: "other_event", id: "a2" },
      ],
    });
  });

  it("空 projectId 直接返回空成功结果，不发请求", async () => {
    const spy = vi.fn();
    vi.stubGlobal("fetch", spy);
    await expect(fetchProjectActivity("")).resolves.toEqual({
      error: null,
      items: [],
      ok: true,
    });
    expect(spy).not.toHaveBeenCalled();
  });

  it("非 2xx 返回可读失败原因而不是空列表", async () => {
    mockFetch({}, false, 503);
    const result = await fetchProjectActivity("proj_1");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("HTTP 503");
    expect(result.items).toEqual([]);
  });

  it("响应格式异常返回失败原因", async () => {
    mockFetch({ items: "not-array" });
    const result = await fetchProjectActivity("proj_1");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("格式异常");
  });

  it("请求抛错返回失败原因", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("network down");
      }),
    );
    const result = await fetchProjectActivity("proj_1");
    expect(result.ok).toBe(false);
    expect(result.error).toContain("活动流读取失败");
  });
});
