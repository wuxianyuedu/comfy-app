import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it } from "vitest";

import { resetRateLimitBuckets } from "~/server/api/middleware/rate-limit";
import { rejectCrossSiteRead, rejectUnguardedSideEffectRead } from "./read-side-effect-guard";

/** 本机界面同源形态（`Host` 是回环、无 Origin —— 与真机 `<img>` / 导航请求同形）。 */
function localRequest(headers: Record<string, string> = {}, url = "http://127.0.0.1:3100/api/x") {
  return new NextRequest(url, { headers: { host: "127.0.0.1:3100", ...headers } });
}

describe("rejectUnguardedSideEffectRead（重副作用 GET 的两道闸）", () => {
  beforeEach(() => {
    resetRateLimitBuckets();
  });

  it("本机同源且未超预算 → 放行", () => {
    const res = rejectUnguardedSideEffectRead(localRequest(), "x-read", 3);
    expect(res).toBeNull();
  });

  it("带 Origin 的跨站来源 → 403（复用写端点那份同源判据）", () => {
    const res = rejectUnguardedSideEffectRead(
      localRequest({ origin: "https://evil.example" }),
      "x-read",
      3,
    );
    expect(res?.status).toBe(403);
  });

  it("没有 Origin 但 Sec-Fetch-Site: cross-site（`<img>` / 导航那一形）→ 403", () => {
    const res = rejectUnguardedSideEffectRead(
      localRequest({ "sec-fetch-site": "cross-site" }),
      "x-read",
      3,
    );
    expect(res?.status).toBe(403);
  });

  it("Sec-Fetch-Site: same-site / same-origin 之外的一律拒（只有 same-origin 与 none 放行）", () => {
    expect(
      rejectUnguardedSideEffectRead(localRequest({ "sec-fetch-site": "same-site" }), "x-read", 3)
        ?.status,
    ).toBe(403);
    expect(
      rejectUnguardedSideEffectRead(localRequest({ "sec-fetch-site": "same-origin" }), "x-read", 3),
    ).toBeNull();
    expect(
      rejectUnguardedSideEffectRead(localRequest({ "sec-fetch-site": "none" }), "x-read", 3),
    ).toBeNull();
  });

  it("Host 不是回环（同网段用网卡地址访问）→ 403，哪怕不带任何浏览器安全头", () => {
    const res = rejectUnguardedSideEffectRead(
      localRequest({ host: "192.168.1.20:3100" }),
      "x-read",
      3,
    );
    expect(res?.status).toBe(403);
  });

  it("缺 Host 时回落 URL 的主机判：回环放行、非回环拒绝", () => {
    const loopback = new NextRequest("http://127.0.0.1:3100/api/x");
    expect(rejectUnguardedSideEffectRead(loopback, "x-read", 3)).toBeNull();
    const outside = new NextRequest("http://192.168.1.20:3100/api/x");
    expect(rejectUnguardedSideEffectRead(outside, "x-read", 3)?.status).toBe(403);
  });

  it("跨站先被挡下：被拒的请求不占限流桶（预算留给真正的本机调用）", () => {
    for (let i = 0; i < 10; i += 1) {
      rejectUnguardedSideEffectRead(localRequest({ origin: "https://evil.example" }), "x-read", 3);
    }
    for (let i = 0; i < 3; i += 1) {
      expect(rejectUnguardedSideEffectRead(localRequest(), "x-read", 3)).toBeNull();
    }
    expect(rejectUnguardedSideEffectRead(localRequest(), "x-read", 3)?.status).toBe(429);
  });

  it("超出预算 → 429 且带 Retry-After", () => {
    for (let i = 0; i < 3; i += 1) {
      expect(rejectUnguardedSideEffectRead(localRequest(), "x-read", 3)).toBeNull();
    }
    const limited = rejectUnguardedSideEffectRead(localRequest(), "x-read", 3);
    expect(limited?.status).toBe(429);
    expect(limited?.headers.get("retry-after")).toMatch(/^[1-9]\d*$/);
  });

  it("桶按端点分开：A 端点打满不影响 B 端点", () => {
    for (let i = 0; i < 3; i += 1) {
      rejectUnguardedSideEffectRead(localRequest(), "x-read", 3);
    }
    expect(rejectUnguardedSideEffectRead(localRequest(), "y-read", 3)).toBeNull();
  });
});

describe("rejectCrossSiteRead（只判跨站 / 回环那一半）", () => {
  it("Origin 同源放行、跨站 403", () => {
    expect(rejectCrossSiteRead(localRequest({ origin: "http://127.0.0.1:3100" }))).toBeNull();
    expect(rejectCrossSiteRead(localRequest({ origin: "http://127.0.0.1:4000" }))?.status).toBe(
      403,
    );
  });

  it("启动页那一族 Origin（tauri 壳）放行", () => {
    for (const origin of ["http://tauri.localhost", "tauri://localhost"]) {
      expect(rejectCrossSiteRead(localRequest({ origin }))).toBeNull();
    }
  });
});
