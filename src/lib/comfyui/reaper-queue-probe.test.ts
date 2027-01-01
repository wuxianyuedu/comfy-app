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

  async function expectUnknownVerdict(): Promise<void> {
    expect(await promptStillQueued(BASE, PROMPT)).toBe("unknown");
    const verdict = await verdictWhenMissing(BASE, PROMPT);
    expect(verdict.verdict).toBe("unknown");
    expect(verdict.reason).toContain("下次重试");
  }

  it("history 200 {} + /queue 返回非 200 → unknown，不得判 FAILED", async () => {
    respondWith({ error: "boom" }, 500);
    await expectUnknownVerdict();
  });

  it("history 200 {} + /queue 超时 → unknown，不得判 FAILED", async () => {
    safeFetchMock.mockRejectedValue(new DOMException("The operation was aborted.", "TimeoutError"));
    await expectUnknownVerdict();
  });

  it("history 200 {} + /queue 网络错误 → unknown，不得判 FAILED", async () => {
    safeFetchMock.mockRejectedValue(new Error("ECONNREFUSED"));
    await expectUnknownVerdict();
  });

  it("history 200 {} + /queue 响应解析失败 → unknown，不得判 FAILED", async () => {
    safeFetchMock.mockImplementation(() => Promise.resolve(new Response("not-json")));
    await expectUnknownVerdict();
  });
});
