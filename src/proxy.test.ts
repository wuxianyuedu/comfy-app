/**
 * `src/proxy.ts` —— 产物读取「只有一个入口」这条约束的判据（台账 A13）。
 *
 * 这一层的**职责已经变了**，说清以免后来人按旧理由理解它：
 * 产物根以前在 `public/generated/`，而 `public/**` 由 Next 按静态文件直接发出、
 * 不经过任何 route handler —— 把 URL 里的 `api/` 去掉就整条绕过，实测过：
 * `loginRequired` 开着、无会话时同一份图 `/generated/<tid>/img_0.png` → **200**，
 * 而 `/api/generated/…` → 401。那时这条 rewrite 是安全上的必须。
 *
 * 现在根搬到了 `generated/`（`generatedRoot()`），静态通道不存在 ⇒
 * 这一层降级成**兼容层**：库里老行存的正是那种不带 `api/` 的形状，折进
 * `/api/generated/**` 之后它们仍然答得出，且与别的形状过同一道闸。
 * 漏掉 `matcher` 条目时的表现也随之从「绕过闸门拿到原图」变成「这条路 404」——
 * fail 的方向从泄漏变成读不到，这正是「先结构性关掉旁路、才允许这层只做兼容」的意思。
 *
 * ⚠️ 本层不做鉴权，也不该做：这里只把路径折进 `/api/generated/**`，判决全在
 * `route.ts` 那一处。用例因此只断言「折到哪」，不去断言「谁能读」。
 */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";

import { config, proxy } from "./proxy";

/** Next 传进来的 `nextUrl` 是 `NextURL`（比标准 `URL` 多一个 `clone()`）；
 *  直接构造真的 `NextRequest` 即可，被测代码只用到 `pathname` 与 `clone()`。
 *  `NextURL` 会把回环地址 127.0.0.1 归一成 localhost，故落点期望值同此。
 *
 *  `Host` 头必须显式给：`new NextRequest(url)` 在 Node 里不带 `Host`（那是连接层算的），
 *  而代理层第一道就是入口 Host 闸 —— 夹具按真实请求的形状补上，第二个参数是「要判的那一格」。 */
function reqFor(pathnameWithQuery: string, host = "127.0.0.1:3996"): NextRequest {
  return new NextRequest(new URL(`http://127.0.0.1:3996${pathnameWithQuery}`), {
    headers: { host },
  });
}

/** rewrite 的落点（Next 把它写在 `x-middleware-rewrite` 上）；`next()` 时为空。 */
function rewrittenTo(res: Response): string | null {
  return res.headers.get("x-middleware-rewrite");
}

describe("产物前缀折进带闸门的读取口", () => {
  it("/generated/<taskId>/<file> → 改写到 /api/generated/ 同一位置", () => {
    const res = proxy(reqFor("/generated/t1/img_0.png"));
    expect(rewrittenTo(res)).toBe("http://localhost:3996/api/generated/t1/img_0.png");
  });

  it("多层产物路径原样折过去（素材格与项目格都比任务格深）", () => {
    const res = proxy(reqFor("/generated/materials/proj-a/ref/secret.png"));
    expect(rewrittenTo(res)).toBe(
      "http://localhost:3996/api/generated/materials/proj-a/ref/secret.png",
    );
  });

  it("查询串保留（改写只动 pathname，不该把 ?v= 丢掉）", () => {
    const res = proxy(reqFor("/generated/t1/a.png?v=2"));
    expect(rewrittenTo(res)).toBe("http://localhost:3996/api/generated/t1/a.png?v=2");
  });

  it("/generated 这一段本身也折过去（它会解析成产物根，交给 route 判 404）", () => {
    const res = proxy(reqFor("/generated"));
    expect(rewrittenTo(res)).toBe("http://localhost:3996/api/generated");
  });
});

describe("不该被折的都不能折", () => {
  it("已经带闸门的那个口不二次改写（否则会变成 /api/api/generated）", () => {
    const res = proxy(reqFor("/api/generated/t1/img_0.png"));
    expect(rewrittenTo(res)).toBeNull();
  });

  it("界面路径与其它 API 原样放行", () => {
    for (const p of ["/settings", "/workshop", "/api/health", "/login"]) {
      expect(rewrittenTo(proxy(reqFor(p)))).toBeNull();
    }
  });

  it("Next 内部资源不碰", () => {
    expect(rewrittenTo(proxy(reqFor("/_next/static/chunks/app.js")))).toBeNull();
  });
});

/**
 * `matcher` 不能再用「带点路径一刀切排除」：产物 URL（含 `/api/generated/**`
 * 与历史 `/generated/**`）本来就带扩展名，那样会让 SVG/HTML 等主动内容绕开逐请求
 * CSP。matcher 仍要排除 Next 内部静态资源/监控，但不能把带扩展名的产物路径排掉。
 */
describe("matcher 覆盖带扩展名的产物路径（CSP 不得被绕开）", () => {
  it("不再用带点路径排除（否则 /api/generated/*.svg 会失去 CSP）", () => {
    expect(config.matcher.some((p) => p.includes(".*[.].*"))).toBe(false);
  });

  it("通配规则仍排除 Next 内部静态资源/监控", () => {
    const pattern = config.matcher.find((p) => p.startsWith("/((?!_next")) ?? "";
    expect(pattern).toContain("_next/static");
    expect(pattern).toContain("_next/image");
    expect(pattern).toContain("favicon.ico");
    expect(pattern).toContain("monitoring");
  });
});

/**
 * 入口 Host 闸：DNS 重绑定页面（`Host` 是攻击者域名）必须被拒，路由处理器不执行。
 * 这一层是「无鉴权的本机服务」唯一可依赖的入口边界 —— 拿请求 Host 推导「自己的源」的
 * 旧判据会把它判成同源（攻击页面的源与 Host 一致），于是写端点、MCP、tRPC 全放行。
 */
describe("入口 Host 闸（DNS 重绑定）", () => {
  it("Host 是攻击者域名 → 403，且不产生 rewrite", () => {
    const res = proxy(reqFor("/generated/t1/img_0.png", "attacker.example:3996"));
    expect(res.status).toBe(403);
    expect(rewrittenTo(res)).toBeNull();
  });

  it("攻击者域名的页面路径同样 403（页面/接口同一道门）", () => {
    expect(proxy(reqFor("/settings", "attacker.example:3996")).status).toBe(403);
    expect(proxy(reqFor("/api/health", "attacker.example:3996")).status).toBe(403);
  });

  it("局域网 IP 的 Host（不在允许名单）→ 403", () => {
    expect(proxy(reqFor("/api/health", "192.168.1.10:3996")).status).toBe(403);
  });

  it("回环 Host 照常放行（127.0.0.1 / localhost / [::1]）", () => {
    for (const host of ["127.0.0.1:3996", "localhost:3996", "[::1]:3996"]) {
      expect(proxy(reqFor("/api/health", host)).status, host).not.toBe(403);
    }
  });

  it("配置了 COMFYAPP_ALLOWED_HOSTS 的监听地址放行（非回环联调）", () => {
    const previous = process.env["COMFYAPP_ALLOWED_HOSTS"];
    process.env["COMFYAPP_ALLOWED_HOSTS"] = "dev.local";
    try {
      expect(proxy(reqFor("/api/health", "dev.local:3996")).status).not.toBe(403);
      expect(proxy(reqFor("/api/health", "other.local:3996")).status).toBe(403);
    } finally {
      if (previous === undefined) {
        delete process.env["COMFYAPP_ALLOWED_HOSTS"];
      } else {
        process.env["COMFYAPP_ALLOWED_HOSTS"] = previous;
      }
    }
  });
});
