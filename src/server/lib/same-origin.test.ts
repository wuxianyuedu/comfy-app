import { describe, expect, it } from "vitest";

import { rejectCrossOriginWrite, rejectDisallowedHost } from "./same-origin";

/* 「只有闸会读的事实」的最小请求（路由里传的 NextRequest 是它的超集）。
 * Host 头用裸 Headers 造：`new Request(...)` 在 Node 里**不会**自动补 Host（那是连接层
 * 的事），而判据正是要看 Host —— 夹具显式给，与真实 HTTP 请求一致。 */
function req(url: string, headers: Record<string, string>): Pick<Request, "headers" | "url"> {
  return { headers: new Headers(headers), url };
}

const LOOPBACK_HOST = "127.0.0.1:3100";

describe("rejectDisallowedHost（入口 Host 闸）", () => {
  it("回环 Host（含端口）放行", () => {
    for (const host of ["127.0.0.1:3100", "localhost:3100", "[::1]:3100", "127.0.0.2:3100"]) {
      expect(
        rejectDisallowedHost(req("http://127.0.0.1:3100/api/health", { host })),
        host,
      ).toBeNull();
    }
  });

  it("DNS 重绑定形状（Host 是攻击者域名）→ 403", () => {
    const res = rejectDisallowedHost(
      req("http://127.0.0.1:3100/api/trpc/project.list", { host: "attacker.example:3100" }),
    );
    expect(res?.status).toBe(403);
  });

  it("缺 Host 时回落 `request.url` 的主机判（与重副作用 GET 那把闸同一口径）", () => {
    /* 真实 HTTP/1.1 请求必带 Host；缺头只出现在合成请求上。按 URL 的主机判：
     * 回环放行、非回环拒绝 —— 重绑定页面的 Host 恒是攻击者域名，这里挡的是那一格。 */
    expect(rejectDisallowedHost(req("http://127.0.0.1:3100/api/health", {}))).toBeNull();
    expect(rejectDisallowedHost(req("http://attacker.example:3100/api/health", {}))?.status).toBe(
      403,
    );
  });

  it("Host 头为空串时同样回落到 URL 的主机（空串不算一个可判等的 Host）", () => {
    expect(
      rejectDisallowedHost(req("http://127.0.0.1:3100/api/health", { host: "   " })),
    ).toBeNull();
    expect(
      rejectDisallowedHost(req("http://attacker.example:3100/api/health", { host: "   " }))?.status,
    ).toBe(403);
  });

  it("近似串不算回环（`127.evil.com` 这类）", () => {
    for (const host of ["127.evil.com:3100", "notlocalhost:3100", "10.0.0.5:3100"]) {
      expect(
        rejectDisallowedHost(req("http://127.0.0.1:3100/api/health", { host }))?.status,
        host,
      ).toBe(403);
    }
  });

  it("配置里显式列出的监听 host 放行（非回环联调）", () => {
    const previous = process.env["COMFYAPP_ALLOWED_HOSTS"];
    process.env["COMFYAPP_ALLOWED_HOSTS"] = "192.168.1.10, dev.local";
    try {
      expect(
        rejectDisallowedHost(
          req("http://192.168.1.10:3100/api/health", { host: "192.168.1.10:3100" }),
        ),
      ).toBeNull();
      expect(
        rejectDisallowedHost(req("http://dev.local:3100/api/health", { host: "dev.local:3100" })),
      ).toBeNull();
      /* 名单外仍拒 */
      expect(
        rejectDisallowedHost(
          req("http://192.168.1.11:3100/api/health", { host: "192.168.1.11:3100" }),
        )?.status,
      ).toBe(403);
    } finally {
      if (previous === undefined) {
        delete process.env["COMFYAPP_ALLOWED_HOSTS"];
      } else {
        process.env["COMFYAPP_ALLOWED_HOSTS"] = previous;
      }
    }
  });
});

describe("rejectCrossOriginWrite（写端点同源闸）", () => {
  it("缺 Origin（本机工具 / curl）放行", () => {
    expect(
      rejectCrossOriginWrite(req("http://127.0.0.1:3100/api/materials", { host: LOOPBACK_HOST })),
    ).toBeNull();
  });

  it("本机界面同源 Origin 放行 —— 壳页面源 127.0.0.1，即便 request.url 的 host 被 Next 改写成 localhost", () => {
    expect(
      rejectCrossOriginWrite(
        req("http://localhost:3100/api/materials", {
          host: LOOPBACK_HOST,
          origin: "http://127.0.0.1:3100",
        }),
      ),
    ).toBeNull();
  });

  it("浏览器同源（页面源与 Host 一致）放行", () => {
    expect(
      rejectCrossOriginWrite(
        req("http://localhost:3100/api/materials", {
          host: "localhost:3100",
          origin: "http://localhost:3100",
        }),
      ),
    ).toBeNull();
  });

  it("启动页那一族 Origin（tauri 壳，分平台三种都在白名单）放行", () => {
    for (const origin of [
      "http://tauri.localhost",
      "https://tauri.localhost",
      "tauri://localhost",
    ]) {
      expect(
        rejectCrossOriginWrite(
          req("http://127.0.0.1:3100/api/materials", { host: LOOPBACK_HOST, origin }),
        ),
        origin,
      ).toBeNull();
    }
  });

  it("跨站 Origin → 403（响应不可读也要挡住写副作用）", () => {
    const res = rejectCrossOriginWrite(
      req("http://127.0.0.1:3100/api/materials", {
        host: LOOPBACK_HOST,
        origin: "https://evil.example",
      }),
    );
    expect(res?.status).toBe(403);
  });

  it("DNS 重绑定形状（Host 与 Origin 都是攻击者域名）→ 403，不再被判成同源", () => {
    const res = rejectCrossOriginWrite(
      req("http://127.0.0.1:3100/api/mcp", {
        host: "attacker.example:3100",
        origin: "http://attacker.example:3100",
      }),
    );
    expect(res?.status).toBe(403);
  });

  it("本机另一个端口的来源 → 403（同机异源同样能盲发写请求）", () => {
    const res = rejectCrossOriginWrite(
      req("http://127.0.0.1:3100/api/materials", {
        host: LOOPBACK_HOST,
        origin: "http://127.0.0.1:9999",
      }),
    );
    expect(res?.status).toBe(403);
  });

  it("非回环 Host 的写请求一律 403（哪怕 Host 在允许名单里）", () => {
    const previous = process.env["COMFYAPP_ALLOWED_HOSTS"];
    process.env["COMFYAPP_ALLOWED_HOSTS"] = "192.168.1.10";
    try {
      const res = rejectCrossOriginWrite(
        req("http://192.168.1.10:3100/api/materials", { host: "192.168.1.10:3100" }),
      );
      expect(res?.status).toBe(403);
    } finally {
      if (previous === undefined) {
        delete process.env["COMFYAPP_ALLOWED_HOSTS"];
      } else {
        process.env["COMFYAPP_ALLOWED_HOSTS"] = previous;
      }
    }
  });

  it("带查询串的 DELETE 同样按 Origin 判（简单请求不经 preflight）", () => {
    const res = rejectCrossOriginWrite(
      req("http://127.0.0.1:3100/api/materials?id=scope/folder/name", {
        host: LOOPBACK_HOST,
        origin: "https://evil.example",
      }),
    );
    expect(res?.status).toBe(403);
  });

  it('Origin 为字符串 "null"（沙箱 / file:// / 跨源重定向）拒绝：不是 JS null，不吃「缺 Origin 放行」那一档', () => {
    const res = rejectCrossOriginWrite(
      req("http://127.0.0.1:3100/api/materials", { host: LOOPBACK_HOST, origin: "null" }),
    );
    expect(res?.status).toBe(403);
  });

  it("缺 Host 时按 `request.url` 的端口对齐：同端口回环源放行，异端口仍拒", () => {
    expect(
      rejectCrossOriginWrite(
        req("http://127.0.0.1:3100/api/materials", { origin: "http://127.0.0.1:3100" }),
      ),
    ).toBeNull();
    const otherPort = rejectCrossOriginWrite(
      req("http://127.0.0.1:3100/api/materials", { origin: "http://127.0.0.1:9999" }),
    );
    expect(otherPort?.status).toBe(403);
  });
});
