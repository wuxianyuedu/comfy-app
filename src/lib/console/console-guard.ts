// ── 应用内控制台的**准入判据**（纯函数：只看配置与请求头，不看框架、不碰 IO）───
//
// 控制台能执行任意本机命令，所以第一道闸是「这个服务有没有暴露给别的机器」。
// 判据本身很小，但**它必须只有一处实现**：判反方向（把 `::ffff:127.0.0.1`
// 判成非回环）的后果是「本机用不了」，而判宽的后果是「局域网能执行任意命令」
// ——两个方向都不可接受，所以列的形态要在同一处一次列全。
//
// ## 真正的边界是**监听地址**，不是请求头
//
// `Host` 与 `Origin` 是客户端自报的：浏览器跨站场景改不了它（那是第二层，见下），
// 但任何**非浏览器客户端**（curl、脚本、同网段的另一台机器）都能随手写成
// `Host: 127.0.0.1:<port>` 且不带 `Origin`。所以它们**不是**「对端是不是本机」的
// 证明，只能拿来挡「浏览器里的跨站 / DNS rebinding 那一族」。
//
// 「这台 server 有没有可能被别的机器连到」由**启动链路的监听配置**回答：
// 监听地址由 `scripts/launcher-core/next-listen-host.mjs` 解析并显式传 `-H`
// 给 Next，同时经环境变量 `COMFYAPP_LISTEN_HOST` 注入本进程（不落盘、不写日志）。
// 只有它是回环才放行控制台；非回环监听（`-H 0.0.0.0`、端口转发、反代）**整条
// 控制台路由直接 403** —— 那时没有任何请求头判据能替代网络层的证明，宁可不给用。
// 拿不到这个变量（裸 `next dev`、配置缺失、脏值）同样判否：判否的代价是控制台
// 403 并说清怎么恢复，判宽的代价是在局域网上开放任意命令执行。
//
// ## 第二层：请求头（只挡浏览器那一族）
//
//   · `Origin` 存在时它必须是回环：跨源脚本从别的站点打本机；
//   · `Host` 必须是回环：DNS rebinding 把外域解析到 127.0.0.1 时 Host 仍是外域。
//
// 第三道闸（会话）与第四道（入参形态）在路由里。

/** 判定一个 host 串（可能带端口）是不是回环地址。 */
export function isLoopbackHost(value: string | null | undefined): boolean {
  /* 空 host 同样不是回环地址，空串与缺省同判 false */
  if (value === undefined || value === null || value === "") {
    return false;
  }
  const raw = value.trim().toLowerCase();
  if (!raw) {
    return false;
  }
  /* 逐条列全，不用「包含 127.」这种近似 —— `127.evil.com` 也会命中。 */
  const host = stripPort(raw);
  if (host === "localhost" || host === "127.0.0.1" || host === "::1") {
    return true;
  }
  if (host === "[::1]") {
    return true;
  }
  /* IPv6 映射的 IPv4 回环：`::ffff:127.0.0.1`（Node 在双栈监听下常见的形态）。 */
  if (host.startsWith("::ffff:") && host.slice("::ffff:".length) === "127.0.0.1") {
    return true;
  }
  /* 整个 127.0.0.0/8 都是回环（不是只有 .0.1）。 */
  const v4 =
    /^(?<octet1>\d{1,3})\.(?<octet2>\d{1,3})\.(?<octet3>\d{1,3})\.(?<octet4>\d{1,3})$/.exec(host);
  if (v4?.groups?.["octet1"] === "127") {
    return true;
  }
  return false;
}

/** 剥掉 host 串的端口部分（IPv6 的 `[::1]:3100` 与 IPv4 的 `127.0.0.1:3100` 两种形态）。 */
function stripPort(host: string): string {
  if (host.startsWith("[")) {
    const end = host.indexOf("]");
    return end > 0 ? host.slice(0, end + 1) : host;
  }
  const colon = host.lastIndexOf(":");
  /* 多于一个冒号且不以 `[` 开头 —— 是未括起来的 IPv6 字面量，不能按端口切
   * （`::1` 会被切成 `:`，于是本机请求被判成非回环）。 */
  if (colon > 0 && host.indexOf(":") === colon) {
    return host.slice(0, colon);
  }
  return host;
}

/** 该请求是否来自本机（`Host` 与 `Origin` 两侧都必须是回环）。 */
export type LoopbackHeadersLike = {
  get(name: string): string | null;
};

/**
 * 判一条请求的**请求头**像不像本机发起（只挡浏览器那一族，不是对端证明）。
 *
 * 准入的第一位是 {@link consoleListenGate}（监听地址），本函数是它之后的第二层。
 *
 * 两条**都**要满足，缺一判否：
 *   · `Origin` 存在（浏览器发起的跨源/同源 fetch 都会带）时它必须是回环；
 *     `Origin` 不存在（curl、同源导航、服务端调用）时略过这一条 —— 因为
 *     非浏览器客户端本来就不会带它，拿「缺 Origin」当拒绝理由会把 curl 与
 *     `fetch` 之外的正当调用一起挡掉，而它们带着合法会话（第二道闸）。
 *   · `Host` 必须是回环：DNS rebinding 那一族（外域解析到 127.0.0.1）拿它挡。
 */
export function isLoopbackRequest(headers: LoopbackHeadersLike): boolean {
  if (!isLoopbackHost(headers.get("host"))) {
    return false;
  }
  const origin = headers.get("origin");
  if (origin === null || origin.trim() === "") {
    return true;
  }
  return isLoopbackOrigin(origin);
}

/** `Origin` 串（`http://127.0.0.1:3100`）的 host 部分是不是回环。 */
export function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).host);
  } catch {
    /* 解析不了就不是一个合法来源 —— 判否（而不是「当作未知放行」）。 */
    return false;
  }
}

/** 本进程实际监听地址的环境变量名（启动链路注入；读不到即判否）。
 *
 * 与 `scripts/launcher-core/next-listen-host.mjs` 的 `LISTEN_HOST_ENV_KEY` 同形，
 * 两侧由用例对账（`src/lib/console/console-guard.test.ts`）。
 */
export const LISTEN_HOST_ENV_KEY = "COMFYAPP_LISTEN_HOST";

/** 控制台准入第一位的判决（`ok: false` 时带上给用户看的可读原因）。 */
export type ConsoleListenGate = { ok: true } | { ok: false; reason: string };

/**
 * 控制台准入的第一道、也是唯一可靠的那道：**本服务是不是只绑在回环上**。
 *
 * 只看启动链路注入的监听地址（`COMFYAPP_LISTEN_HOST`），不看任何请求头 ——
 * `Host` / `Origin` 是客户端自报的，非浏览器客户端随手就能伪造成回环；「这台
 * server 有没有可能被别的机器连到」只有监听配置答得出来。
 *
 * 缺失 / 空 / 非回环一律判否（fail-closed）：判否的代价是控制台 403 并说明怎么
 * 恢复（去掉 `-H/--hostname` 重启），判宽的代价是在局域网上开放任意命令执行。
 */
export function consoleListenGate(listenHost: string | null | undefined): ConsoleListenGate {
  const raw = (listenHost ?? "").trim();
  if (raw === "") {
    return {
      ok: false,
      reason:
        `控制台只在回环监听下可用，但本进程读不到监听地址（${LISTEN_HOST_ENV_KEY}）。` +
        "请经 `pnpm dev` / `pnpm start` 启动应用（启动链路会注入它），然后重试。",
    };
  }
  if (!isLoopbackHost(raw)) {
    return {
      ok: false,
      reason:
        `控制台只在回环监听下可用（当前监听地址 ${raw}）。` +
        "去掉 `-H/--hostname` 重启应用、恢复默认 127.0.0.1 后再用；" +
        "非回环监听下任何请求头判据都挡不住别的机器伪造回环地址。",
    };
  }
  return { ok: true };
}
