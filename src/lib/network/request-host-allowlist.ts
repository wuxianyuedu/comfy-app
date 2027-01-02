// ── 本地服务入口的 `Host` 白名单（唯一出处：纯判据，无 Node 内建、无 server-only）────
//
// ## 为什么要有这一份
//
// 本机单用户模式没有登录墙（无会话一律回落演示用户），所以「谁能连上这个端口」就是
// 全部边界。绑回环只挡住**网络直连**，挡不住浏览器发起的 **DNS 重绑定**：攻击页面用
// `http://attacker.example:<port>` 打开、域名解析到 `127.0.0.1`，此时页面源与请求的
// `Host` 都是 `attacker.example:<port>` —— 任何「拿请求 Host 当自己」的判据（同源闸）
// 都会判成同源，于是写端点、`/api/mcp`、tRPC 查询全被放行。
//
// 唯一的入口边界因此是**不采信请求自带的 Host**：只认回环（`127.0.0.0/8` / `localhost`
// / `::1`）与**显式配置**的监听 host（`COMFYAPP_ALLOWED_HOSTS`，逗号分隔）。不在名单
// 里的 `Host` 一律 403，路由处理器不执行。
//
// ## 谁在读
//
//   · 入口闸：`src/proxy.ts`（每个请求的第一道，`Host` 不在名单即 403）；
//   · 同源闸：`src/server/lib/same-origin.ts`（`Origin` 的 host 过同一张名单，不再用
//     请求 Host 推导「自己的源」）；
//   · 启动链：`scripts/launcher-core/next-listen-host.mjs` 在显式非回环监听时把该
//     host 写进 `COMFYAPP_ALLOWED_HOSTS`（通配 `0.0.0.0` / `::` 不写 —— 它不是一个
//     可判等的 Host 名，那种形态必须由人自己列出允许的 Host）。
//
// ## 回环判据不在这里重写
//
// 「哪些形态算回环」的唯一出处是 `~/lib/console/console-guard` 的 `isLoopbackHost`
// （`::ffff:127.0.0.1`、`127.0.0.0/8`、带端口与方括号写法都在那一处列全）。本模块只
// 补两件它不管的事：从 Host/Origin 里取主机名与端口、比对配置的允许名单。

import { isLoopbackHost } from "~/lib/console/console-guard";

/** 允许名单的环境变量名（启动链与入口判据两侧共用的字面量，由用例对账）。 */
export const ALLOWED_HOSTS_ENV = "COMFYAPP_ALLOWED_HOSTS";

/**
 * 解析配置的允许 Host 列表：逗号分隔，逐项 trim + 小写；空项丢掉。
 *
 * @param raw 环境变量原值（未设置传 `undefined`）
 * @returns 主机名列表（仍可能带端口，比对时统一剥掉）
 */
export function parseAllowedHostList(raw: string | undefined): ReadonlyArray<string> {
  if (raw === undefined) {
    return [];
  }
  return raw
    .split(",")
    .map((item) => item.trim().toLowerCase())
    .filter((item) => item !== "");
}

/**
 * 从 `Host` / `Origin` 的 host 段取主机名（小写、带方括号的 IPv6 保留方括号，端口剥掉）。
 *
 * @param hostHeader 形如 `127.0.0.1:3100` / `[::1]:3100` / `localhost`
 * @returns 主机名；空串或 `null` 一律 `null`（拿不到判据时判否，不判放行）
 */
export function hostnameFromHostHeader(hostHeader: string | null | undefined): string | null {
  if (hostHeader === null || hostHeader === undefined) {
    return null;
  }
  const raw = hostHeader.trim().toLowerCase();
  if (raw === "") {
    return null;
  }
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    return end > 0 ? raw.slice(0, end + 1) : raw;
  }
  const colon = raw.lastIndexOf(":");
  /* 只有一个冒号才按「主机:端口」切；多于一个是不带方括号的 IPv6 字面量（`::1`），不能切。 */
  if (colon > 0 && raw.indexOf(":") === colon) {
    return raw.slice(0, colon);
  }
  return raw;
}

/**
 * 取 `Host` 头里的端口段（无端口 / 解析不出回空串）。
 *
 * @param hostHeader 形如 `127.0.0.1:3100`
 * @returns 端口文本；没有端口回 `""`（同源闸拿它与 `Origin` 的端口比对）
 */
export function portFromHostHeader(hostHeader: string | null | undefined): string {
  if (hostHeader === null || hostHeader === undefined) {
    return "";
  }
  const raw = hostHeader.trim();
  if (raw.startsWith("[")) {
    const end = raw.indexOf("]");
    if (end === -1) {
      return "";
    }
    const rest = raw.slice(end + 1);
    return rest.startsWith(":") ? rest.slice(1) : "";
  }
  const colon = raw.lastIndexOf(":");
  if (colon > 0 && raw.indexOf(":") === colon) {
    return raw.slice(colon + 1);
  }
  return "";
}

/** 主机名归一：去空白、小写、去 IPv6 方括号（配置项与请求侧用同一把尺比对）。 */
function normalizeHostname(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^\[(?<inner>.+)\]$/u, "$inner");
}

/**
 * 这个 `Host` 头是否在允许名单内（回环一族，或配置里显式列出的 host）。
 *
 * 端口不参与判定：端口由启动链按检出路径动态推导（见 `scripts/app-port.mjs`），白名单
 * 收的是「主机名能不能是这个」这件事实 —— 攻击面在域名，不在端口。
 *
 * @param hostHeader 请求的 `Host` 头（可带端口）
 * @param allowedHosts 配置的允许 Host 列表（缺省读 `COMFYAPP_ALLOWED_HOSTS`）
 * @returns 合法 return true；缺头、空串、非回环未配置一律 false（fail-closed）
 */
export function isAllowedHostHeader(
  hostHeader: string | null | undefined,
  allowedHosts: ReadonlyArray<string> = parseAllowedHostList(process.env[ALLOWED_HOSTS_ENV]),
): boolean {
  const hostname = hostnameFromHostHeader(hostHeader);
  if (hostname === null) {
    return false;
  }
  if (isLoopbackHost(hostname)) {
    return true;
  }
  const target = normalizeHostname(hostname);
  return allowedHosts.some((entry) => {
    const configured = hostnameFromHostHeader(entry);
    return configured !== null && normalizeHostname(configured) === target;
  });
}
