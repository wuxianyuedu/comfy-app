import { describe, expect, it } from "vitest";

import { buildContentSecurityPolicy, cspNonceEnabled, createCspNonce } from "~/lib/csp";

describe("csp policy", () => {
  it("生产档默认带 nonce + strict-dynamic，不含 unsafe-inline", () => {
    const csp = buildContentSecurityPolicy({ isDev: false, nonce: "abc123" });
    expect(csp).toContain("script-src 'self' 'nonce-abc123' 'strict-dynamic'");
    expect(csp).not.toContain("'unsafe-inline'; script-src"); // guard shape
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/u);
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-eval'/u);
    expect(csp).toContain("upgrade-insecure-requests");
    expect(csp).toContain("report-uri /api/csp-report");
  });

  it("开发档带 nonce 时保留 unsafe-eval 但不回退 unsafe-inline", () => {
    const csp = buildContentSecurityPolicy({ isDev: true, nonce: "devnonce" });
    expect(csp).toContain("script-src 'self' 'nonce-devnonce' 'strict-dynamic' 'unsafe-eval'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/u);
    expect(csp).not.toContain("upgrade-insecure-requests");
  });

  it("回退档（无 nonce）保持历史行为", () => {
    expect(buildContentSecurityPolicy({ isDev: false })).toContain(
      "script-src 'self' 'unsafe-inline'",
    );
    expect(buildContentSecurityPolicy({ isDev: true })).toContain(
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    );
  });

  it("COMFY_CSP_NONCE 只有显式 0 才关闭", () => {
    expect(cspNonceEnabled("0")).toBe(false);
    expect(cspNonceEnabled("1")).toBe(true);
    expect(cspNonceEnabled(undefined)).toBe(true);
    expect(cspNonceEnabled("")).toBe(true);
  });

  it("nonce 是 base64 且每次不同", () => {
    const a = createCspNonce();
    const b = createCspNonce();
    expect(a).toMatch(/^[A-Za-z0-9+/=]+$/u);
    expect(a.length).toBeGreaterThan(10);
    expect(a).not.toBe(b);
  });
});
