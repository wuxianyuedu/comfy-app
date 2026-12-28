/**
 * ComfyUI 客户端的**日志节流器**（#6471 从 `client.ts` 拆出）。
 *
 * 两族都在回答「这句话这一拍该不该写」：探测全落空的汇总行按地址清单静默 60s
 * （规范 07 §7.14：周期性的重复输出要先聚合），启动中的进度行按场次聚合。
 * 都不是状态结论、不参与任何判定 —— 运行与否由 `comfyui/status.ts` 的快照回答。
 */

/** 「探测全落空」汇总行的静默期。 */
export const COMFY_PROBE_LOG_REPEAT_MS = 60_000;

/** 上一批「探测全落空」的地址清单与写入时刻：抑制同一批地址的反复刷屏。
 *
 *  背景：`resolveComfyBase()` 只在**探到实例**时才把结论写进 `resolvedBase`；
 *  「谁都没应答」不缓存（这是对的——实例随时可能起来，缓存会把会话钉死在一个
 *  连不上的地址上）。代价是运行期每一次提交 / 上传 / 状态轮询都会重扫一遍候选
 *  地址，也就都会写出一条内容**完全相同**的日志：面板里同一句话被刷成几百行，
 *  真正的现场信息反而被挤出视野（规范 07 §7.14：周期性的重复输出要先聚合）。
 *
 *  这不是状态结论、不参与任何判定（运行与否由 `comfyui/status.ts` 的快照回答），
 *  只是一个防刷屏的写入开关：地址清单一变（用户改了端口）就重新允许写第一条。 */
type SilentProbeGlobal = { key?: string | undefined; lastAt?: number | undefined };

declare global {
  var comfySilentProbeV1: SilentProbeGlobal | undefined;
}

const probeLog: SilentProbeGlobal = (globalThis.comfySilentProbeV1 ??= {});

/** 探测链路的会话标识：只有**同一会话 + 同一批地址**才算「重复」。
 *  用 `crypto.randomUUID()` 而不是 `Math.random()`：这串只是防刷屏的日志键，
 *  但 CodeQL `js/insecure-randomness`（#15）认的是「安全上下文里的弱随机」；
 *  安全随机源在本链路零成本（Node 24 / 现代浏览器都自带 `globalThis.crypto`）。 */
export const SESSION_ID = globalThis.crypto.randomUUID();

/** 本次「探测全落空」是否值得再写一条日志（同一批地址、同一静默期内不重复写）。
 *  导出供回归测试直接断言节流判据。 */
export function shouldLogProbeMiss(key: string, now: number = Date.now()): boolean {
  const repeat =
    probeLog.key === key &&
    probeLog.lastAt !== undefined &&
    now - probeLog.lastAt < COMFY_PROBE_LOG_REPEAT_MS;
  if (repeat) {
    return false;
  }
  probeLog.key = key;
  probeLog.lastAt = now;
  return true;
}

/** 测试注入点：清掉防刷屏状态（用例之间互不污染）。 */
export function resetProbeMissLog(): void {
  probeLog.key = undefined;
  probeLog.lastAt = undefined;
}

/** 「实例在启动中」进度行的聚合窗口：同一启动场次首条照发，其后每 30s 追一条
 *  带已等待时长的进度行（ISSUE #4149：70s 窗口 230 条同文 INFO 把其它行顶出
 *  可视窗口——逐拍「还没就绪」语义上是进度不是事件）。 */
export const COMFY_STARTING_PROGRESS_MS = 30_000;

/** 上一条「启动中」日志的场次状态：pid 定场次、since 定起点、lastAt 定上次写入。 */
type StartingProgressGlobal = {
  lastAt?: number | undefined;
  pid?: number | null | undefined;
  since?: number | undefined;
};

declare global {
  var comfyStartingLogV1: StartingProgressGlobal | undefined;
}

const startingLog: StartingProgressGlobal = (globalThis.comfyStartingLogV1 ??= {});

/** 本拍该写哪种「启动中」日志。
 *
 *  与 `shouldLogProbeMiss` 同族（防刷屏写入开关，不参与任何判定）：同一 pid 的
 *  连续「进程在、端口未绑定」拍里，首条照发（文本不变，既有 grep / 面板口径不动），
 *  其后按 {@link COMFY_STARTING_PROGRESS_MS} 聚成一条进度行；pid 变了（换实例）
 *  视为新场次、重新从首条开始。`now` 可注入供回归测试逐拍推进时钟。
 *
 *  @param {number | null} pid 实例进程 PID（查询不到时 null：null 与 null 仍算同一场次）
 *  @param {number} [now] 当前时刻（ms）
 *  @returns {{ kind: "first", elapsedMs: 0 } | { kind: "progress", elapsedMs: number } | { kind: "silent" }}
 */
export function startingLogAction(
  pid: number | null,
  now: number = Date.now(),
): { elapsedMs: 0; kind: "first" } | { elapsedMs: number; kind: "progress" } | { kind: "silent" } {
  /* 解构成局部常量再判：可选字段的窄化只在局部值上成立（globalThis 上的
   * 读写面太宽，TS 不会沿字段收窄）。 */
  const { pid: priorPid, since: priorSince, lastAt: priorLastAt } = startingLog;
  const isContinuation =
    priorPid !== undefined && priorSince !== undefined && priorLastAt !== undefined;
  if (!isContinuation || priorPid !== pid) {
    startingLog.pid = pid;
    startingLog.since = now;
    startingLog.lastAt = now;
    return { kind: "first", elapsedMs: 0 };
  }
  const elapsedMs = now - priorSince;
  if (now - priorLastAt >= COMFY_STARTING_PROGRESS_MS) {
    startingLog.lastAt = now;
    return { kind: "progress", elapsedMs };
  }
  return { kind: "silent" };
}

/** 测试注入点：清掉「启动中」聚合状态（用例之间互不污染）。 */
export function resetStartingLog(): void {
  startingLog.pid = undefined;
  startingLog.since = undefined;
  startingLog.lastAt = undefined;
}
