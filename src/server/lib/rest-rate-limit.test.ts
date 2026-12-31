import { beforeEach, describe, expect, it } from "vitest";

import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { rejectOverRateLimit } from "./rest-rate-limit";

const ENDPOINT = "http://127.0.0.1:3100/api/llm/test";

function requestFor(ip = "203.0.113.9"): Request {
  return new Request(ENDPOINT, {
    method: "POST",
    headers: { "x-forwarded-for": ip },
  });
}

describe("rejectOverRateLimit（REST 端点限流）", () => {
  beforeEach(() => {
    resetRateLimitBuckets();
  });

  it("窗口内前 20 次放行，第 21 次 → 429 且带 Retry-After", () => {
    for (let i = 0; i < 20; i += 1) {
      expect(rejectOverRateLimit(requestFor(), "llm-test")).toBeNull();
    }
    const limited = rejectOverRateLimit(requestFor(), "llm-test");
    expect(limited?.status).toBe(429);
    const retryAfter = limited?.headers.get("retry-after") ?? "";
    expect(retryAfter).toMatch(/^[1-9]\d*$/);
  });

  it("不同端点各自一桶：A 端点打满不影响 B 端点", () => {
    for (let i = 0; i < 20; i += 1) {
      expect(rejectOverRateLimit(requestFor(), "llm-test")).toBeNull();
    }
    expect(rejectOverRateLimit(requestFor(), "comfy-ensure")).toBeNull();
  });

  it("键只看端点、不看 x-forwarded-for：伪造来源头换不到新桶", () => {
    for (let i = 0; i < 20; i += 1) {
      expect(rejectOverRateLimit(requestFor("203.0.113.9"), "llm-test")).toBeNull();
    }
    const forged = rejectOverRateLimit(requestFor("203.0.113.99"), "llm-test");
    expect(forged?.status).toBe(429);
  });

  it("不带 x-forwarded-for（本机直连）同样计桶，不抛错", () => {
    const req = new Request(ENDPOINT, { method: "POST" });
    for (let i = 0; i < 20; i += 1) {
      expect(rejectOverRateLimit(req, "llm-test")).toBeNull();
    }
    expect(rejectOverRateLimit(req, "llm-test")?.status).toBe(429);
  });

  it("429 回包保持 REST 错误信封", async () => {
    for (let i = 0; i < 20; i += 1) {
      rejectOverRateLimit(requestFor(), "llm-test");
    }
    const limited = rejectOverRateLimit(requestFor(), "llm-test");
    await expect(limited?.json()).resolves.toEqual({ error: "请求过于频繁，请稍后再试" });
  });
});
