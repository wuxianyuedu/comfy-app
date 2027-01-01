/**
 * `pnpm dev` / `pnpm start` 启动 Next 时的监听地址解析与告警（单一出处）。
 *
 * 默认必须显式绑回环：应用内 `/api/mcp` 等写端点没有鉴权，省略 `-H` 时 Next 会监听所有网卡，
 * 同网段设备可直达。需要局域网联调时必须显式传 `-H/--hostname`，并对非回环地址打印风险提示。
 *
 * ## 显式非回环监听会把该 host 交给入口闸的允许名单
 *
 * 应用服务有入口 Host 白名单（`src/lib/network/request-host-allowlist.ts`）：只收回环与
 * `COMFYAPP_ALLOWED_HOSTS` 里显式列出的 host，其余 403。所以显式 `-H <主机名或 IP>` 时
 * 这里把它写进那枚环境变量交给 Next 子进程 —— 否则「我自己指定的监听地址」会被自家闸挡住。
 * 通配监听地址（`0.0.0.0` / `::`）不是一个可判等的 Host 名，**不写**进名单：那种形态必须由
 * 使用者在 `.env` 里列出真正会出现在 `Host` 里的地址。写端点与 MCP 无论名单如何，在非回环
 * `Host` 下一律 403（那边没有鉴权）。
 */

/**
 * 本机回环地址。值与 `src/lib/endpoints.ts` 的 `LOOPBACK_HOST` 同形——写
 * `127.0.0.1` 不写 `localhost`（硬规则 20：Node 的 fetch 会把 `localhost` 先解析成
 * IPv6 `::1`，而 ComfyUI / Ollama 只监听 IPv4）。纯 Node 宿主加载不到 TS 模块，
 * 所以 Node 侧统一从本文件读取。
 */
export const LOOPBACK_HOST = "127.0.0.1";

/**
 * 把实际监听地址注入 Next 进程的环境变量名（**单一出处**）。
 *
 * 应用内控制台（`/api/console/run` 能执行任意本机命令）的准入判据是「本服务是不是
 * 只绑在回环上」—— 这个事实只有启动链路知道（`Host` / `Origin` 是客户端自报的，
 * 非浏览器客户端随手就能伪造成回环）。所以监听地址由 `dev.mjs` / `start.mjs` /
 * standalone 运行期装配随进程环境交给 Next，读侧见
 * `src/lib/console/console-guard.ts` 的 `LISTEN_HOST_ENV_KEY`（两侧由用例对账）。
 * 不落盘、不进日志：它只在一个进程的内存里活着。
 */
export const LISTEN_HOST_ENV_KEY = "COMFYAPP_LISTEN_HOST";

/**
 * 从命令行参数解析 `-H/--hostname`（含 `--hostname=...`）；未显式给出时返回 null。
 * 只认带值的形态：`-H` 后紧跟另一个旗标或缺值时视作未提供，回落到默认回环。
 *
 * @param {readonly string[]} argv
 * @returns {string | null}
 */
export function parseListenHostArg(argv) {
  let hostname = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "-H" || arg === "--hostname") {
      const value = argv.at(i + 1) ?? "";
      if (!value.startsWith("-") && value.trim() !== "") {
        hostname = value.trim();
        i += 1;
      }
      continue;
    }
    if (arg.startsWith("--hostname=")) {
      const value = arg.slice("--hostname=".length).trim();
      if (value !== "") {
        hostname = value;
      }
    }
  }
  return hostname;
}

/**
 * 监听地址是否属于本机回环（含 localhost / 127.0.0.0/8 / ::1）。
 *
 * @param {string} host
 * @returns {boolean}
 */
export function isLoopbackHost(host) {
  const trimmed = host.trim().toLowerCase();
  const normalized =
    trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  if (normalized === "localhost" || normalized === "::1") {
    return true;
  }
  const octets = normalized.split(".");
  if (octets.length !== 4 || octets[0] !== "127") {
    return false;
  }
  return octets.every((octet) => /^\d{1,3}$/.test(octet) && Number(octet) <= 255);
}

/**
 * 解析本次启动实际使用的监听地址与风险状态。
 *
 * @param {readonly string[]} argv
 * @returns {{ hostname: string, explicit: boolean, loopback: boolean }}
 */
export function resolveNextListenHost(argv) {
  const explicitHost = parseListenHostArg(argv);
  const hostname = explicitHost ?? LOOPBACK_HOST;
  return {
    hostname,
    explicit: explicitHost !== null,
    loopback: isLoopbackHost(hostname),
  };
}

/** 入口 Host 白名单的环境变量名（`src/lib/network/request-host-allowlist.ts` 里的同一枚）。 */
export const ALLOWED_HOSTS_ENV = "COMFYAPP_ALLOWED_HOSTS";

/** 通配监听地址：绑全部网卡，但它本身不是任何请求会带的 `Host` 值。 */
const WILDCARD_HOSTS = new Set(["0.0.0.0", "::", "[::]", "*"]);

/**
 * 本次启动要交给 Next 子进程的 `COMFYAPP_ALLOWED_HOSTS` 取值。
 *
 * 回环监听 ⇒ `null`（回环本来就在名单里，不写这一项）；显式非回环且是具体主机名 / IP ⇒
 * 该 host；通配地址 ⇒ `null`（不是一个可判等的 Host 名，由使用者自己列真正的地址）。
 *
 * @param {string} hostname 本次监听地址（`resolveNextListenHost()` 的结果）
 * @returns {string | null}
 */
export function allowedHostsEnvValue(hostname) {
  const trimmed = hostname.trim().toLowerCase();
  if (trimmed === "" || isLoopbackHost(trimmed) || WILDCARD_HOSTS.has(trimmed)) {
    return null;
  }
  return trimmed;
}

/**
 * 非回环监听时的风险提示；回环地址返回 null（默认启动不刷屏）。
 *
 * @param {string} prefix 形如 `[dev.mjs]`
 * @param {string} hostname
 * @returns {string | null}
 */
export function nextListenWarning(prefix, hostname) {
  if (isLoopbackHost(hostname)) {
    return null;
  }
  const allowed = allowedHostsEnvValue(hostname);
  const allowLine =
    allowed === null
      ? `${prefix}   通配监听地址不是可判等的 Host 名：请把真正会出现在 Host 里的地址写进 .env 的 ${ALLOWED_HOSTS_ENV}（逗号分隔），否则请求会被入口 Host 闸 403。`
      : `${prefix}   本地址已加进入口 Host 白名单（${ALLOWED_HOSTS_ENV}=${allowed}）；其它 Host 一律 403。`;
  return [
    `${prefix} ⚠ 正在监听非回环地址 ${hostname}：/api/mcp 等写端点无鉴权，同网段设备都可能访问；`,
    `${prefix}   应用内控制台（/api/console/run）在非回环监听下直接拒绝（403）；`,
    `${prefix}   非回环 Host 的写端点与 MCP 也被入口闸阻断（403），读面按白名单放行；`,
    allowLine,
    `${prefix}   仅限可信网络临时联调，联调结束请去掉 -H/--hostname，恢复默认回环 ${LOOPBACK_HOST}。`,
  ].join("\n");
}

/**
 * 构造 Next 启动参数：两个入口都**显式**传 `-H`，绝不把监听地址留给 Next 默认值。
 *
 * @param {{ mode: "dev" | "start", port: number | string, hostname: string }} input
 * @returns {string[]}
 */
export function buildNextListenArgs({ mode, port, hostname }) {
  const args = mode === "dev" ? ["dev", "--turbopack"] : ["start"];
  args.push("-p", String(port), "-H", hostname);
  return args;
}
