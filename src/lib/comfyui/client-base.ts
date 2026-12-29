/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * ComfyUI 客户端的**地址解析与探测**（#6471 从 `client.ts` 拆出）。
 *
 * 地址解析顺序（ISSUE #449）：① 配了 `comfyuiPath` 就先问进程事实（`instance-port.ts`）；
 * ② 拿不到才退回端口探测（配置端口 → 就近偏移 +1..+PROBE_RANGE → 窗口端口）；
 * ③ 命中即缓存（会话粘性），没命中**不缓存**（实例随时可能起来）。
 *
 * 多实例场景：配了实例根目录后先确认「该路径的实例进程是否真在运行」，再按
 * PID→监听端口定位 —— 端口上有别的 ComfyUI 应答 ≠ 配置路径的实例在运行。
 */

import { getSettingsSync } from "../app-settings/app-settings.server";
import { COMFYUI_DEFAULT_PORT, comfyUiBaseUrl, LOOPBACK_HOST } from "../endpoints";
import { baseForLocalPort, queryInstanceByPath } from "./instance-port";
import { probeBaseOnce, probeComfyAtPort } from "./probe";
import { logger } from "~/lib/core/logger";

import {
  COMFY_PROBE_LOG_REPEAT_MS,
  resetStartingLog,
  SESSION_ID,
  shouldLogProbeMiss,
  startingLogAction,
} from "./client-log-throttle";

/** 配置端口连不上时，还要额外探测多少个端口 */
const PROBE_RANGE = 5;

/** 探测成功后缓存下来的 base URL（只写一次） */
let resolvedBase: string | null = null;

/** ComfyUI 的窗口地址（桌面版「打开查看」用的那个）。它作为实例清单的兜底项，
 *  而不是「服务端点」的等价物：窗口地址上跑的是 ComfyUI Desktop 的 Web UI，
 *  未必是我们配置的那个实例。 */
const COMFY_WINDOW_PORT = 8000;

/** 端口探测的候选清单：端口与地址成对给出。
 *
 *  偏移 0 = 配置地址（我们拉起的实例照此监听，除非端口被占时 ComfyUI 自己 +1）；
 *  偏移 1..N = 就近偏移；末尾补一条窗口地址，只在前面全部落空时才轮得到。 */
function probeTargets(configuredPort: number): Array<{ port: number; url: string }> {
  const targets = Array.from({ length: PROBE_RANGE + 1 }, (_, offset) => {
    const port = configuredPort + offset;
    return { port, url: comfyUiBaseUrl(port) };
  });
  if (!targets.some((t) => t.port === COMFY_WINDOW_PORT)) {
    targets.push({
      port: COMFY_WINDOW_PORT,
      url: comfyUiBaseUrl(COMFY_WINDOW_PORT),
    });
  }
  return targets;
}

/**
 * Node 的 undici `fetch` 会把主机名 `localhost` 优先解析成 IPv6 的 `::1`。
 * ComfyUI 默认只监听 IPv4（0.0.0.0），在 `::1` 上从不应答，于是服务端每次请求
 * `http://localhost:8188` 都 ECONNREFUSED —— 而直接用 `curl localhost:8188`
 * 却一切正常，故障现场因此极难理解。
 * 这里把环回强制成 127.0.0.1，让流量留在 IPv4。真正跑在局域网 IP 或自定义
 * 主机名上的 ComfyUI 不受影响。
 */
function forceIpv4Host(raw: string): string {
  try {
    const url = new URL(raw);

    if (url.hostname === "localhost") {
      url.hostname = LOOPBACK_HOST;
    }

    return url.toString().replace(/\/$/, "");
  } catch {
    return raw;
  }
}

/** 探单个端口 —— ComfyUI 应答即返回 true。
 *
 * 判据走 `probe.ts` 的 `probeBaseOnce` 唯一口径（**连上即存活**，含 GPU OOM
 * 的 500 应答，#685）——此前这里自己 `return res.ok`，同一实例会「单点探测
 * 判活、端口扫描判死」，正是 #685 修完又被绕过的形态。
 *
 * 超时按环回地址给 300ms：真实监听中的 ComfyUI 应答 /system_stats 是毫秒级，
 * 800ms 只会拉长「未运行」场景的空扫（配置端口 +1..+5 共 6 次探测，
 * ComfyUI 未运行时 resolveComfyBase 每次都要付完全部超时）。 */
async function probePort(_host: string, port: number): Promise<boolean> {
  return (await probeBaseOnce(comfyUiBaseUrl(port), 300)) !== null;
}

function configuredPortOf(settings: ReturnType<typeof getSettingsSync>): number {
  return settings.comfyuiPort && settings.comfyuiPort > 0
    ? settings.comfyuiPort
    : COMFYUI_DEFAULT_PORT;
}

function resolveConfiguredUrl(settings: ReturnType<typeof getSettingsSync>): URL {
  const configuredPort = configuredPortOf(settings);
  try {
    return new URL(process.env["COMFYUI_BASE"] ?? comfyUiBaseUrl(configuredPort));
  } catch {
    return new URL(comfyUiBaseUrl(COMFYUI_DEFAULT_PORT));
  }
}

function resolveConfiguredPort(settings: ReturnType<typeof getSettingsSync>, url: URL): number {
  if (settings.comfyuiPort && settings.comfyuiPort > 0) {
    return settings.comfyuiPort;
  }
  return Number.parseInt(url.port, 10) || COMFYUI_DEFAULT_PORT;
}

async function resolveConfiguredInstance(
  comfyuiPath: string,
  configuredPort: number,
): Promise<string | null> {
  const found = await queryInstanceByPath(comfyuiPath);
  const portBase = baseForLocalPort(found.port);
  if (found.port !== null && portBase !== null) {
    resolvedBase = portBase;
    /* 终态：端口已绑定，「启动中」场次随之结束——下一次启动重新从首条开始。 */
    resetStartingLog();
    logger.info(
      `[comfyui] Connected to configured instance on :${found.port} (pid=${found.pid}, via=${found.via})`,
    );
    return portBase;
  }
  if (found.running) {
    /* 进程在但端口未绑定（仍在加载）——先按配置地址返回给调用方试一次；
     * 不要把这次「还在启动」的结论缓存住，否则 ComfyUI 稍后绑定端口 / 落在
     * 偏移端口上时，本进程会一直沿用这个连不上的地址（见 probeComfyUi 的
     * 按次探测口径）。
     *
     * 日志按场次聚合：状态轮询每拍都会重进本分支，逐拍一条
     * INFO 是进度不是事件 —— 同场次首条照发（文本不变），其后每 30s 一条
     * 带已等待时长的进度行；终态由下方的「Connected …」承担（端口绑定后
     * 本分支不再被走到），场次随之清零。 */
    const action = startingLogAction(found.pid);
    if (action.kind === "first") {
      logger.info(
        `[comfyui] Configured instance (pid=${found.pid}, via=${found.via}) starting, port not bound yet`,
      );
    } else if (action.kind === "progress") {
      logger.info(
        `[comfyui] 已等待 ${Math.round(action.elapsedMs / 1000)}s，仍未绑定端口` +
          `（pid=${found.pid}, via=${found.via}）`,
      );
    }
    return comfyUiBaseUrl(configuredPort);
  }
  /* 没命中的两种含义必须分清（都是「不抛错」那一族的老结论）：
   *   · unverified（进程表查询超时 / 高负载）→ 结果不可信，正在运行的实例
   *     绝不能因此被判「没在跑」，退回端口探测（下方公共路径）；
   *   · 查询成功但一条候选都没命中（Comfy Desktop 实例由 standalone-env /
   *     uv 起、命令行里未必有 main.py）→ 同样退回端口探测，由 HTTP 事实说话。
   * 「实例在不在」由 status.ts 的进程级快照负责，本函数只回答「连得上哪个
   * 地址」，不越权下「没在跑」的结论。 */
  logger.warn(
    found.unverified
      ? `[comfyui] Process lookup failed (timeout/busy?) for ${comfyuiPath}, falling back to port probe`
      : `[comfyui] No running instance process found for ${comfyuiPath}, falling back to port probe`,
  );
  return null;
}

async function connectConfiguredPort(host: string, configuredPort: number): Promise<string | null> {
  if (!(await probePort(host, configuredPort))) {
    return null;
  }
  resolvedBase =
    host === LOOPBACK_HOST ? comfyUiBaseUrl(configuredPort) : `http://${host}:${configuredPort}`;
  /* 终态：同上，端口应答即场次结束。 */
  resetStartingLog();
  logger.info(`[comfyui] Connected on configured port :${configuredPort}`);
  return resolvedBase;
}

async function probeFallbackTargets(
  host: string,
  configuredPort: number,
  targets: Array<{ port: number; url: string }>,
): Promise<string | null> {
  /* 端口探测：配置地址先试，再试就近偏移（ComfyUI 端口被占时会 +1），最后才是
   * 窗口地址。命中偏移端口要记一条 warn——但只在**第一次**发现时记：探到之后
   * `resolvedBase` 就记住了，本函数不会再走到这里。 */
  for (const target of targets.slice(1)) {
    if (!(await probePort(host, target.port))) {
      continue;
    }
    resolvedBase = target.url;
    /* 终态：偏移端口 / 窗口地址应答同样是「连上了」——场次结束。 */
    resetStartingLog();
    if (target.port === COMFY_WINDOW_PORT) {
      logger.warn(
        `[comfyui] Configured port :${configuredPort} unreachable, falling back to the ComfyUI window at :${COMFY_WINDOW_PORT}`,
      );
    } else {
      logger.warn(
        `[comfyui] Configured port :${configuredPort} unreachable, auto-discovered ComfyUI on :${target.port}`,
      );
    }
    return target.url;
  }
  return null;
}

/**
 * 解析 ComfyUI 的实际 base URL，带端口自动探测。
 * 依次试：配置端口 → +1 … 到 +PROBE_RANGE。结果缓存到进程生命周期结束。
 */
export async function resolveComfyBase(): Promise<string> {
  if (resolvedBase !== null) {
    return resolvedBase;
  }

  const settings = getSettingsSync();
  // 连接地址固定本机（ComfyUI 由本应用按 comfyuiPath 拉起）；远程实例用
  // 环境变量 COMFYUI_BASE 覆盖。端口以 comfyuiPort 为准（默认 8188）。
  const url = resolveConfiguredUrl(settings);
  const host = url.hostname === "localhost" ? LOOPBACK_HOST : url.hostname;
  const configuredPort = resolveConfiguredPort(settings, url);

  /* comfyuiPath 已配置：**先问进程事实**，再谈探测（ISSUE #449）。
   *
   * 顺序很关键：实例的端口是「进程监听出来的」而不是「试出来的」。直接从配置
   * 路径把进程找出来、顺手读它监听的端口（一次进程表查询 + 一次端口查询），
   * 就能同时回答「在不在跑」与「在哪个端口」——不必先探 :8188 再依次试
   * 8189..8193，等到全落空还只能写一句「连不上」。Comfy Desktop 的实例常见
   * 「桌面里正在跑、但端口与设置里的不一致」：旧流程会一路探偏移端口全落空，
   * 新流程第一跳就拿到那个真实端口。
   *
   * 判据链本身收在 `instance-port.ts`（与 status.ts 同口径：main.py → 启动器
   * 候选 → 环境反查），这里只管把结论翻成地址。 */
  const comfyuiPath = settings.comfyuiPath.trim();
  if (comfyuiPath) {
    const connected = await resolveConfiguredInstance(comfyuiPath, configuredPort);
    if (connected !== null) {
      return connected;
    }
  }

  /* 公共探测路径（拿不到进程事实时的兜底）：配置端口 → 就近偏移 → 窗口地址。
   * 走到这里的前提是「问不到实例进程」——要么没配 comfyuiPath，要么按路径没
   * 命中（含查询失败/不可信），要么实例确实不是这个路径起的。 */
  const configuredBase = await connectConfiguredPort(host, configuredPort);
  if (configuredBase !== null) {
    return configuredBase;
  }

  const targets = probeTargets(configuredPort);
  const discovered = await probeFallbackTargets(host, configuredPort, targets);
  if (discovered !== null) {
    return discovered;
  }

  /* 全落空——注意这**不等于**「ComfyUI 没在运行」：这条链路只认识「配置地址 +
   * 就近偏移 + 窗口地址」，实例落在别的端口（用户在 ComfyUI 侧自定义端口、
   * 或另一套启动方式占了别的端口）时同样走到这里。运行判据是
   * `comfyui/status.ts` 的进程级快照，它认得外部实例与解释器反查出来的实例；
   * 本函数只回答「这一批地址里哪个能连」。
   *
   * 因此这里记 warn 而不是 error：此前用 error，用户读到「ComfyUI 明明在跑却报
   * error」的第一反应就是「这里有故障」，而多数情况下实例只是不在这批地址上。
   * 汇总行写清问过哪些地址，并按地址清单静默，避免运行期反复刷同一条。
   *
   * 配置了 comfyuiPath 时这条 warn 前面还会有一条「No running instance process
   * found / Process lookup failed」（见上）——两者合起来才是完整现场：
   * 「按这条路径没找到实例进程」+「这一批地址也都没人应答」。 */
  const scope = targets.map((t) => `:${t.port}`).join(" / ");
  if (shouldLogProbeMiss(`${SESSION_ID}|${host}|${scope}`)) {
    logger.warn(
      `[comfyui] Cannot reach ComfyUI on ${scope} (probed ${targets.length} addresses, ${COMFY_PROBE_LOG_REPEAT_MS / 1000}s 内不再重复)` +
        `；这不代表实例没在运行——若实例落在其它端口，请在 设置 → 创作后端 改「端口」`,
    );
  }
  return comfyUiBaseUrl(configuredPort);
}

/** 端口探测的结果地址，但不写进会话缓存。
 *
 * 与 `resolveComfyBase` 的分工：那个是「本次会话连哪个地址」的**粘性**结论
 * （命中后不再复查，供提交/上传等 mutation 复用）；本函数是**按次**探测，
 * 只回答「此刻哪个地址应答」，不改变会话结论。
 *
 * 状态判定必须走这条：`getComfyUiStatus` 每次轮询都要拿当下的事实，
 * 若沿用粘性缓存，一次「进程在但端口未绑定」的探测会把配置地址钉在缓存里，
 * ComfyUI 随后就绪（或落在偏移端口）时仍被当成不可达 —— 设置页的「正在启动…」
 * 就再也不会翻成「运行中」（ISSUE #344）。*/
/* 既有导入路径的兼容出口：`probeComfyAtPort` 曾在本模块定义，
 * 已下沉到零依赖叶子（断环所需），名字与签名逐字不变。 */
export { probeComfyAtPort };

export async function probeComfyBase(): Promise<string | null> {
  const cached = resolvedBase;
  let afterResolve: string | null = cached;
  try {
    const base = await resolveComfyBase();
    afterResolve = resolvedBase;
    return await probeBaseOnce(base);
  } finally {
    /* 还原会话缓存：按次探测不得污染「本次会话连哪个地址」的粘性结论。
     * 只回滚**本次探测链写入**的值（resolvedBase 仍是 resolveComfyBase
     * 返回后的那个）：探测期间第三方（uploadImage / interrupt 的
     * resolveComfyBase）刚写入的新发现不覆盖——原先的无条件回滚会把它
     * 践踏掉，下一拍又得重新全量探测（ISSUE #3876）。 */
    if (resolvedBase === afterResolve) {
      resolvedBase = cached;
    }
  }
}

/**
 * 同步版本 —— 返回缓存值或原始配置（不探测端口）。
 * 适用于「延迟比准确更重要」的非关键读取。
 * 会改变状态的调用（上传 / 提交 prompt）请用 resolveComfyBase()。
 */
export function comfyBase(): string {
  if (resolvedBase !== null) {
    return forceIpv4Host(resolvedBase);
  }
  const settings = getSettingsSync();
  const port =
    settings.comfyuiPort && settings.comfyuiPort > 0 ? settings.comfyuiPort : COMFYUI_DEFAULT_PORT;
  const raw = process.env["COMFYUI_BASE"] ?? comfyUiBaseUrl(port);
  return forceIpv4Host(raw);
}

/**
 * 丢掉缓存的探测结果，让下一次 resolveComfyBase() 重新探测。
 *
 * 必需的原因：ComfyUI 重启后可能落在**另一个**端口（配置端口被占用时它会自己 +1）。
 * 不清缓存就会在整个进程生命周期里钉死在一个已经死掉的端口上。执行器在
 * WebSocket 断开时都会调它，因此每次重连都会重新发现活着的是哪个端口。
 */
export function resetComfyBase(): void {
  resolvedBase = null;
}

/** `http(s)://host:port` → `ws(s)://host:port`（ComfyUI 的 /api/ws 挂在那个地址下）。 */
export function toWsBase(httpBase: string): string {
  /* 只换协议头，不再用带捕获组的 replace 回调：`String#replace` 回调的第二
   * 个参数是**第一个捕获组字符串**、命名组对象在最后一个参数，按 `(_m, { s })`
   * 写会从字符串上解构出 `undefined`，拼出 `wsundefined://…` —— `new WebSocket()`
   * 直接抛协议错误且被下游静默重试，表现成「WS 永不就绪、队列任务永不领取」
   * （daily 全量E2E 的 60s 超时）。 */
  if (/^https:/i.test(httpBase)) {
    return httpBase.replace(/^https/i, "wss");
  }
  if (/^http:/i.test(httpBase)) {
    return httpBase.replace(/^http/i, "ws");
  }
  return httpBase;
}
