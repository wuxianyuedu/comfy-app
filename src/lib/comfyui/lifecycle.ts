/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// ComfyUI 生命周期管理：探测、按配置路径启动、等待就绪。
//
// 背景：任务只有在本进程与 ComfyUI 的 WS 连上后才会出队
// （领取循环在 WS 未 OPEN 时不领行），ComfyUI 不在运行时任务会
// 在队列里挂 30 秒后被 reaper 判死。此前用户只能自己去手动启动 ComfyUI。
//
// 本模块提供：
//   - probeComfyUi()      HTTP 探测是否可达（按次探测，不写会话缓存）
//   - ensureComfyUiReady() 未运行且已配置 comfyuiPath 时拉起进程并等待就绪
//   - stopComfyUiProcess() 杀掉 ComfyUI 进程树（设置页「关闭」按钮用）
//   - openComfyUi()        用系统默认浏览器打开运行中的 ComfyUI 网页界面
//   - isComfyStarting()   reaper 用：启动窗口期内不回收 QUEUED 任务
//   - getComfyUiStatus()  设置页状态/按钮用
//
// HMR 安全：启动单飞锁与子进程句柄挂在 globalThis 上，模块重载不会重复拉起。

// §18.4 三选一：本模块走第三类（P3 迁移第 1 期·lib 层地基批·最后一站）。
// 静态依赖全部在 comfyui 前 8 批 + lib 层地基批中纯化：`../app-settings/app-settings.server`
// （`.server` 后缀、内部只 fs/path/./index）、`./client`、`~/lib/core/logger`
// （#1075 通链 app-runtime-log → #1074 log-paths）、`~/lib/process/kill-process-tree`
// （3rd class 原型）、`./launch-path` / `./proc-detect`（#1056）、
// `~/lib/shell/open-in-browser`（#1077）、`~/lib/with-timeout`、
// `~/lib/log/log-paths`（#1074）、`~/lib/time-format`、`../retry-policy`、
// `~/lib/session-banner.server`（`.server` 后缀、内部无 server-only）、
// `./lifecycle-launch` / `./lifecycle-derive` / `./lifecycle-exit`
// （#1077 / #1080）、`./trace`（#1060）、`./status`（#1080）。
// 下面 top-level 的 `COMFY_SESSION_MARK` 是**加载即求值**——它能否在纯 Node 里
// 成功取决于 `log-paths` 已摘 server-only（#1074）。
// 登记进 `tests/lib-node-only-declarations.test.ts` 的 `PURE_NODE_HOSTS`。
import { getSettingsSync } from "../app-settings/app-settings.server";
import { logger } from "~/lib/core/logger";
import { killProcessTree } from "~/lib/process/kill-process-tree";
import {
  ensureKeepAliveWatchOnAdoption,
  runEnsureLaunch,
  waitForExistingInstanceReady,
  type LaunchHost,
} from "./lifecycle-launch";
import { findForceStopPortPids } from "./force-stop-locate";
import { resolveComfyLaunchPlan } from "./launch-path";
import { findPidForMainPyDetailed, findPidsForMainPy } from "./proc-detect";
import { openUrlInBrowser } from "~/lib/shell/open-in-browser";
import { sleep } from "~/lib/with-timeout";
import { COMFY_STOP_PROBE } from "../retry-policy";
import {
  appendRuntimeLog,
  beginRuntimeSession,
  localTimestamp,
  markComfySessionEnd,
  markComfySessionStart,
  warnStaleComfySession,
} from "./lifecycle-session-log";
import {
  noteComfyLaunchSettled,
  noteComfyStartRequested,
  noteComfyStopRequested,
} from "./lifecycle-notice";
import {
  decideEnsureLaunch,
  decideStop,
  decideStopOutcome,
  shouldClearStoppingOnStopMiss,
} from "./lifecycle-derive";

import type { EnsureResult } from "./lifecycle-types";
import { probeComfyUi } from "./lifecycle-status";
import { getComfyRuntimeSnapshot, resetComfyRuntimeSnapshot } from "./status";
import {
  isComfyStarting,
  isTerminalAutoStartFailure,
  markComfyNotRunningProven,
  markComfyStarting,
  clearComfyAutoStartFailure,
  clearComfyStopping,
  resetComfyUiStatus,
  st,
} from "./lifecycle-state";

/* 公开面原样转出（拆文件不改调用方）：状态簿在 `./lifecycle-state`，
 * 状态派生与探测在 `./lifecycle-status`，契约在 `./lifecycle-types`。 */
export {
  COMFY_NOT_RUNNING_HOLD_MS,
  COMFY_STARTING_WINDOW_MS,
  COMFY_STATUS_TTL_MS,
  COMFY_STOPPING_WINDOW_MS,
  COMFYUI_AUTOSTART_TIMEOUT_MS,
  clearComfyAutoStartFailure,
  clearComfyManualStop,
  isComfyAutoStartSuppressed,
  isComfyStarting,
  isComfyStopping,
  resetComfyUiStatus,
} from "./lifecycle-state";
export { getComfyUiStatus, probeComfyUi } from "./lifecycle-status";
export type { ComfyUiStatus, EnsureResult } from "./lifecycle-types";

export async function stopComfyUiProcess(options: { force?: boolean } = {}): Promise<{
  detail: string;
  ok: boolean;
}> {
  // 无论有没有本应用拉起的子进程，都先落「用户要求停止」标记：若此刻正有
  // 一个启动等待在跑，等待循环会以「已手动关闭」收尾，而不是误报「进程秒退」。
  st.stopRequested = true;
  /* 关闭是比「启动中」更强的意图：立刻取消启动窗口。否则刚启动完就让状态行
   * 显示「未运行」的用户会先看到一段「启动中…」（窗口期语义），与他的动作不符。 */
  st.startingAt = undefined;
  // 手动关闭是一次明确的用户意图：落「手动关闭后不自动启动」闩锁，杜绝
  // WS 重连循环 / 状态轮询在用户切页签时又把 ComfyUI 悄悄拉起（见 ISSUE #290）。
  st.manualStop = true;

  // 解析出本应用应负责的 main.py 路径：bound / keepAlive / 重启后接管，
  // 「该关哪个进程」统一由配置路径决定，不依赖是否还握着子进程句柄。
  const settings = getSettingsSync();
  const plan = settings.comfyuiPath
    ? resolveComfyLaunchPlan(settings.comfyuiPath)
    : { error: "未配置 comfyuiPath" };

  // 1) 握着 bound 子进程句柄 → 以其 PID 为准（最可靠，不猜）。
  // 2) 没有句柄（保活 / 重启后接管）→ **首选进程级快照**：它与状态面板同一判据，
  //    覆盖 uv / Comfy Desktop 形态，且区分「查询失败」与「查过没命中」；关键是
  //    不依赖 HTTP 应答——实例正忙导致 /system_stats 超时时仍能定位到 PID（#5646）。
  // 3) 快照也没定位到 → 按配置路径 main.py 兜底（用区分失败的详细版）。
  let child = st.child;
  let pid: number | null = child?.pid ?? null;
  const snap = await getComfyRuntimeSnapshot({ force: true });
  if (pid === null && snap.running && snap.pid !== null) {
    pid = snap.pid;
    child = undefined;
  }
  /* HTTP 探测只用于「关完没关掉」的确认与 foreign-running 的说法，不再当
   * 「要不要去查进程表」的闸门（#5646：实例忙时 1.5s 超时会误报「未在运行」）。 */
  const stillUp = await probeComfyUi(1500);
  let lookupFailed = false;
  if (pid === null && stillUp !== null && !("error" in plan)) {
    const lookup = await findPidForMainPyDetailed(plan.mainPy);
    if (lookup.pid !== null) {
      pid = lookup.pid;
      child = undefined;
    } // 无句柄，仅用定位到的 PID
    lookupFailed = lookup.failed;
  }
  /* 显式强制关闭：只在已确认目标是 ComfyUI（`stillUp`）且常规 PID 定位失败时，
   * 额外按**实际监听端口**反查。它不会把“任意占端口进程”升级为 kill。 */
  let portPids: Array<number> = [];
  let portLookupFailed = false;
  let comfyUiVerified = false;
  let localComfyUi = false;
  if (options.force === true && pid === null && stillUp !== null) {
    const scan = await findForceStopPortPids(stillUp, snap.port);
    portPids = scan.pids;
    portLookupFailed = scan.failed;
    comfyUiVerified = scan.comfyUiVerified;
    localComfyUi = scan.localComfyUi;
  }
  const stopDecision = decideStop({
    force: options.force === true,
    hasChild: !!child,
    pid,
    portPids,
    stillUp: stillUp !== null,
  });
  if (stopDecision.kind !== "kill") {
    // 目标已经不在了：立刻清「关闭中」标记，不留无意义的进行态窗口。
    if (
      shouldClearStoppingOnStopMiss({
        stillUp: stillUp !== null,
        starting: isComfyStarting(),
      })
    ) {
      st.stoppingAt = undefined;
    }
    /* 查询失败（机器繁忙 / PowerShell 超时）不是「外部实例」的证据：
     * 快照的 unverified 与详细版的 failed 都表示「没查到」不代表「没有」，
     * 这时回报「不是本应用启动的」只会把锅甩给用户（#5646）。 */
    if (stillUp !== null && (snap.unverified || lookupFailed || portLookupFailed)) {
      return {
        ok: false,
        detail:
          "进程表查询失败（机器繁忙或权限不足），无法定位 ComfyUI 进程；请稍后重试关闭，或在 ComfyUI 自己的终端手动关闭",
      };
    }
    if (stopDecision.kind !== "foreign-running") {
      markComfyNotRunningProven();
    }
    return stopDecision.kind === "foreign-running"
      ? {
          ok: false,
          detail:
            options.force === true
              ? comfyUiVerified
                ? localComfyUi
                  ? "已确认本机 ComfyUI 在运行，但无法定位监听进程 PID；可能是权限不足、反向代理或启动器拦截。请用系统进程管理器查看监听进程，或在 ComfyUI 自己的窗口/终端中关闭"
                  : "已确认 ComfyUI 在运行，但它不是本机地址；本应用不能从本机进程表强制关闭远端实例，也不会杀本地同端口进程"
                : "端口有应答但无法确认它是 ComfyUI（可能是其它程序占端口或状态接口异常）；未强制关闭，不会杀任意占端口进程"
              : "ComfyUI 在运行但本应用定位不到启动来源；普通关闭未命中。可点「强制关闭 ComfyUI」按监听端口再查一次，或在 ComfyUI 自己的窗口/终端中手动关闭",
        }
      : { ok: true, detail: "ComfyUI 未在运行" };
  }
  pid = stopDecision.pid;

  const kind = stopDecision.kindLabel;
  appendRuntimeLog(`[stop] 用户要求关闭 ComfyUI，目标：${kind}（pid=${pid}）`);
  // 回收整棵进程树（AGENTS 硬规则 3）：Windows taskkill /T /F，POSIX 杀进程组。
  // 平台判据集中在 kill-process-tree，这里不再自己摸 process.platform —— 旧实现
  // 的 POSIX 分支只单杀 leader，python 子进程会残留成孤儿锁端口（实测复现）。
  // detached 只在 `ps` 拿不到 PGID 时作兜底提示（见 kill-process-tree 的
  // planPosixKill）：POSIX 的组路径由 OS 回答的 PGID 决定，不靠这个布尔猜。
  // bound 是普通 spawn（false）；保活 / 接管场景本进程没有句柄 ⇒ undefined。
  /* 多实例（#5654）：除已定位的那个 PID 外，把所有匹配当前配置 main.py 的
   * 进程一并回收。bound / 快照定位到的 PID 也在同一集合里（Set 去重），
   * 避免只杀首条命中、另一个继续占着端口让界面卡在「已发送但仍在响应」。 */
  const matched = "error" in plan ? [] : await findPidsForMainPy(plan.mainPy);
  const targets = new Set<number>([pid, ...matched, ...portPids]);
  for (const target of targets) {
    const kill = await killProcessTree({
      pid: target,
      detached: st.childDetached === true,
      force: options.force === true,
    });
    appendRuntimeLog(`[stop] 回收进程树（pid=${target}）：${kill.via}`);
  }
  if (st.child === child) {
    st.child = undefined;
    st.childDetached = undefined;
  }
  // 给进程一点退出时间，再探测确认。每轮结果都收集起来，由纯函数给出结论
  // （«最后一轮是否仍可达» 即「关了没有」），避免把判据散在循环与收尾两处。
  const stopProbes: Array<string | null> = [];
  for (let i = 0; i < COMFY_STOP_PROBE.maxAttempts; i++) {
    await sleep(COMFY_STOP_PROBE.baseMs);
    const probe = await probeComfyUi(800);
    stopProbes.push(probe);
    if (probe === null) {
      break;
    }
  }
  const outcome = decideStopOutcome(stopProbes);
  // 进程树刚被改动过：快照必须失效，否则状态行会继续沿用关闭前的结论。
  resetComfyRuntimeSnapshot();
  resetComfyUiStatus();
  /* 告诉「运行态变化」那条通道：用户点了关闭。挂在 reset 之后 —— 顺序反了会
   * 让设置页收到通知后**立刻**重问，而它读到的仍是关闭前那份缓存（一次白问，
   * 而且答案还是旧的）。 */
  noteComfyStopRequested(outcome.ok);
  if (outcome.ok) {
    appendRuntimeLog("[stop] ComfyUI 已关闭");
    markComfyNotRunningProven();
    /* 非 bound（keepAlive / 接管场景）没有 `child.on("exit")` 会落退出行 ——
     * 这里补一条，让每一份启动日志都有自己的收尾（文件里读到的最后一行就是
     * 「为什么结束」）。 */
    if (!child) {
      appendRuntimeLog("■ ComfyUI 已手动关闭");
    }
    clearComfyStopping();
    return outcome;
  }
  appendRuntimeLog("[stop] 关闭命令已发送，但 ComfyUI 仍在响应");
  return outcome;
}

export async function ensureComfyUiReady(
  opts: {
    manual?: boolean;
    onLog?: (msg: string) => void;
    timeoutMs?: number | null;
  } = {},
): Promise<EnsureResult> {
  const note = (msg: string) => {
    logger.info(`[comfyui-lifecycle] ${msg}`);
    opts.onLog?.(msg);
    appendRuntimeLog(msg);
  };

  /* 对账上一次会话：应用/系统也一起没了时没有任何活着的进程能写日志，只能靠
   * 标记文件反推（见 COMFY_SESSION_MARK）。
   *
   * 注意位置：这步**必须在探测之后**——保活模式下「有开始没结束」是常态（正常
   * 关应用时 ComfyUI 故意留活、没人补 exited），只有知道「这次探到的实例还在
   * 不在」才能区分「保活移交」与「真没了」，否则每次重启都会误报一次（详见
   * describeStaleSession 的 comfyUp 参数）。 */

  // 用户明确要求拉起 → 状态快照必然过期（进程树即将变化），先失效，
  // 让紧随其后的状态查询看到启动后的新事实而不是旧结论。
  if (opts.manual === true) {
    resetComfyRuntimeSnapshot();
    resetComfyUiStatus();
    /* 用户重新点了启动 ⇒ 上一次「关闭」的意图作废。接管快路径不会走
     * launch*Mode 里那句 stopRequested=false，不清的话 watcher 会把这个实例
     * 之后的真实退出误记成「用户主动关闭」（#5646）。 */
    st.stopRequested = false;
    /* 用户明确要求拉起：运行态**从这一刻起**就在变，通知挂在 reset 之后才对
     * （与关闭那条同一条顺序约束：先失效、再通知，收到通知的人重问时吃不到旧缓存）。 */
    noteComfyStartRequested();
  }

  const host: LaunchHost = {
    appendRuntimeLog,
    beginRuntimeSession,
    /* `clearComfyStopping` / `st` 是宿主契约里「清关闭中标记」与「单飞锁 + 子进程
     * 句柄」两格 —— 拆出状态簿之后由本文件转交同一份实例（不是副本）。 */
    clearComfyStopping,
    localTimestamp,
    markSessionEnd: markComfySessionEnd,
    markSessionStart: markComfySessionStart,
    probeComfyUi,
    st,
  };
  const settings = getSettingsSync();

  // 快路径：已经在运行（探测可能有端口偏移，返回真实 base）
  const upBase = await probeComfyUi();
  warnStaleComfySession(note, upBase !== null);
  if (upBase !== null) {
    /* 接管：这个实例不是本次会话拉起的（上一会话的保活实例 / 外部启动），
     * `launchKeepAliveMode` 里的退出监督器不会为它启动。不补上的话，它之后真
     * 没了就只剩状态轮询里的「未运行」——原因一个字都没有，正是「保活莫名
     * 退出」的来源。幂等：反复轮询不会重挂。 */
    ensureKeepAliveWatchOnAdoption({ host, settings, note });
    return { ok: true, base: upBase, detail: "ComfyUI 已在运行" };
  }

  // 单飞：并发调用共享同一次启动。
  //
  // 检查与占锁之间**不许有 await**（ISSUE #3831）：startOnce 里的进程级快照探测
  // （getComfyRuntimeSnapshot）高负载时能到秒级，若照旧「先探测、后赋锁」，两个
  // 并发调用会在探测处先后让出、读到的 st.starting 都是 undefined，双双通过单飞
  // 检查并各自 spawn —— 两个 ComfyUI 竞争同一端口。所以这里只做检查；startOnce
  // 的函数体同步执行到第一个 await 才让出，而赋锁紧跟在调用之后 —— 占锁先于
  // 任何 await，窗口关闭。
  if (st.starting) {
    note("ComfyUI 正在启动中，等待就绪…");
    return st.starting;
  }
  const starting = startOnce(opts, host, settings, note, upBase);
  st.starting = starting;
  /* 落锁挂在这一侧（不放进 startOnce 的 finally）：无 await 的 async 函数整体
   * 同步执行，skip 判决那类「同步就返回」的路径，其 finally 会跑在调用方赋锁
   * **之前** —— 清掉之后赋值又把已完结的 promise 按回锁位，锁从此无人释放
   * （后续所有调用都拿到第一条的旧结果）。这里在赋值**之后**按 settlement 释放，
   * 并带身份判据：只清自己这一把，不误伤后来者的新锁。 */
  const release = () => {
    if (st.starting === starting) {
      st.starting = undefined;
    }
  };
  starting.then(release, release);
  return starting;
}

/**
 * 单飞锁保护下的启动体（ISSUE #3831）：闩锁 / 判决 / 探测 / 拉起全部收在这里。
 * 调用方（ensureComfyUiReady）在调用之后**同步**把返回的 promise 赋给
 * `st.starting`，并在其 settlement 时释放 —— 本函数体到第一个 await（快照探测）
 * 之前都是同步执行，所以占锁必然先于探测让出控制权。锁的取得与释放都归调用方：
 * 无 await 的 async 函数整体同步执行，「函数自带 finally 清锁」会跑在调用方赋锁
 * 之前，把锁清掉之后又被赋值按回锁位（实测卡死全部后续调用）。
 */

/** 判决表里「不拉起」的结论 → 对调用方的 EnsureResult；需要真正拉起时返回 null。 */
function skipResultForDecision(
  decision: ReturnType<typeof decideEnsureLaunch>,
  note: (msg: string) => void,
): EnsureResult | null {
  if (decision.kind === "already-up") {
    return { ok: true, base: decision.base, detail: "ComfyUI 已在运行" };
  }
  if (decision.kind === "skip-manual-stop") {
    note("ComfyUI 已被用户手动关闭，跳过自动启动");
    return {
      ok: false,
      base: null,
      detail:
        "ComfyUI 已被手动关闭，未自动开始启动——如需启动请到 设置 → 创作后端 点「启动 ComfyUI」",
    };
  }
  if (decision.kind === "skip-autostart-off") {
    return {
      ok: false,
      base: null,
      detail: "ComfyUI 未运行，且未开启自动启动（设置页可开启）",
    };
  }
  if (decision.kind === "skip-no-path") {
    return {
      ok: false,
      base: null,
      detail: "ComfyUI 未运行，且未配置安装路径——请到 设置 → 创作后端 填写 ComfyUI 路径",
    };
  }
  return null;
}

async function startOnce(
  opts: { manual?: boolean; timeoutMs?: number | null },
  host: LaunchHost,
  settings: ReturnType<typeof getSettingsSync>,
  note: (msg: string) => void,
  upBase: string | null,
): Promise<EnsureResult> {
  // 手动启动＝用户明确要求拉起：先清掉两把「自动路径先别动」闩锁，否则上次
  // 手动关闭 / 上次启动失败的小尾巴会把这次明确启动也拦住。
  if (opts.manual === true) {
    st.manualStop = false;
    clearComfyAutoStartFailure();
  }

  // 非手动来源在「上一次自动启动已明确失败」后不再自动重试（ISSUE #335）：
  // 路径没配好 / 环境缺依赖 / 保活进程拉起来就退这类失败，重试只会把同一段
  // 错误反复刷进队列与 runtime 日志，并不能自愈。原样回报上次的失败详情，
  // 让用户知道「为什么这次没重试」，并给出可行动的出口（手动启动 / 改配置 /
  // 重新开启自动启动都会清掉闩锁）。
  //
  // 放在判决表之前：这里要的是「原样回报上次的失败详情」，而判决表只认识
  // 「有没有闩锁」——把「上次失败因为保活进程已退出」这类可行动的原因换成
  // 一句泛泛的「未开启自动启动」，用户会对着错误的原因改设置。
  if (opts.manual !== true && st.autoStartFailed === true) {
    const last = st.autoStartFailureDetail ?? "未知原因";
    note(`上次自动启动已失败，跳过自动重试：${last}`);
    return { ok: false, base: null, detail: last };
  }

  /* 判决表（顺序即优先级）抽在 lifecycle-derive 的 decideEnsureLaunch 里：
   * 已在运行 → 手动启动优先于闩锁 → 自动来源遇闩锁让路（ISSUE #290）→
   * 未开自动启动 / 未配路径给可行动提示。这里只负责把事实喂进去、把结论
   * 翻成用户文案；「上次自动启动已失败」的闩锁在判决表之前单独拦下
   * （ISSUE #335，需要原样回报失败原因），故没有并入判决表。 */
  const decision = decideEnsureLaunch({
    upBase,
    manual: opts.manual === true,
    manualStop: st.manualStop === true,
    autoStart: !!settings.comfyuiAutoStart,
    /* 外部设置文件的防御：类型写了必有，但那份 JSON 可能来自旧版本应用。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据 / 历史行可能缺该字段，保留运行期防御守卫
    comfyuiPath: settings.comfyuiPath ?? "",
  });
  const skipped = skipResultForDecision(decision, note);
  if (skipped !== null) {
    return skipped;
  }
  /* 到这里才是「真的会拉起」：判决表摘掉 already-up / skip-* 后只剩「等已有
   * 实例就绪」与「按路径拉起」，共同点是事实确实在变。窗口落在这里，状态轮询
   * 才不会被空窗里的「什么都没探到」骗成「未运行」（ISSUE #442）。
   *
   * **位置是判据本身**（ISSUE #1899）：此前它在判决表之前，于是「未配路径 /
   * 未开自动启动 / 手动关闭过 / 上次失败」这些根本不打算拉起的分支也点亮了窗口
   * —— 用户看到「请填写 ComfyUI 路径」的同时屏幕上写着「正在启动…」。窗口的
   * 语义是「有启动在推进」，只有真会推进的两条路配得上它。 */
  markComfyStarting();
  /* HTTP 没探到 ≠ 没在跑：旧保活实例正忙（出图 / 事件循环饱和）时
   * /system_stats 那 1.5s 会超时，而上面的入口探测只认这一次 fetch。进程级
   * 快照不依赖 ComfyUI 的 HTTP 响应能力 —— 进程确实在跑就转「等待已有实例
   * 就绪」，不重复拉起。重复拉起的结局是：新进程绑端口失败秒退、就绪判定被
   * 占端口的旧实例应答冒领、退出横幅张冠李戴（实测现场）。
   * 手动启动路径刚失效过快照（上面 manual 分支），这里取到的是新事实。 */
  const existingRunning = (await getComfyRuntimeSnapshot()).running;
  if (existingRunning) {
    note("ComfyUI 进程已在运行但接口暂未响应，等待其就绪（不重复拉起）…");
  }
  const launch = existingRunning
    ? waitForExistingInstanceReady({
        host,
        settings,
        timeoutMs: opts.timeoutMs ?? null,
        note,
      })
    : runEnsureLaunch({
        host,
        settings,
        ...(opts.timeoutMs === undefined ? {} : { timeoutMs: opts.timeoutMs }),
        note,
      });

  const r = await launch;
  /* 自动启动失败后落闩锁：后续 WS 重连 / 状态轮询触发的自动启动不再重试，
   * 直到用户手动启动或重新开启自动启动（ISSUE #335）。只对「明确失败」落锁
   * （见 isTerminalAutoStartFailure）——「已经在运行」「未开启自动启动」这类
   * 结果不该把后续重试永久钉死。手动启动自己不算自动启动，不落锁。 */
  if (opts.manual !== true && !r.ok && isTerminalAutoStartFailure(r.detail)) {
    st.autoStartFailed = true;
    st.autoStartFailureDetail = r.detail;
  }
  /* 通知写在锁释放之前：收到通知的人会立刻重问状态，而 `starting` 取的是那里的
   * 瞬时值 —— 锁放开之后再通知，那一问可能刚好落在「锁没了、还没探到就绪」的
   * 空窗上（ISSUE #442 那条来回跳）。 */
  noteComfyLaunchSettled(r.ok);
  return r;
}

/**
 * 用系统默认浏览器打开运行中的 ComfyUI 网页界面。
 * 等价于桌面壳里 tauri-plugin-opener 的「拉起系统浏览器」效果，但走 Node
 * 服务端命令（start / open / xdg-open），不需要动 Rust、不需重编壳。
 * 返回 ok=false 时 detail 给出可行动的提示。
 */

export async function openComfyUi(): Promise<{ detail: string; ok: boolean }> {
  const base = await probeComfyUi(2000);
  if (base === null) {
    return {
      ok: false,
      detail: "ComfyUI 未在运行，请先点「启动 ComfyUI」再打开查看",
    };
  }
  const r = await openUrlInBrowser(base);
  if (r.ok) {
    return { ok: true, detail: `已用系统默认浏览器打开 ComfyUI（${base}）` };
  }
  return r;
}
