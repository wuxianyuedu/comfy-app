import { NextRequest } from "next/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const fetchRequestHandler = vi.fn();
const createTRPCContext = vi.fn();

vi.mock("@trpc/server/adapters/fetch", () => ({
  fetchRequestHandler: (...args: Array<unknown>): unknown => fetchRequestHandler(...args),
}));
vi.mock("~/env", () => ({ env: { NODE_ENV: "test" } }));
vi.mock("~/server/api/root", () => ({ appRouter: {} }));
vi.mock("~/server/api/trpc", () => ({
  createTRPCContext: (...args: Array<unknown>): unknown => createTRPCContext(...args),
}));
vi.mock("~/server/lib/logger", () => ({ logger: { error: vi.fn() } }));

describe("/api/trpc route 同源闸", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("POST 跨站请求被同源闸拒绝，不进入 tRPC", async () => {
    fetchRequestHandler.mockResolvedValue(new Response("ok"));
    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo", {
        method: "POST",
        headers: { origin: "https://evil.example", host: "127.0.0.1:3000" },
      }),
    );
    expect(res.status).toBe(403);
    expect(fetchRequestHandler).not.toHaveBeenCalled();
  });

  it("POST 同源请求放行到 tRPC", async () => {
    fetchRequestHandler.mockResolvedValue(new Response("ok"));
    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" },
      }),
    );
    expect(res.status).toBe(200);
    expect(fetchRequestHandler).toHaveBeenCalledOnce();
  });

  it("GET 不因方法只读就跳过入口 Host 闸：跨站 Origin 仍放行（GET 读不到跨站响应），但攻击者 Host 一律 403", async () => {
    fetchRequestHandler.mockResolvedValue(new Response("ok"));
    const { GET } = await import("./route");
    const sameOriginGet = await GET(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo?input={}", {
        method: "GET",
        headers: { origin: "https://evil.example", host: "127.0.0.1:3000" },
      }),
    );
    expect(sameOriginGet.status).toBe(200);
    expect(fetchRequestHandler).toHaveBeenCalledOnce();

    const rebound = await GET(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo?input={}", {
        method: "GET",
        headers: { origin: "http://attacker.example:3000", host: "attacker.example:3000" },
      }),
    );
    expect(rebound.status).toBe(403);
    expect(fetchRequestHandler).toHaveBeenCalledOnce();
  });

  it("DNS 重绑定形状的 POST 同样 403（Host 与 Origin 都是攻击者域名）", async () => {
    fetchRequestHandler.mockResolvedValue(new Response("ok"));
    const { POST } = await import("./route");
    const res = await POST(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo", {
        method: "POST",
        headers: { origin: "http://attacker.example:3000", host: "attacker.example:3000" },
      }),
    );
    expect(res.status).toBe(403);
    expect(fetchRequestHandler).not.toHaveBeenCalled();
  });

  it("缺 Host 时按 `request.url` 的主机判（与重副作用 GET 那把闸同一口径）", async () => {
    fetchRequestHandler.mockResolvedValue(new Response("ok"));
    const { GET } = await import("./route");
    /* 真实 HTTP/1.1 请求必带 Host；缺头只出现在合成请求上。回环 URL 放行、非回环 URL 拒。 */
    const loopback = await GET(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo?input={}", { method: "GET" }),
    );
    expect(loopback.status).toBe(200);
    fetchRequestHandler.mockClear();
    const outside = await GET(
      new NextRequest("http://attacker.example:3000/api/trpc/foo?input={}", { method: "GET" }),
    );
    expect(outside.status).toBe(403);
    expect(fetchRequestHandler).not.toHaveBeenCalled();
  });
});
