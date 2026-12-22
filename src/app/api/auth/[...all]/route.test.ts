import { afterEach, describe, expect, it, vi } from "vitest";

const getHandler = vi.fn();
const postHandler = vi.fn();

vi.mock("better-auth/next-js", () => ({
  toNextJsHandler: () => ({ GET: getHandler, POST: postHandler }),
}));
vi.mock("~/server/better-auth", () => ({ auth: { handler: {} } }));

describe("/api/auth/[...all] route 同源闸", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("POST 跨站请求被同源闸拒绝，不进入 better-auth", async () => {
    postHandler.mockResolvedValue(new Response("ok"));
    const { POST } = await import("./route");
    const res = await POST(
      new Request("http://127.0.0.1:3000/api/auth/sign-in", {
        method: "POST",
        headers: { origin: "https://evil.example", host: "127.0.0.1:3000" },
      }) as never,
    );
    expect(res.status).toBe(403);
    expect(postHandler).not.toHaveBeenCalled();
  });

  it("POST 同源请求放行到 better-auth", async () => {
    postHandler.mockResolvedValue(new Response("ok"));
    const { POST } = await import("./route");
    const res = await POST(
      new Request("http://127.0.0.1:3000/api/auth/sign-in", {
        method: "POST",
        headers: { origin: "http://127.0.0.1:3000", host: "127.0.0.1:3000" },
      }) as never,
    );
    expect(res.status).toBe(200);
    expect(postHandler).toHaveBeenCalledOnce();
  });

  it("GET 直接透传（不加写方法同源闸）", async () => {
    getHandler.mockResolvedValue(new Response("ok"));
    const { GET } = await import("./route");
    const res = await GET(new Request("http://127.0.0.1:3000/api/auth/session") as never);
    expect(res.status).toBe(200);
    expect(getHandler).toHaveBeenCalledOnce();
  });
});
