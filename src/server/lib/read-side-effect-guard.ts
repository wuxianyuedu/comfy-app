import { NextResponse } from "next/server";

import { isLoopbackHost } from "~/lib/console/console-guard";
import { rejectOverRateLimit } from "~/server/lib/rest-rate-limit";
import { rejectCrossOriginWrite } from "~/server/lib/same-origin";

/**
 * 带重副作用的 `GET` 端点的两道闸：跨站 / 非回环 → 限流。
 *
 * ## 为什么写端点那两道闸不够
 *
 * `rejectUnguardedWrite` 的同源判据是「**带** `Origin` 才比」，而浏览器用
 * `<img src>`、导航链接、`fetch(url, { mode: "no-cors" })` 打的 `GET` 很可能
 * **不带 `Origin`**（图片与导航是 no-cors 形态）。于是「无 Origin = 本机工具」那一档
 * 被跨站页面白嫖 —— 这几个端点会拉起 Python 子进程扫 AST、扫全仓指纹、拿已存的
 * LLM API Key 对外发请求，代价与影响都不是「只读接口」该有的量级。
 *
 * 三道判据缺一不可（任一不过即 403，且发生在起任何子进程 / 发任何外联之前）：
 *
 *   ① `Origin` 在场时必须与 `Host` 同源（或启动页那一族）—— 直接复用写端点那份
 *      `rejectCrossOriginWrite`，判据只有一处实现；
 *   ② `Sec-Fetch-Site` 在场时只能是 `same-origin` / `none` —— 挡住「没有 Origin 的
 *      `<img>` / 导航」那一形（该头由浏览器写入，页面脚本改不了）；
 *   ③ 目标主机必须是回环 —— 挡住「能访问到端口的网络环境里直接并发压测」：
 *      这类请求可以完全不带 `Origin`，浏览器那层的判据管不到它们。
 *
 * ## 回环判据取 `Host`，缺头时回落到 `request.url` 的主机
 *
 * `Host` 是请求实际打到哪的事实（与 `same-origin.ts` 的 `ownOriginFromHost` 同一口径：
 * `request.url` 的 host 会被 Next 改写）。缺 `Host` 只出现在直连的合成请求（用例、
 * 老 HTTP/1.0 客户端）上，此时按 URL 的主机判 —— 给测试桩留一条与本机一致的活路，
 * 而不是把缺头一律判成 403；`Host` 本来就由客户端自述，伪造它换不到更高的权限
 * （本机单用户形态下鉴权不构成边界，这道闸防的是「跨站页面」与「同网段随手可达」）。
 *
 * ## 已知边界：`-H 0.0.0.0` 局域网联调下这几个重副作用 `GET` 不可用
 *
 * 这是刻意的取舍 —— 子进程 / 全仓扫描 / 带密钥外联不该因为一次临时联调就对同网段
 * 开放，而 `launch-and-build` 那条路径的告警本就写着「仅限可信网络联调」。
 *
 * @param request 当前请求
 * @param name 限流桶名（按端点命名，写进判据便于回读）
 * @param max 窗口内允许的次数（默认 20 / 10s；按端点代价逐处写死并注释理由）
 * @returns 放行返回 `null`；否则返回 403 / 429 响应
 */
export function rejectUnguardedSideEffectRead(
  request: Request,
  name: string,
  max = 20,
): Response | null {
  return rejectCrossSiteRead(request) ?? rejectOverRateLimit(request, name, max);
}

/**
 * 跨站 / 非回环那一半（排在限流之前：被挡下的请求不占端点桶）。
 *
 * @param request 当前请求
 * @returns 放行返回 `null`；否则返回可直接透传的 403 响应
 */
export function rejectCrossSiteRead(request: Pick<Request, "headers" | "url">): Response | null {
  const crossOrigin = rejectCrossOriginWrite(request);
  if (crossOrigin !== null) {
    return crossOrigin;
  }
  const site = request.headers.get("sec-fetch-site");
  if (site !== null && site !== "same-origin" && site !== "none") {
    return NextResponse.json({ error: "跨站请求已拒绝" }, { status: 403 });
  }
  if (!isLoopbackTarget(request)) {
    return NextResponse.json({ error: "该接口仅限本机访问" }, { status: 403 });
  }
  return null;
}

/** 目标主机是不是回环：`Host` 头优先，缺头时回落 `request.url` 的主机（见文件头）。 */
function isLoopbackTarget(request: Pick<Request, "headers" | "url">): boolean {
  const host = request.headers.get("host");
  if (host !== null) {
    return isLoopbackHost(host);
  }
  try {
    return isLoopbackHost(new URL(request.url).host);
  } catch {
    /* catch-ignore: URL 形状异常 ⇒ 无从判回环，按拒绝处置（fail-closed） */
    return false;
  }
}
