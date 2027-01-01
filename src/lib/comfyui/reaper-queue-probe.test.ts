import { beforeEach, describe, expect, it, vi } from "vitest";

const safeFetchMock = vi.hoisted(() => vi.fn<(url: string, init?: unknown) => Promise<Response>>());
vi.mock("~/lib/network/outbound-url-core", () => ({
  safeFetch: safeFetchMock,
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory30(),
);

const { promptStillQueued, verdictWhenMissing } = await import("./reaper-queue-probe");

const BASE = "http://127.0.0.1:8188";
const PROMPT = "p-queue-probe";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

function respondWith(body: unknown, status = 200): void {
  safeFetchMock.mockImplementation(() => Promise.resolve(jsonResponse(body, status)));
}

beforeEach(() => {
  safeFetchMock.mockReset();
});

describe("RUNNING 对账的 /queue 三态探测", () => {
  it("history 200 {} + /queue 明确不存在 → absent，才判 FAILED", async () => {
    respondWith({ queue_pending: [], queue_running: [] });

    expect(await promptStillQueued(BASE, PROMPT)).toBe("absent");
    const verdict = await verdictWhenMissing(BASE, PROMPT);
    expect(verdict.verdict).toBe("failed");
    expect(verdict.reason).toContain("请重新执行");
  });

  it("history 200 {} + /queue 仍在排队 → queued，留待下一轮重试", async () => {
    respondWith({ queue_pending: [{ prompt_id: PROMPT }], queue_running: [] });

    expect(await promptStillQueued(BASE, PROMPT)).toBe("queued");
    const verdict = await verdictWhenMissing(BASE, PROMPT);
    expect(verdict.verdict).toBe("unknown");
    expect(verdict.reason).toContain("仍在排队");
  });

  it.each([
    ["非 200", () => respondWith({ error: "boom" }, 500)],
    [
      "超时",
      () =>
        safeFetchMock.mockRejectedValue(
          new DOMException("The operation was aborted.", "TimeoutError"),
        ),
    ],
    ["网络错误", () => safeFetchMock.mockRejectedValue(new Error("ECONNREFUSED"))],
    [
      "响应解析失败",
      () => safeFetchMock.mockImplementation(() => Promise.resolve(new Response("not-json"))),
    ],
  ])("history 200 {} + /queue 探测%s → unknown，不得判 FAILED", async (_label, arrange) => {
    arrange();

    expect(await promptStillQueued(BASE, PROMPT)).toBe("unknown");
    const verdict = await verdictWhenMissing(BASE, PROMPT);
    expect(verdict.verdict).toBe("unknown");
    expect(verdict.reason).toContain("下次重试");
  });
});
