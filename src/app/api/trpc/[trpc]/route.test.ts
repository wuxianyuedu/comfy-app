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

  it("GET 请求不经同源闸（查询不拦）", async () => {
    fetchRequestHandler.mockResolvedValue(new Response("ok"));
    const { GET } = await import("./route");
    const res = await GET(
      new NextRequest("http://127.0.0.1:3000/api/trpc/foo?input={}", {
        method: "GET",
        headers: { origin: "https://evil.example", host: "127.0.0.1:3000" },
      }),
    );
    expect(res.status).toBe(200);
    expect(fetchRequestHandler).toHaveBeenCalledOnce();
  });
});
