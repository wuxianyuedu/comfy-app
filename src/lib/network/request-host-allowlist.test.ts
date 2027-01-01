import { describe, expect, it } from "vitest";

import {
  hostnameFromHostHeader,
  isAllowedHostHeader,
  parseAllowedHostList,
  portFromHostHeader,
} from "./request-host-allowlist";

describe("parseAllowedHostList", () => {
  it("逗号分隔、逐项 trim + 小写，空项丢掉", () => {
    expect(parseAllowedHostList("192.168.1.10, Dev.Local ,,")).toEqual([
      "192.168.1.10",
      "dev.local",
    ]);
  });

  it("没配就是空名单（不是「任意 Host 都放行」）", () => {
    expect(parseAllowedHostList(undefined)).toEqual([]);
    expect(parseAllowedHostList("")).toEqual([]);
  });
});

describe("hostnameFromHostHeader", () => {
  it("四种写法都取到主机名（端口剥掉，IPv6 方括号保留）", () => {
    expect(hostnameFromHostHeader("127.0.0.1:3100")).toBe("127.0.0.1");
    expect(hostnameFromHostHeader("localhost")).toBe("localhost");
    expect(hostnameFromHostHeader("[::1]:3100")).toBe("[::1]");
    expect(hostnameFromHostHeader("LOCALHOST:3100")).toBe("localhost");
  });

  it("未括起来的 IPv6 字面量不被当成「主机:端口」切开", () => {
    expect(hostnameFromHostHeader("::1")).toBe("::1");
  });

  it("缺头 / 空串回 null（拿不到判据时判否）", () => {
    expect(hostnameFromHostHeader(null)).toBeNull();
    expect(hostnameFromHostHeader("   ")).toBeNull();
  });
});

describe("portFromHostHeader", () => {
  it("有端口取端口，没端口回空串", () => {
    expect(portFromHostHeader("127.0.0.1:3100")).toBe("3100");
    expect(portFromHostHeader("localhost")).toBe("");
    expect(portFromHostHeader("[::1]:3100")).toBe("3100");
    expect(portFromHostHeader(null)).toBe("");
  });
});

describe("isAllowedHostHeader", () => {
  it("回环一族放行（含 127.0.0.0/8 与 ::1）", () => {
    for (const host of ["127.0.0.1:3100", "localhost:3100", "[::1]:3100", "127.0.0.2:3100"]) {
      expect(isAllowedHostHeader(host, []), host).toBe(true);
    }
  });

  it("DNS 重绑定形状（攻击者域名）拒绝 —— 这正是本模块存在的理由", () => {
    expect(isAllowedHostHeader("attacker.example:3100", [])).toBe(false);
  });

  it("近似串不算回环", () => {
    for (const host of ["127.evil.com", "localhost.evil.com", "10.0.0.5:3100", "::2"]) {
      expect(isAllowedHostHeader(host, []), host).toBe(false);
    }
  });

  it("配置里列出的 host 放行（大小写 / 端口无关）", () => {
    expect(isAllowedHostHeader("Dev.Local:3100", ["dev.local"])).toBe(true);
    expect(isAllowedHostHeader("192.168.1.10:3100", ["192.168.1.10:9999"])).toBe(true);
    expect(isAllowedHostHeader("192.168.1.10:3100", ["192.168.1.11"])).toBe(false);
  });

  it("缺头 / 空串一律拒（fail-closed）", () => {
    expect(isAllowedHostHeader(null, ["dev.local"])).toBe(false);
    expect(isAllowedHostHeader("  ", ["dev.local"])).toBe(false);
  });

  it("缺省名单读 COMFYAPP_ALLOWED_HOSTS", () => {
    const previous = process.env["COMFYAPP_ALLOWED_HOSTS"];
    process.env["COMFYAPP_ALLOWED_HOSTS"] = "dev.local";
    try {
      expect(isAllowedHostHeader("dev.local:3100")).toBe(true);
      expect(isAllowedHostHeader("other.local:3100")).toBe(false);
    } finally {
      if (previous === undefined) {
        delete process.env["COMFYAPP_ALLOWED_HOSTS"];
      } else {
        process.env["COMFYAPP_ALLOWED_HOSTS"] = previous;
      }
    }
  });
});
