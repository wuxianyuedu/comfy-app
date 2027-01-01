import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";

import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { rejectUnguardedWrite } from "./rest-write-guard";

function requestFor(origin?: string, ip = "127.0.0.1"): NextRequest {
  const headers = new Headers();
  if (origin !== undefined) {
    headers.set("origin", origin);
  }
  /* 入口 Host 闸要求带合法 `Host` 头（真实 HTTP 请求必带，Node 的 Request 不自动补）。 */
  headers.set("host", "127.0.0.1:3000");
  headers.set("x-forwarded-for", ip);
  return new NextRequest("http://127.0.0.1:3000/api/x", { headers, method: "POST" });
}

describe("rejectUnguardedWrite（写端点两道闸的合成出口）", () => {
  beforeEach(() => {
    resetRateLimitBuckets();
  });

  it("本机形态（无 Origin）且未超预算 → 放行", () => {
    expect(rejectUnguardedWrite(requestFor(), "x-write", 3)).toBeNull();
  });

  it("跨站来源先被同源闸挡下（403），轮不到限流", () => {
    const res = rejectUnguardedWrite(requestFor("https://evil.example"), "x-write", 3);
    expect(res?.status).toBe(403);
  });

  it("超出预算 → 429；预算按调用处给的档位，不用默认值", () => {
    for (let i = 0; i < 3; i += 1) {
      expect(rejectUnguardedWrite(requestFor(), "x-write", 3)).toBeNull();
    }
    expect(rejectUnguardedWrite(requestFor(), "x-write", 3)?.status).toBe(429);
    /* 桶名隔离：另一个端点同 IP 不受影响 */
    expect(rejectUnguardedWrite(requestFor(), "y-write", 3)).toBeNull();
  });
});
