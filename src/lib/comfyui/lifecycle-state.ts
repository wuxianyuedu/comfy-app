/**
 * ComfyUI 生命周期的**进程内状态簿**（`lifecycle` 的拆分件）。
 *
 * 三件事收在一处：globalThis 上的 `st` 单例（HMR 不重复拉起）、四个时间窗口常量
 * （自动启动预算 / 关闭中 / 启动中 / 「探明没在跑」的黏滞）、以及状态缓存与
 * 那些「标记 / 读取 / 清除」小函数 —— 它们都是对 `st` 的一次读写，散在别处时
 * 判据（谁在什么时候置位）就没法一处读完。
 */

import type { spawn } from "node:child_process";

import type { ComfyUiStatus, EnsureResult } from "./lifecycle-types";
import { isWithinStoppingWindow, isWithinWindow } from "./lifecycle-derive";

export type LifecycleGlobal = {
  /** 一次自动启动以「明确的失败」收尾（保活进程已退出 / 拉起后进程未出现 /
   *  秒退等）：此后自动启动路径不再反复重试，直到用户手动点「启动 ComfyUI」
   *  或重新开启自动启动。解决「启动失败后一直自动重试」——重试只是把同一段
   *  失败日志与同一条错误横幅刷进队列，徒增噪声与无谓的进程拉起。 */
  autoStartFailed?: boolean;
  /** 最近一次自动启动失败的 detail：重试被拦时原样回报，让队列任务仍能看到
   *  「上次为什么失败」，而不是只收到一句泛泛的「已跳过」。 */
  autoStartFailureDetail?: string | undefined;
  child?: ReturnType<typeof spawn> | undefined;
  /** 当前 `child` 是否以 detached 方式拉起（= POSIX 下的进程组组长）。
   *  keepAlive 走 `spawn({detached:true})`，bound 是普通 spawn —— 回收时
   *  「能不能杀进程组」全看这个标记，判错不报错、只静默留孤儿（见
   *  kill-process-tree 的实测对照）。 */
  childDetached?: boolean | undefined;
  /** 用户手动点了「关闭 ComfyUI」：此后自动启动路径（WS 重连 / 状态轮询触发的
   *  ensureComfyUiReady）不再自动拉起，直到用户手动点「启动 ComfyUI」或
   *  重新开启自动启动。解决「关闭后切个页签 ComfyUI 又被重连循环拉起」的困惑。 */
  manualStop?: boolean;
  /** 最近一次**探明**「没在跑」的时刻（毫秒）：结论可信度高于任何在途探测，
   *  见 COMFY_NOT_RUNNING_HOLD_MS。 */
  notRunningAt?: number | undefined;
  starting?: Promise<EnsureResult> | undefined;
  /** 最近一次「拉起流程进行中」的时刻（毫秒）：设置页状态行在窗口内不落
   *  「未运行」。见 COMFY_STARTING_WINDOW_MS。 */
  startingAt?: number | undefined;
  /** 「关闭中」窗口的开始时刻（毫秒）：设置页在窗口内显示关闭进行态，
   *  进程树确认退出后清零。 */
  stoppingAt?: number | undefined;
  /** 用户点了「关闭 ComfyUI」：启动等待循环见到它就中止，不再报「秒退」。 */
  stopRequested?: boolean;
};

declare global {
  var comfyLifecycleV1: LifecycleGlobal | undefined;
}

export const st: LifecycleGlobal = (globalThis.comfyLifecycleV1 ??= {});

/** 任务自动启动路径的等待上限：到点后放弃本次等待，WS 层稍后重试时会
 *  重新拉起（单飞锁已释放）。设置页手动启动不设上限（见 ensureComfyUiReady）。 */
export const COMFYUI_AUTOSTART_TIMEOUT_MS = 420_000;

/** 「关闭中」标记的兜底时限：正常关闭在 2.5s 内出结果（stopComfyUiProcess
 *  最多等 5×500ms），窗口拉到 30s 只为兜住「命令已发出但进程僵住」的长尾。
 *  过窗后状态回到探测结果驱动，不会永久卡在「关闭中…」（React 状态不可
 *  跨挂载存活，刷新后丢失——见 ISSUE #103）。 */
export const COMFY_STOPPING_WINDOW_MS = 30_000;

/** 「启动进行中」窗口：与 `st.starting`（进程内单飞锁）互补的**计时**判据。
 *
 *  单飞锁只在「本进程发出的那次拉起」期间为真。而设置页的启动流程在拉起前
 *  还要先保存配置、拉起后要探测确认，`comfyStatus` 的 5s 轮询会在这个空窗里
 *  问出一次「进程表没命中、HTTP 也没通」的**瞬时**结论——用户看到的就是
 *  「刚起来又变回未运行，几秒后才变运行中」（ISSUE #442）。
 *
 *  窗口长度取启动确认的合理上限（拉起后到端口绑定通常几秒内，12s 覆盖
 *  「拉起 → 等 HTTP 就绪」这整段），期间状态行不落「未运行」。 */
export const COMFY_STARTING_WINDOW_MS = 12_000;

/** 「探明没在跑」的结论黏滞时长。
 *
 *  为什么需要：`comfyStatus` 每 5s 轮询一次，而每次判定的成本是
 *  「PowerShell 进程表查询（冷启动高负载时 ~2.5s、超时上限 10s）+ HTTP 探测」。
 *  一次刚起来、还在加载模型的实例上，进程表查询经常超时 → 快照 `unverified`
 *  → 结论落「检测中…」；下一轮查询**恰好成功但没命中**（实例由 uv 起、命令行
 *  里没有 main.py，见 status.ts 的判据链）→ 结论落「未运行」。于是状态行在
 *  探针抖动里闪回「未运行」，即便进程与端口始终活着（ISSUE #442 的后半段）。
 *
 *  10s 正好覆盖「一次慢探测 + 一次轮询间隔」：一处坐实，状态行不再被下一轮
 *  的抖动打回。 */
export const COMFY_NOT_RUNNING_HOLD_MS = 10_000;

export function isComfyStarting(): boolean {
  return st.starting !== undefined;
}

/** 自动启动是否已被闩锁抑制（用户手动关闭过 / 上次自动启动已失败）。
 *  WS 层据此决定「还要不要继续安排重连」——被抑制时重连只是空转
 *  （每轮都是探测失败 → 讨要启动 → 被拦下），徒增日志与请求（ISSUE #335）。 */
export function isComfyAutoStartSuppressed(): boolean {
  return st.manualStop === true || st.autoStartFailed === true;
}

/** 「启动流程进行中」窗口是否仍然生效（见 COMFY_STARTING_WINDOW_MS）。 */
export function isComfyStartingWindow(): boolean {
  return isWithinWindow({
    at: st.startingAt,
    nowMs: Date.now(),
    windowMs: COMFY_STARTING_WINDOW_MS,
  });
}

/** 「探明没在跑」的结论是否仍在黏滞期内（见 COMFY_NOT_RUNNING_HOLD_MS）。 */
export function isComfyNotRunningHeld(): boolean {
  return isWithinWindow({
    at: st.notRunningAt,
    nowMs: Date.now(),
    windowMs: COMFY_NOT_RUNNING_HOLD_MS,
  });
}

/** 记下「拉起流程刚刚发生」：设置页状态行在窗口内不落「未运行」。 */
export function markComfyStarting(): void {
  st.startingAt = Date.now();
}

/** 记下「刚刚探明没在跑」：此刻的「未运行」结论可信，值得黏滞住。 */
export function markComfyNotRunningProven(): void {
  st.notRunningAt = Date.now();
}

/** 事实已经/即将变化（启动、关闭、外部实例刚被认出）：两把「未运行」黏滞
 *  标记都作废，结论立刻回到探测驱动。 */
export function clearComfyDownLatch(): void {
  st.startingAt = undefined;
  st.notRunningAt = undefined;
}

/** 「关闭中」窗口是否仍然生效（见 COMFY_STOPPING_WINDOW_MS）。 */
export function isComfyStopping(): boolean {
  return isWithinStoppingWindow({
    stoppingAt: st.stoppingAt,
    nowMs: Date.now(),
    windowMs: COMFY_STOPPING_WINDOW_MS,
  });
}

/** 清掉「关闭中」标记：进程树已确认退出 / 用户重新点了启动。 */
export function clearComfyStopping(): void {
  st.stoppingAt = undefined;
}

/** 清掉「自动启动抑制」闩锁：用户重新开启了自动启动（设置保存）时调用，
 *  让自动启动恢复生效。两把闩锁同清——「手动关闭」与「启动失败」都属
 *  「自动路径先不要再动」的用户/环境信号，重新开启自动启动即等于重新授权。 */
export function clearComfyManualStop(): void {
  st.manualStop = false;
  clearComfyAutoStartFailure();
}

/** 清掉「自动启动失败后不重试」闩锁：用户手动点「启动 ComfyUI」时调用，
 *  让自动启动路径重新获得重试机会（用户明确要求拉起 = 重新授权）。 */
export function clearComfyAutoStartFailure(): void {
  st.autoStartFailed = false;
  st.autoStartFailureDetail = undefined;
}

/** 该次 ensureComfyUiReady 是否属于「值得拦下后续重试」的明确失败：
 *  环境/路径/配置/进程秒退这类失败重试无意义，只会在日志里刷同样的错。 */
export function isTerminalAutoStartFailure(detail: string): boolean {
  return /启动失败|立即退出|未配置|未开启自动启动|手动关闭/.test(detail);
}

/** 状态结论的缓存时长：探测本身是秒级的（进程表查询 10s 上限 + HTTP 1.5s），
 *  比轮询间隔还长；缓存只为吸收「轮询 / 连点」的重复探测，不做长 TTL——
 *  外部实例刚起来时最多等这么久被认出来。 */

export const COMFY_STATUS_TTL_MS = 10_000;

export type StatusCacheGlobal = {
  entry?: { at: number; status: ComfyUiStatus } | undefined;
  inflight?: Promise<ComfyUiStatus> | undefined;
};

declare global {
  var comfyUiStatusCacheV1: StatusCacheGlobal | undefined;
}

export function statusCache(): StatusCacheGlobal {
  return (globalThis.comfyUiStatusCacheV1 ??= {});
}

/** 丢掉状态结论缓存：进程树刚被启动 / 关闭动作改动过，下一问必须重取事实。
 *
 *  两把「结论黏滞」标记（启动窗口 / 探明没在跑）同清：它们的存在只为吸收
 *  「同一台实例被相邻两次判定给出相反答案」，而显式失效恰恰说明事实已经
 *  变了（启动 / 关闭动作刚落位），此时再拿旧结论挡新事实就是把状态行按在
 *  错的答案上（ISSUE #344：ComfyUI 已经起来，设置页还压着「启动中…」）。 */
export function resetComfyUiStatus(): void {
  const cs = statusCache();
  cs.entry = undefined;
  cs.inflight = undefined;
  clearComfyDownLatch();
}

/**
 * 设置页状态：进程级快照（优先）+ HTTP 探测（判定「能不能立刻用」）合并成一条结论。
 *
 * 判定顺序（每一条都能单独解释一次真实误报，见 ISSUE #339）：
 *   1. `probeComfyUi()` 通了 → 运行中，用它返回的真实 base（可能带端口偏移）；
 *   2. 没通但有活着且已绑定端口的 ComfyUI 进程 → 运行中，base 用进程实际监听
 *      端口拼出来（ComfyUI 起来后 `/system_stats` 短暂不可用也不该报「未运行」）；
 *   3. 没通、进程在但端口未绑定 → 「启动中」：外部实例正在加载模型时如实显示；
 *   4. 都没有 → 未运行。
 *
 * 探测失败（`unverified`，如 PowerShell 超时）且 HTTP 也没通时**不**直接下
 * 「未运行」的结论，而是把 `probing` 置真：宁可多显示一次「检测中…」，也不要
 * 把正在启动的实例误报成未运行（这正是用户看到的状态来回跳）。
 */
