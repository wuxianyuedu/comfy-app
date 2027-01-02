/**
 * `/api/llm/ollama-start` 的 **GET 重副作用闸**：这次 GET 会对配置的 Ollama 地址发
 * 一次 `safeFetch`（2s 超时）。跨站页面用 `<img>` / 导航（无 Origin）能反复触发它。
 *
 * mock 边界：替鉴权入口与外部网络请求（都是外部边界），闸与限流真跑。
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { userMock, fetchMock } = vi.hoisted(() => ({
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
  fetchMock: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);
vi.mock("~/lib/network/outbound-url.server", () => ({
  safeFetch: (url: string, init?: RequestInit) => fetchMock(url, init),
}));

const { GET } = await import("./route");

function requestFor(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://127.0.0.1:3100/api/llm/ollama-start", {
    headers: { host: "127.0.0.1:3100", ...headers },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  userMock.mockResolvedValue({ id: "u-1" });
  fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
});

describe("GET /api/llm/ollama-start —— 重副作用闸", () => {
  it("带 Origin 的跨站请求 → 403，且一次探测都不发", async () => {
    const res = await GET(requestFor({ origin: "https://evil.example" }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("没有 Origin 但 Sec-Fetch-Site: cross-site → 403", async () => {
    const res = await GET(requestFor({ "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("Host 不是回环 → 403", async () => {
    const res = await GET(requestFor({ host: "192.168.1.20:3100" }));
    expect(res.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("本机同源 → 200 且真的探了一次", async () => {
    const res = await GET(requestFor());
    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
