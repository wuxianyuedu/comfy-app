import { describe, expect, it } from "vitest";

import { classifyIpLiteral } from "./ip-classify";

describe("classifyIpLiteral（IPv4 黑名单与 IPv6 白名单）", () => {
  it("IPv4 各段各归各类", () => {
    expect(classifyIpLiteral("0.0.0.0")).toBe("blocked");
    expect(classifyIpLiteral("127.0.0.1")).toBe("loopback");
    expect(classifyIpLiteral("169.254.169.254")).toBe("link-local");
    expect(classifyIpLiteral("10.1.2.3")).toBe("private");
    expect(classifyIpLiteral("172.16.0.1")).toBe("private");
    expect(classifyIpLiteral("192.168.1.1")).toBe("private");
    expect(classifyIpLiteral("100.64.0.1")).toBe("private");
    expect(classifyIpLiteral("198.18.0.1")).toBe("private");
    expect(classifyIpLiteral("224.0.0.1")).toBe("blocked");
    expect(classifyIpLiteral("255.255.255.255")).toBe("blocked");
    expect(classifyIpLiteral("93.184.216.34")).toBe("public");
  });

  it("IPv6 只放行可路由的全局单播（白名单），非 global unicast 一律不可出网", () => {
    expect(classifyIpLiteral("::1")).toBe("loopback");
    expect(classifyIpLiteral("::")).toBe("blocked");
    expect(classifyIpLiteral("fc00::1")).toBe("private");
    expect(classifyIpLiteral("fd12:3456::1")).toBe("private");
    expect(classifyIpLiteral("fe80::1")).toBe("link-local");
    expect(classifyIpLiteral("fec0::1")).toBe("private");
    expect(classifyIpLiteral("ff02::1")).toBe("blocked");
    // 2000::/3 里的保留段：Teredo 与文档段
    expect(classifyIpLiteral("2001::1")).toBe("blocked");
    expect(classifyIpLiteral("2001:0:4136:e378::1")).toBe("blocked");
    expect(classifyIpLiteral("2001:db8::1")).toBe("blocked");
    expect(classifyIpLiteral("2001:4860:4860::8888")).toBe("public");
    expect(classifyIpLiteral("2606:2800:220:1:248:1893:25c8:1946")).toBe("public");
  });

  it("内嵌 IPv4 的过渡/兼容前缀拆出 IPv4 后按 IPv4 的尺判", () => {
    // ::/96 IPv4-compatible
    expect(classifyIpLiteral("::127.0.0.1")).toBe("loopback");
    expect(classifyIpLiteral("::7f00:1")).toBe("loopback");
    expect(classifyIpLiteral("::a00:1")).toBe("private");
    // ::ffff:0:0/96 IPv4-mapped
    expect(classifyIpLiteral("::ffff:127.0.0.1")).toBe("loopback");
    expect(classifyIpLiteral("::ffff:7f00:1")).toBe("loopback");
    expect(classifyIpLiteral("::ffff:169.254.169.254")).toBe("link-local");
    expect(classifyIpLiteral("::ffff:93.184.216.34")).toBe("public");
    // 64:ff9b::/96 NAT64
    expect(classifyIpLiteral("64:ff9b::7f00:1")).toBe("loopback");
    expect(classifyIpLiteral("64:ff9b::a9fe:a9fe")).toBe("link-local");
    expect(classifyIpLiteral("64:ff9b::808:808")).toBe("public");
    // 2002::/16 6to4
    expect(classifyIpLiteral("2002:7f00:1::")).toBe("loopback");
    expect(classifyIpLiteral("2002:a00:1::1")).toBe("private");
    expect(classifyIpLiteral("2002:808:808::1")).toBe("public");
  });

  it("带 zone id 的 IPv6 仍按地址本身判", () => {
    expect(classifyIpLiteral("fe80::1%eth0")).toBe("link-local");
  });

  it("不是 IP 字面量返回 null（调用方据此区分域名）", () => {
    expect(classifyIpLiteral("example.com")).toBeNull();
    expect(classifyIpLiteral("")).toBeNull();
    expect(classifyIpLiteral("1.2.3.4.5")).toBeNull();
    expect(classifyIpLiteral("::1::2")).toBeNull();
  });
});
