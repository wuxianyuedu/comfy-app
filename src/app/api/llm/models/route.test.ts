/**
 * `/api/llm/models` 的契约：`local` 优先 `/api/tags`、失败回落 `{base}/models`；
 * 远端探测按已存配置（含 API Key）对配置的上游发 `safeFetch`。
 *
 * 这里钉的是「它到底会外联，所以必须有两道闸」那一面：跨站 / 非回环 → 403，
 * 超预算 → 429，以及同一 key 的并发请求只外联一次（缓存 + 单飞）。
 */
/* sequential-await: 逐次打满窗口预算，顺序等待是判据本身（并发会一次挤满计数） */
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { cacheDel } from "~/lib/server-cache";
import { isRecord } from "~/lib/is-record";

const { userMock, getLLMConfigMock } = vi.hoisted(() => ({
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
  getLLMConfigMock: vi.fn<() => Promise<{ apiKey: string | null; baseUrl: string }>>(),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);
vi.mock("~/lib/llm/server", () => ({
  getLLMConfig: getLLMConfigMock,
  describeFetchFailure: () => "网络请求失败",
}));

const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();
vi.mock("~/lib/network/outbound-url.server", () => ({
  safeFetch: (url: string, init?: RequestInit) => fetchMock(url, init),
}));

const { GET } = await import("./route");

const BASE_URL = "https://remote.example/v1";

function requestFor(headers: Record<string, string> = {}, query = "provider=remote"): NextRequest {
  return new NextRequest(`http://127.0.0.1:3100/api/llm/models?${query}`, {
    headers: { host: "127.0.0.1:3100", ...headers },
  });
}

function jsonResponse(payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  });
}

async function bodyOf(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json();
  if (!isRecord(parsed)) {
    throw new Error("响应体不是对象");
  }
  return parsed;
}

beforeEach(() => {
  resetRateLimitBuckets();
  cacheDel("llm-models:remote::https://remote.example/v1");
  userMock.mockReset();
  userMock.mockResolvedValue({ id: "u-1" });
  getLLMConfigMock.mockReset();
  getLLMConfigMock.mockResolvedValue({ baseUrl: BASE_URL, apiKey: "sk-test" });
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(jsonResponse({ data: [{ id: "m-1" }, { id: "m-2" }] }));
});

afterEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/llm/models —— 跨站与限流（它会拿已存 API Key 外联）", () => {
  it("带 Origin 的跨站请求 → 403，且一次外联都不发", async () => {
    const res = await GET(requestFor({ origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("没有 Origin 但 Sec-Fetch-Site: cross-site → 403", async () => {
    const res = await GET(requestFor({ "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Host 不是回环（同网段直连压测）→ 403", async () => {
    const res = await GET(requestFor({ host: "192.168.1.20:3100" }));
    expect(res.status).toBe(403);
  });

  it("窗口内超过 10 次 → 429", async () => {
    for (let i = 0; i < 10; i += 1) {
      expect((await GET(requestFor())).status).toBe(200);
    }
    expect((await GET(requestFor())).status).toBe(429);
  });

  it("并发未命中只外联一次（缓存 + 单飞），第二次 GET 复用载荷", async () => {
    const [a, b] = await Promise.all([GET(requestFor()), GET(requestFor())]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(bodyOf(a)).resolves.toMatchObject({ ok: true, models: ["m-1", "m-2"] });
    // 缓存的是载荷不是 Response：第二次命中仍要读到完整正文（读过一次的流会空）
    await expect(bodyOf(b)).resolves.toMatchObject({ ok: true, models: ["m-1", "m-2"] });
    const again = await GET(requestFor());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await expect(bodyOf(again)).resolves.toMatchObject({ ok: true, models: ["m-1", "m-2"] });
  });

  it("未登录 → 401", async () => {
    userMock.mockResolvedValue(null);
    expect((await GET(requestFor())).status).toBe(401);
  });
});
