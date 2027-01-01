import { NextResponse } from "next/server";

import { isLoopbackHost } from "~/lib/console/console-guard";
import {
  hostnameFromHostHeader,
  isAllowedHostHeader,
  portFromHostHeader,
} from "~/lib/network/request-host-allowlist";
import { isSplashOrigin } from "~/lib/shell/splash-origin";

/**
 * 本地服务入口的两道边界（同一份判据，"自己是谁"不由请求头自证）：
 *
 * 1. `rejectDisallowedHost` —— **入口闸**：`Host` 必须在允许名单里（回环一族，或
 *    `COMFYAPP_ALLOWED_HOSTS` 显式列出的 host），否则 403，路由处理器不执行。
 *    每个请求都过（含 GET/HEAD）—— `src/proxy.ts` 与 tRPC 路由都调它。
 * 2. `rejectCrossOriginWrite` —— **写端点的同源闸**（全部 POST/PUT/DELETE/PATCH
 *    路由统一走这一份，`scripts/gates/check-write-origin-gate.cjs` 强制覆盖）：
 *    除入口闸那两条之外，还要求写请求的 `Host` 必是回环（非回环监听的写端点与 MCP
 *    一律阻断），`Origin` 必须是启动页那一族或与 `Host` 同端口（同源）。
 *
 * ## 为什么 Host 是唯一入口边界
 *
 * 本机单用户模式没有登录墙（无会话一律回落演示用户），所以"谁能连上这个端口"就是全部
 * 边界。绑回环只挡住网络直连，挡不住浏览器发起的 **DNS 重绑定**：攻击页面用
 * `http://attacker.example:<port>` 打开、域名解析到 `127.0.0.1`，此时页面源与请求的
 * `Host` 都是 `attacker.example:<port>` —— 拿请求 Host 推导"自己的源"的同源闸会判成
 * 同源，写端点、`/api/mcp`、tRPC 查询一并放行。所以 Host 只认名单，不采信请求自证。
 *
 * `next.config.js` 的 `allowedDevOrigins` 是开发期资源告警面，**不是**路由处理层的安全
 * 判据（它拦不到 route handler，也不参与本文任何一条判决）。
 *
 * ## 写请求为什么还看 Origin
 *
 * `multipart/form-data` POST 与带查询串的 DELETE 属于 CORS「简单请求」，不经 preflight，
 * 恶意网页可以对本地服务**盲发**写请求——响应虽不可读，写副作用真实发生。Origin 必须
 * 是启动页那一族（白名单唯一事实源 `~/lib/shell/splash-origin`）或与本服务同端口；
 * 缺 Origin（本机工具 / curl）放行——桌面应用的合法调用方是本机界面与本机工具，而跨站
 * 攻击的浏览器 fetch 必带 Origin。
 *
 * ## 为什么同源判据不看 `request.url`（历史读数的教训，别改回去）
 *
 * Next 会把 route handler 里 `request.url` 的 host 改写成与请求无关的内部值（实测 dev 下
 * `127.0.0.1:<port>` 的请求，`request.url` 的 origin 是 `localhost:<port>`）——判据挂在它
 * 上面，壳页面（源恒为 `http://127.0.0.1:<port>`）的同源写请求就被自家闸 403。本请求实际
 * 打到哪，`Host` 头是唯一事实；`request.url` 只用来取协议段（本服务只有 http 一族）。
 *
 * @returns 放行返回 `null`；拒绝返回可直接透传的 403 响应。
 */

/** 统一的 403 形状（三条判据同一份，便于调用方与用例对账）。 */
function denied(error: string): Response {
  return NextResponse.json({ ok: false, error }, { status: 403 });
}

/**
 * 入口闸：`Host` 必须是回环或配置里显式允许的 host，否则 403。
 *
 * 每个请求都过（含 GET/HEAD）—— tRPC 查询与产物读取同样不该被重绑定页面读到。
 *
 * ## 缺 `Host` 时回落到 `request.url` 的主机（与 `read-side-effect-guard` 同一口径）
 *
 * 真实的 HTTP/1.1 请求必带 `Host`，缺头只出现在合成请求（用例、老 HTTP/1.0 客户端）。
 * 这里按 URL 的主机判，而不是把缺头一律判成 403：`Host` 本来就由客户端自述，能伪造它
 * 的客户端同样能伪造 `Origin` —— 换不到更高的权限；而重绑定页面的 `Host` 与 `Origin`
 * 恒为攻击者域名，正是本闸要挡的那一格（浏览器写不了 `Host`）。
 */
export function rejectDisallowedHost(request: Pick<Request, "headers" | "url">): Response | null {
  const headerHost = request.headers.get("host");
  const host =
    headerHost === null || headerHost.trim() === "" ? hostnameFromUrl(request.url) : headerHost;
  if (!isAllowedHostHeader(host)) {
    return denied("Host 不在允许名单（只收回环与显式配置的监听地址）");
  }
  return null;
}

/** `request.url` 的 host 段（拿不到 / 解析不了回 `null` ⇒ 判否）。 */
function hostnameFromUrl(url: string): string | null {
  try {
    return new URL(url).host;
  } catch {
    /* catch-ignore: URL 形状异常 ⇒ 无从判 Host，按拒绝处置（fail-closed） */
    return null;
  }
}

/**
 * 写端点同源闸（见文件头）。
 *
 * @returns 放行返回 `null`；跨站 / 非回环写 / 非法 Host 返回可直接透传的 403 响应。
 */
export function rejectCrossOriginWrite(request: Pick<Request, "headers" | "url">): Response | null {
  /* 判据取 `Host` 头，缺头 / 空头回落 `request.url` 的 host（与 `rejectDisallowedHost` 同一口径）。 */
  const headerHost = request.headers.get("host");
  const host =
    headerHost === null || headerHost.trim() === "" ? hostnameFromUrl(request.url) : headerHost;
  const hostGate = rejectDisallowedHost(request);
  if (hostGate !== null) {
    return hostGate;
  }
  /* 非回环监听的写端点与 MCP 一律阻断：那台机器上没有任何鉴权，允许局域网写等于把
   * 删项目、花额度、跑本机命令这些动作交给网内任何人。联调需要的读面照常（Host 在名单
   * 内即放行）。 */
  if (!isLoopbackHost(hostnameFromHostHeader(host))) {
    return denied("非回环 Host 已阻断写端点");
  }
  const origin = request.headers.get("origin");
  if (origin === null) {
    return null;
  }
  if (isSplashOrigin(origin)) {
    return null;
  }
  if (isSamePortLoopbackOrigin(origin, host)) {
    return null;
  }
  return denied("跨站请求已拒绝");
}

/**
 * `Origin` 是不是「本服务同端口的回环源」：host 回环 + 端口与 `Host` 头一致。
 *
 * 端口比对必须做（否则 `127.0.0.1:9999` 上另一个本机应用可以跨源写本服务）；
 * 缺端口按协议默认端口补齐（本服务只跑 http，`Host` 无端口即 80）。
 * 主机名不比字面量：`127.0.0.1` 与 `localhost` 都是本机同一服务（壳页面源恒为
 * `127.0.0.1`，而 Next 会把 `request.url` 的 host 改写成 `localhost` —— 见文件头那条读数）。
 */
function isSamePortLoopbackOrigin(origin: string, hostHeader: string | null): boolean {
  let parsed: URL;
  try {
    parsed = new URL(origin);
  } catch {
    /* 解析不了就不是一个合法来源 —— 判否，不当作未知放行。 */
    return false;
  }
  /* 本服务只跑 http（`next dev/start` 没有 TLS 配置）：https 的源不是本服务发出的。 */
  if (parsed.protocol !== "http:") {
    return false;
  }
  if (!isLoopbackHost(parsed.hostname)) {
    return false;
  }
  const originPort = parsed.port === "" ? "80" : parsed.port;
  const hostPort = portFromHostHeader(hostHeader);
  return originPort === (hostPort === "" ? "80" : hostPort);
}
