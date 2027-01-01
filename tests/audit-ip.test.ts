import { describe, expect, it } from "vitest";

import { resolveAuditIp } from "../src/server/lib/audit-ip";

describe("resolveAuditIp", () => {
  it("默认不信任 X-Forwarded-For（直连场景）", () => {
    const headers = new Headers({ "x-forwarded-for": "1.2.3.4" });
    expect(resolveAuditIp(headers, {})).toBe("unknown");
  });

  it("受信代理场景取最右侧非受信代理地址", () => {
    const headers = new Headers({ "x-forwarded-for": "203.0.113.9, 10.0.0.5" });
    expect(resolveAuditIp(headers, { COMFY_TRUSTED_PROXIES: "10.0.0.5" })).toBe("203.0.113.9");
  });

  it("XFF 含伪造值时跳过非法项并返回可用 IP", () => {
    const headers = new Headers({ "x-forwarded-for": "198.51.100.7, not-an-ip, 10.0.0.5" });
    expect(resolveAuditIp(headers, { COMFY_TRUSTED_PROXIES: "10.0.0.5" })).toBe("198.51.100.7");
  });

  it("没有可用 IP 时返回 unknown", () => {
    const headers = new Headers({ "x-forwarded-for": "garbage" });
    expect(resolveAuditIp(headers, { COMFY_TRUSTED_PROXIES: "127.0.0.1" })).toBe("unknown");
  });
});
