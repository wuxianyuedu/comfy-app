import { NextResponse, type NextRequest } from "next/server";

import { buildContentSecurityPolicy, cspNonceEnabled, createCspNonce } from "~/lib/csp";
import { rejectDisallowedHost } from "~/server/lib/same-origin";

/**
 * Proxy（Next 16 的 `middleware` 新名字）：本机单用户桌面应用，不做登录墙。
 *
 * 三条职责（同一入口，别再拆第二个文件）：
 * 1. **入口 Host 闸**：`Host` 不在允许名单（回环一族或 `COMFYAPP_ALLOWED_HOSTS`）即 403，
 *    处理器不执行。本机单用户模式没有鉴权，这是唯一可依赖的入口边界 —— 回环绑定防的是
 *    网络直连，防不住浏览器发起的 DNS 重绑定（攻击页面的源与 `Host` 都是攻击者域名，
 *    拿请求 Host 推导"自己的源"的同源闸会把它们判成同源）。判据在
 *    `~/server/lib/same-origin` 的 `rejectDisallowedHost`，这里只做接线。
 * 2. 把历史产物 URL `/generated/**` 折进 `/api/generated/**`（走同一道闸）。
 * 3. 给页面/路由响应注入逐请求 CSP nonce（`script-src` 的 `'unsafe-inline'` 替换方案）。
 *
 * 为什么 CSP 在这里而不在 next.config.js：nonce 必须每次请求不同，静态头做不到。
 * Next 会从请求/响应头里的 CSP 读取 nonce，并自动给框架注入的内联脚本打上它。
 *
 * 文件位置：必须在 `src/` 下与 `app/` 同级。放到 `app/` 里 Next 不会当成 proxy
 * 加载，只会静默失效。两个约定文件（proxy/middleware）不能同时存在。
 */

/** 历史产物前缀：旧数据里那种「不带 `api/` 的产物 URL」的形状。 */
const ARTIFACT_STATIC_PREFIX = "/generated";

function applyCsp(req: NextRequest, init?: { rewriteTo?: URL }): NextResponse {
  const isDev = process.env.NODE_ENV !== "production";
  const nonce = cspNonceEnabled() ? createCspNonce() : undefined;
  const csp = buildContentSecurityPolicy({ isDev, nonce });

  // Next 从请求头里的 CSP 读取 nonce，并自动给框架注入的内联脚本打上它；
  // x-nonce 供服务端组件/布局按需读取。两边（请求/响应）都要带同一条 CSP。
  const requestHeaders = new Headers(req.headers);
  if (nonce) {
    requestHeaders.set("x-nonce", nonce);
  }
  requestHeaders.set("Content-Security-Policy", csp);

  const response = init?.rewriteTo
    ? NextResponse.rewrite(init.rewriteTo, { request: { headers: requestHeaders } })
    : NextResponse.next({ request: { headers: requestHeaders } });

  if (nonce) {
    response.headers.set("x-nonce", nonce);
  }
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export function proxy(req: NextRequest) {
  /* 入口闸排在最前面：Host 不合法的请求连 rewrite / CSP 都不必算。 */
  const hostGate = rejectDisallowedHost(req);
  if (hostGate !== null) {
    return hostGate;
  }

  /* 产物根以前在 `public/generated/`，而 `public/**` 由 Next 按静态文件直接发出、
   * 不经过任何 route handler。根搬到 `generated/` 后静态通道不存在了，这条 rewrite
   * 降级成兼容：库里老行存的 `/generated/**` 形状折进 `/api/generated/**` 后仍可读，
   * 且与别的形状过同一道闸。 */
  if (
    req.nextUrl.pathname === ARTIFACT_STATIC_PREFIX ||
    req.nextUrl.pathname.startsWith(`${ARTIFACT_STATIC_PREFIX}/`)
  ) {
    const url = req.nextUrl.clone();
    url.pathname = `/api${req.nextUrl.pathname}`;
    return applyCsp(req, { rewriteTo: url });
  }

  return applyCsp(req);
}

export const config = {
  /* 第一条是原来的「除内部资源与带点路径」声明，保留 = 保留「哪些路径走代理」的落点。
   *
   * 后面几条是**带点路径**的显式条目：第一条把带 `.` 的路径整个排除（不动静态资源），
   * 而入口 Host 闸就在 `proxy()` 里 —— 被排除的路径一次都不会执行那道闸，等于「判据写着
   * 但从不跑」（与产物前缀漏条目是同一形态）。带点且必须过闸的有三族：
   *   · 产物前缀 `/generated/**`（老形状的 URL 带扩展名）；
   *   · `/api/**`（tRPC 的过程名 `<ns>.<proc>` 带点、`/api/generated/x.png` 带扩展名、
   *     分享预览 `…/preview` 也在这一族下带 token 的点）；
   *   · `/share/<token>`（令牌是 `<payload>.<sig>` 两段，必带点）。 */
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|monitoring|.*[.].*).*)",
    "/generated",
    "/generated/:path*",
    "/api/:path*",
    "/share/:path*",
  ],
};
