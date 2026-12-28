/**
 * `pnpm dev` / `pnpm start` 启动 Next 时的监听地址解析与告警（单一出处）。
 *
 * 默认必须显式绑回环：应用内 `/api/mcp` 等写端点没有鉴权，省略 `-H` 时 Next 会监听所有网卡，
 * 同网段设备可直达。需要局域网联调时必须显式传 `-H/--hostname`，并对非回环地址打印风险提示。
 */

/**
 * 本机回环地址。值与 `src/lib/endpoints.ts` 的 `LOOPBACK_HOST` 同形——写
 * `127.0.0.1` 不写 `localhost`（硬规则 20：Node 的 fetch 会把 `localhost` 先解析成
 * IPv6 `::1`，而 ComfyUI / Ollama 只监听 IPv4）。纯 Node 宿主加载不到 TS 模块，
 * 所以 Node 侧统一从本文件读取。
 */
export const LOOPBACK_HOST = "127.0.0.1";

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
  return [
    `${prefix} ⚠ 正在监听非回环地址 ${hostname}：/api/mcp 等写端点无鉴权，同网段设备都可能访问；`,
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
