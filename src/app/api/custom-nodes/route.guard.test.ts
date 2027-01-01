/* sequential-await: 逐次打满窗口预算，顺序等待是判据本身（并发会一次挤满计数） */
/**
 * `/api/custom-nodes` 的 **GET 重副作用闸**（跨站 / 非回环 → 限流）。
 *
 * 这条 GET 在缓存冷或超过 5s 时会走流式分支，对每个扫描根起 Python 子进程扫 AST。
 * 浏览器用 `<img src>` / 导航 / `fetch(url, {mode:"no-cors"})` 打的 GET 可以不带
 * `Origin` ⇒ 写端点那套「无 Origin = 本机工具」的判据在这里恒放行；同网段直连压测
 * 更是连浏览器那层的判据都不经过。这里钉的就是「这一族请求在起任何子进程之前被挡下」。
 *
 * mock 边界：只替鉴权入口（外部边界），闸与限流都是真跑。
 */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { userMock } = vi.hoisted(() => ({
  userMock: vi.fn<() => Promise<{ id: string } | null>>(),
}));

vi.mock("~/server/auth/request-user", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory24(userMock),
);

const { GET } = await import("./route");

/** 本机界面同源形态：`Host` 是回环、无 Origin。 */
function localRequest(headers: Record<string, string> = {}): NextRequest {
  return new NextRequest("http://127.0.0.1:3000/api/custom-nodes", {
    headers: { host: "127.0.0.1:3000", ...headers },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  userMock.mockResolvedValue({ id: "user-a" });
});

describe("GET /api/custom-nodes —— 重副作用闸", () => {
  it("带 Origin 的跨站请求 → 403", async () => {
    const res = await GET(localRequest({ origin: "https://evil.example" }));
    expect(res.status).toBe(403);
  });

  it("没有 Origin 但 Sec-Fetch-Site: cross-site → 403", async () => {
    const res = await GET(localRequest({ "sec-fetch-site": "cross-site" }));
    expect(res.status).toBe(403);
  });

  it("Host 不是回环（同网段直连压测）→ 403", async () => {
    const res = await GET(localRequest({ host: "192.168.1.20:3000" }));
    expect(res.status).toBe(403);
  });

  it("未登录 → 401（鉴权排在闸之前）", async () => {
    userMock.mockResolvedValue(null);
    const res = await GET(localRequest({ origin: "https://evil.example" }));
    expect(res.status).toBe(401);
  });

  it("窗口内超过 10 次 → 429", async () => {
    for (let i = 0; i < 10; i += 1) {
      const res = await GET(localRequest({ origin: "https://evil.example" }));
      expect(res.status).toBe(403);
    }
    /* 被闸挡下的请求不占桶：本机调用仍拿得到预算（上面 10 次是 403 不是 429）。 */
    for (let i = 0; i < 10; i += 1) {
      const res = await GET(localRequest());
      expect(res.status).not.toBe(429);
    }
    const res = await GET(localRequest());
    expect(res.status).toBe(429);
  });
});
