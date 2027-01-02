/**
 * 启动编排器的状态与门面：进程级初始化、日志上下文、各阶段薄包装与对外导出。
 * 主流程 `run` 在 `dev-launcher.mjs`，这里只提供它需要的长期状态与能力。
 */
import fs from "node:fs";
import path from "node:path";

import { resolveAppPort, resolveRepoRoot } from "./app-port.mjs";
import { writeAppServiceExit } from "./app-service-exit.mjs";
import { scriptArgs } from "./lib/cli.mjs";
import { applyPendingRestoreAtBoot } from "./db/db-backup-core.mjs";
import { spawnSchemaSync } from "./db/db-schema-state.mjs";
import { checkEnvFile, envInitHint } from "./devtools/env-preflight.mjs";
import { createLogSink, currentDirOf, runtimeStamp, runStamp } from "./launcher-core/log.mjs";
import {
  pruneRuns,
  patchRun,
  recordPid,
  recoverStaleCurrent,
  startRun,
} from "./launcher-core/run.mjs";
import { usesExplicitPort } from "./launcher-core/orchestrator.mjs";
import {
  READY_TIMEOUT_MS,
  describeReadyTimeout,
  waitForDevReady,
} from "./launcher-core/ready-wait.mjs";
// 服务端耗时细分（相关记录）：从 dev server 的 stdout 落盘文件里扫「Next 就绪 /
// 首页编译」标记，反推两段服务端耗时补进时间线（详见该模块注释）。
import { createServerTimingWatcher, makeFileTailReader } from "./launcher-core/server-timings.mjs";
// 启动耗时时间线：逐阶段 span 唯一实现，三处出口（启动页 / 日志分解行 / run.json）共用。
import { createLaunchTimeline, formatLaunchTimeline } from "./launcher-core/timeline.mjs";
// 「收尾定性」这一族（downstreamExitKind / readShellMarkers /
// describeDownstreamExit / runtimeExitRecord）判的是同一件事的四个侧面，收在
// launcher-core/downstream-exit.mjs（入口文件长度的约束，§12.6 R5 的姊妹档）。
// 主流程在这里 import 调用；**不再从本文件再导出**——调用方直接 import 那个
// 模块，少一层转发就少一处要同步的面（没有任何仓内调用方走本文件这道门）。
import { describeDownstreamExit, runtimeExitRecord } from "./launcher-core/downstream-exit.mjs";
import { isWindows } from "./launcher-core/shell.mjs";
import { resolveDevHandle } from "./platform/dev-handle.mjs";
import {
  concludeDownstreamExit,
  spawnDevServer as downstreamSpawnDevServer,
  spawnExecutorHost as downstreamSpawnExecutorHost,
  syncDependencies as downstreamSyncDependencies,
} from "./launcher-core/downstream.mjs";
import {
  appendRuntimeWarning as preflightAppendRuntimeWarning,
  reconcilePnpmVersion as preflightReconcilePnpmVersion,
  runToolchainGate as preflightRunToolchainGate,
} from "./launcher-core/preflight.mjs";
import {
  ensureSplashResource as shellOpsEnsureSplash,
  killShellFromPidFile as shellOpsKillShell,
  spawnShell as shellOpsSpawnShell,
} from "./launcher-core/shell-ops.mjs";
import { startShellStage } from "./launcher-core/shell-stage.mjs";
import { runStartupGates } from "./launcher-core/startup-gates.mjs";
import { bootDevServerStage } from "./launcher-core/dev-boot.mjs";
import {
  openBrowser as miscOpsOpenBrowser,
  parseArgs as miscOpsParseArgs,
  shutdown as miscOpsShutdown,
  wireSignalShutdown as miscOpsWireSignalShutdown,
} from "./launcher-core/misc-ops.mjs";
import {
  reapAll as portReapReapAll,
  reapProcessTree,
  reapStaleSession as portReapReapStale,
  reconcilePort as portReapReconcilePort,
  scanPorts,
  waitForPortsFree as portReapWaitForPortsFree,
} from "./launcher-core/port-reap.mjs";
import {
  listeningPidsOnPort as procsListeningPidsOnPort,
  ProbeUnavailableError,
} from "./launcher-core/procs.mjs";
// `COMFY_EXECUTOR` 判据的纯 Node 侧唯一定义（与 executor-host.mjs 共用，ADR §14 D5）
import { resolveExecutorMode } from "./launcher-core/executor-mode.mjs";
import { pruneTimestampedLogs, syncNextCache } from "./launcher-core/worktree.mjs";
import {
  createDevExitHealListener,
  createRuntimeRouteWatch,
  describeRuntimeHealCause,
  readGitHead,
} from "./launcher-core/runtime-heal.mjs";
import {
  claimSession,
  clearSession,
  isSessionOwnerAlive,
  readSession,
  touchHeartbeat,
  writeSession,
} from "./dev-launcher-session.mjs";

const ROOT = resolveRepoRoot();
// 下面这些是「编排用的纯函数」的实现去处（launcher-core/*）：这里**再导出**，
// 既让测试与其它调用方有一个稳定的门面（编排器就是这套能力的入口），也避免
// 调用方各自去 import 内部模块造成路径散布。
export { spawnInGroup, whichCommand } from "./launcher-core/shell.mjs";
export { orchestratePnpm, probePnpm, packageManagerVersion } from "./launcher-core/corepack.mjs";

/** 工具链门禁留下的 pnpm 修复提示（供启动页横幅 / 测试取值）。 */
/** 工具链门禁认定的 pnpm 修复提示（非 null 时会被记进启动页横幅）。
 *
 *  为什么要在模块里留一份：门禁跑在**弹壳之前**，那一刻启动页还不存在，
 *  无法把提示交出去；而这条提示恰恰是「服务起不来」现场里最该被看到的一句。
 *  落进 launch-status 的 stale_shell 通道（启动页已有的横幅），用户不必先去翻日志。 */
let lastPnpmTip = /** @type {string | null} */ (null);

/** @returns {string | null} */
export function pnpmToolchainTip() {
  return lastPnpmTip;
}
export {
  configFingerprint,
  syncNextCache,
  checkNodeModules,
  lockfileDrift,
  verifyInstall,
} from "./launcher-core/worktree.mjs";
export {
  waitForReady,
  classifyProbe,
  describeProbeState,
  latestPanelTranscript,
  readDiagnosticsTail,
  readTail,
  fileHasMarker,
  writeLaunchStatus,
} from "./launcher-core/orchestrator.mjs";
export { listeningPidsOnPort, pidBelongsToRoot, processCwd } from "./launcher-core/procs.mjs";

/** 心跳间隔：必须明显小于 dev-launcher-session 的孤儿判定阈值（30s），
 *  否则正常运行的 launcher 会被下一次启动误判成已死。 */
const HEARTBEAT_INTERVAL_MS = 5000;

// ── 日志：log/current/<分区>/（路径固定，退出时整目录归档到 runs/）──
// 顺序很重要：先 recoverStaleCurrent 收走上一次崩掉的残留，再 startRun 写新
// run.json —— 反过来的话，本次的 run.json 会被当成「残留」一起收走。
try {
  recoverStaleCurrent(ROOT);
} catch {
  /* 崩溃补做失败不该拦住启动（上一轮的现场留在原地，下次还有机会） */
}
const { runId } = startRun(ROOT, {
  args: scriptArgs(),
  mode: process.env["COMFYAPP_LAUNCH_MODE"] ?? "",
});
/** 本次运行的 runId：行前缀与跨进程传递都用它。 */
export const RUN_ID = runId;
/* 注意：这里**刻意不**清掉上一次的「应用服务为什么结束」记录（相关记录）。
 *
 * 直觉上「新服务起来了，旧结论该清掉」，但读取侧的时序恰好相反：探活走的是
 * 应用服务自己的 HTTP，服务不在时那条通道必然不通——界面只能在**服务恢复之后**
 * 才读得到这份记录，而那一刻如果已经被清掉，用户就永远看不到「刚才为什么断」。
 *
 * 陈旧记录不会造成误报：记录带着**结束那一次**的 runId，而本进程的 runId 由
 * `COMFYAPP_RUN_ID` 透传给 dev server（见下），界面据此判「这份结论说的是不是
 * 上一次运行」。判据在 `~/lib/shell/app-service-exit` 一处。 */
// 让被 spawn 的子进程（executor-host / standalone server）也带上同一个 runId ——
// 「grep runId 一把梭」要求所有通道都写这一列，靠各进程自己生成就散了。
process.env["COMFYAPP_RUN_ID"] = runId;
/* 协作活动流的来源标签（相关记录）：从既有 handle 取值链算出后注入应用级变量，
 * 不把 `COMFYAPP_DEV_HANDLE` 本身带进运行期 / 客户端。 */
process.env["COMFYAPP_ACTIVITY_SOURCE"] = resolveDevHandle({ root: ROOT, env: process.env }).name;

const launcherLogDir = currentDirOf("launcher", ROOT);
const nextjsLogDir = currentDirOf("nextjs", ROOT);
const currentLog = path.join(launcherLogDir, "dev-launcher.log");
const logSink = createLogSink(ROOT, {
  file: currentLog,
  runId,
  tag: "launcher",
});
// 供壳侧 get_launch_log 的 sentinel 机制定位本次运行日志（与 .ps1 版同文件）。
try {
  fs.writeFileSync(path.join(launcherLogDir, "dev-launcher-current.txt"), currentLog, "utf8");
} catch {
  /* 见 log 模块注释 */
}
const runTimestamp = runStamp();
/** `app-runtime` 通道本次启动那一份的名字戳 —— 与 {@link runTimestamp} 同一次
 *  取时刻（两个形态，不是两次实现），经 `COMFYAPP_LAUNCH_STAMP` 交给 dev server
 *  的写方，使「launcher 写的预检提醒」与「应用随后写的业务日志」落在同一份
 *  文件上（见 `appRuntimeLogFileName`）。 */
export const launchStamp = runtimeStamp();
process.env["COMFYAPP_LAUNCH_STAMP"] = launchStamp;
// 保留策略异步跑（启动路径上绝不能因为它变慢或挂住）；失败静默。
void pruneRuns(ROOT).catch(() => {});

/** 写一行日志（stdout + 本次运行日志双写）。 */
/**
 * @param {string} message
 * @param {"STEP" | "OK" | "WARN" | "ERROR" | "INFO"} [level]
 */
export function log(message, level = "INFO") {
  logSink.write(message, level);
}

/** 本次会话拉起的子进程（收尾时全部回收）。 */
/** @type {import("node:child_process").ChildProcess[]} */
const spawned = [];

// ── 预检 ────────────────────────────────────────────────────────────────────
// 实现搬到 `launcher-core/preflight.mjs`（相关记录 拆 R5 超限文件），这里只做
// **同名薄包装**：导出面一字不变，`shell-gate.mjs` 与各用例照旧。

/** 预检层的注入上下文（日志出口 / 启动戳 / pnpm 提示的落点）。 */
const preflightCtx = {
  log,
  stamp: launchStamp,
  setPnpmTip: (/** @type {string | null} */ tip) => {
    lastPnpmTip = tip;
  },
};

/** 工具链门禁（实现见 `launcher-core/preflight.mjs`）。
 * @param {string} [root] @returns {string | null} */
export function runToolchainGate(root = ROOT) {
  return preflightRunToolchainGate(preflightCtx, root);
}

/** pnpm 版本一致性（实现见 `launcher-core/preflight.mjs`）。
 * @param {string} [root] @returns {{ version: string, expected: string, tip: string | null } | null} */
export function reconcilePnpmVersion(root = ROOT) {
  return preflightReconcilePnpmVersion(preflightCtx, root);
}

/** 旧版桌面壳提醒（纯函数，实现见 `launcher-core/preflight.mjs`）。 */
export { shellStaleWarning } from "./launcher-core/preflight.mjs";

/** 把壳 / pnpm 提醒补录进 app-runtime 通道（实现见 `launcher-core/preflight.mjs`）。
 * @param {string} message @param {string} [root] */
export function appendRuntimeWarning(message, root = ROOT) {
  preflightAppendRuntimeWarning(preflightCtx, message, root);
}

// ── 端口 / 回收 ────────────────────────────────────────────────────────────
// 实现搬到 `launcher-core/port-reap.mjs`（相关记录 拆 R5 超限文件），这里只
// 做**同名薄包装**。需要模块状态的三个函数把 `log` / `spawned` / `root` 注入进去。
//
// `reapProcessTree` 是纯转发（转 kill-process-tree.ts），无状态 —— 但它是
// 桌面壳层与收尾路径共用的**唯一整树回收出口**，所以仍从本文件导出（薄包装在
// 下方 `shellOpsCtx` 里也引用它，同一份实现、不抄第二遍）。

export { reapProcessTree, scanPorts, portReapWaitForPortsFree as waitForPortsFree };

/** 回收层的注入上下文（与桌面壳层同源的三样状态 / 能力）。 */
const portReapCtx = {
  log,
  spawned,
  root: ROOT,
};

/** 回收本次会话拉起的整棵进程树（实现见 `launcher-core/port-reap.mjs`）。 */
export async function reapAll() {
  return portReapReapAll(portReapCtx);
}

/** 回收上一次运行遗留的进程树（实现见 `launcher-core/port-reap.mjs`）。 */
/** @param {string} [root] @returns {Promise<number[] | null>} */
export async function reapStaleSession(root = ROOT) {
  return portReapReapStale(root);
}

export { processCommandLine, isAppDevServerCmdline } from "./launcher-core/port-reap.mjs";
export { reportPortCollision } from "./launcher-core/port-collision.mjs";
/** 端口归属与残留回收（实现见 `launcher-core/port-reap.mjs`）。
 * @param {number} port @param {string} [root]
 * @param {{ explicit?: boolean }} [options] @returns {Promise<import("./launcher-core/port-reap.mjs").ReconcilePortResult>} */
export async function reconcilePort(port, root = ROOT, options = {}) {
  return portReapReconcilePort(portReapCtx, port, root, options);
}

// ── 桌面壳 ──────────────────────────────────────────────────────────────────
// 实现搬到 `launcher-core/shell-ops.mjs`（相关记录 拆 R5 超限文件），这里只
// 做**同名薄包装**：导出面一字不变，`shell-gate.mjs` / `doc-facts.cjs` 与用例照旧。
// 需要模块状态的三个函数把 `log` / `spawned` / `reapProcessTree` 注入进去 ——
// 那三样住在主文件里（日志出口、子进程账本、整树回收）。

export { defaultShellExe } from "./launcher-core/shell-ops.mjs";

/** 注入上下文：模块级状态与能力的唯一出口（见上方说明）。 */
const shellOpsCtx = {
  log,
  spawned,
  reapProcessTree,
};

/** 确保 Tauri 启动页资源就位（实现见 `launcher-core/shell-ops.mjs`）。
 * @param {string} [root] */
export function ensureSplashResource(root = ROOT) {
  return shellOpsEnsureSplash(shellOpsCtx, root);
}

/** 拉起预编译壳并把 PID 落盘（实现见 `launcher-core/shell-ops.mjs`）。
 * @param {string} shellExe @param {number} port
 * @param {{ root?: string, foreground?: string | null }} [options] */
export function spawnShell(shellExe, port, options = {}) {
  return shellOpsSpawnShell(shellOpsCtx, shellExe, port, options);
}

/** 清掉上一轮留下的壳 PID 文件（纯文件操作，实现见 shell-ops.mjs）。 */
export { resetShellPidFile } from "./launcher-core/shell-ops.mjs";

/** 按 PID 文件兜底回收壳（实现见 `launcher-core/shell-ops.mjs`）。 */
/** @param {string} [root] @returns {Promise<boolean>} */
export async function killShellFromPidFile(root = ROOT) {
  return shellOpsKillShell(shellOpsCtx, root);
}

// ── 打开浏览器 / 收尾 ─────────────────────────────────────────────────────────
// 实现搬到 `launcher-core/misc-ops.mjs`（相关记录 拆 R5 超限文件），这里只做
// **同名薄包装**，导出面不变。

/** 杂项编排的注入上下文。 */
const miscOpsCtx = {
  log,
  reapAll,
  root: ROOT,
};

/** 打开浏览器（实现见 `launcher-core/misc-ops.mjs`）。 */
/** @param {string} url */
export function openBrowser(url) {
  miscOpsOpenBrowser(miscOpsCtx, url);
}

/** 优雅中断：回收整树 → 归档 → 退出（实现见 `launcher-core/misc-ops.mjs`）。 */
/** @param {number} code */
export async function shutdown(code) {
  return miscOpsShutdown(miscOpsCtx, code);
}

// ── 依赖与 lockfile 对齐（启动前的补装）─────────────────────────────────────
// 实现搬到 `launcher-core/downstream.mjs`（相关记录 拆 R5 超限文件），这里只做
// **同名薄包装**。`syncDependencies` 被 `tests/dev-launcher-dependency-sync.test.ts`
// 直接 import，签名（root, deps）保持不变。

/** 注入上下文：日志出口、子进程账本、检出根、收尾入口（都在本文件里）。 */
const downstreamCtx = {
  log,
  spawned,
  root: ROOT,
  shutdown,
  runId: RUN_ID,
  runTimestamp,
};

/** 补装依赖（实现见 `launcher-core/downstream.mjs`）。
 * @param {string} root
 * @param {{ status?: ((phase: string, progress: number, message: string, extra?: object) => void) | null, staleShell?: string | null }} [deps] */
export async function syncDependencies(root, deps = {}) {
  return downstreamSyncDependencies(downstreamCtx, root, deps);
}

/** 起 dev server（实现见 `launcher-core/downstream.mjs`）。
 * @param {{port: number, host: string, outFile: string, errFile: string, extraEnv?: Record<string, string>}} opts */
export function spawnDevServer(opts) {
  return downstreamSpawnDevServer(downstreamCtx, opts);
}

/** 拉起 executor host（实现见 `launcher-core/downstream.mjs`）。 */
export function spawnExecutorHost() {
  return downstreamSpawnExecutorHost(downstreamCtx);
}

// ── 主流程 ──────────────────────────────────────────────────────────────────

/** 解析命令行参数（实现见 `launcher-core/misc-ops.mjs`）。 */
/** @param {string[]} argv */
export function parseArgs(argv) {
  return miscOpsParseArgs(argv);
}

/** 心跳定时器的引用遮蔽（避免被 tree-shaking 式的误读当成未使用）。 */
/** @param {NodeJS.Timeout} timer */
function clearIntervalGuard(timer) {
  if (process.env["COMFYAPP_LAUNCHER_NO_HEARTBEAT"] === "1") {
    clearInterval(timer);
  }
}

/**
 * 创建只重启 dev 子进程的函数（保住壳）：回收整棵子树 → 等端口释放 → 清 .next →
 * 带重启原因重新拉起 → 重新武装退出监听 → 刷新会话锚点。
 * @param {{
 *   getDev: () => import("node:child_process").ChildProcess,
 *   setDev: (dev: import("node:child_process").ChildProcess) => void,
 *   detachDevWatch: () => void,
 *   watchDevChild: (child: import("node:child_process").ChildProcess) => void,
 *   port: number,
 *   host: string,
 *   mode: string,
 *   nextOut: string,
 *   nextErr: string,
 *   startedAt: number,
 * }} ctx
 */
export function createDevRestarter(ctx) {
  /** @param {string} reason @param {string | null} [detail] */
  return async function restartDevForReason(reason, detail = null) {
    ctx.detachDevWatch();
    const oldDev = ctx.getDev();
    if (oldDev.pid) {
      try {
        await reapProcessTree({
          pid: oldDev.pid,
          detached: !isWindows(),
          force: true,
        });
      } catch (error) {
        log(
          `回收旧 dev 子树失败：${error instanceof Error ? error.message : String(error)}`,
          "WARN",
        );
      }
    }
    /* 回收之后先等端口释放，再清缓存（旧进程没死透时 rm -rf .next 会 EBUSY，
     * 一次自愈重启不该被打成启动失败）。 */
    await portReapWaitForPortsFree(procsListeningPidsOnPort, [ctx.port], { log });
    try {
      syncNextCache(ROOT, { FORCE_CLEAN: "1" });
    } catch (error) {
      log(
        `清空 .next 失败（${error instanceof Error ? error.message : String(error)}）——带现有缓存继续拉起；若自愈未生效请重启应用`,
        "ERROR",
      );
    }
    /** @type {Record<string, string>} */
    const extraEnv = { COMFYAPP_RESTART_REASON: reason };
    if (detail) {
      extraEnv["COMFYAPP_RESTART_DETAIL"] = detail;
    }
    const nextDev = spawnDevServer({
      port: ctx.port,
      host: ctx.host,
      outFile: ctx.nextOut,
      errFile: ctx.nextErr,
      extraEnv,
    });
    ctx.setDev(nextDev);
    ctx.watchDevChild(nextDev);
    writeSession(ROOT, {
      launcher_pid: process.pid,
      child_pids: spawned.map((c) => c.pid).filter((pid) => typeof pid === "number"),
      app_port: ctx.port,
      mode: ctx.mode,
      started_at: new Date(ctx.startedAt).toISOString(),
    });
  };
}

export {
  ROOT,
  HEARTBEAT_INTERVAL_MS,
  nextjsLogDir,
  runTimestamp,
  spawned,
  downstreamCtx,
  clearIntervalGuard,
  resolveAppPort,
  writeAppServiceExit,
  applyPendingRestoreAtBoot,
  spawnSchemaSync,
  checkEnvFile,
  envInitHint,
  currentDirOf,
  patchRun,
  recordPid,
  usesExplicitPort,
  READY_TIMEOUT_MS,
  describeReadyTimeout,
  waitForDevReady,
  createServerTimingWatcher,
  makeFileTailReader,
  createLaunchTimeline,
  formatLaunchTimeline,
  describeDownstreamExit,
  runtimeExitRecord,
  isWindows,
  concludeDownstreamExit,
  startShellStage,
  runStartupGates,
  bootDevServerStage,
  miscOpsWireSignalShutdown,
  portReapWaitForPortsFree,
  procsListeningPidsOnPort,
  ProbeUnavailableError,
  resolveExecutorMode,
  pruneTimestampedLogs,
  createDevExitHealListener,
  createRuntimeRouteWatch,
  describeRuntimeHealCause,
  readGitHead,
  claimSession,
  clearSession,
  isSessionOwnerAlive,
  readSession,
  touchHeartbeat,
  writeSession,
};

// 信号处理：任何中断都要先回收整棵进程树再退出（硬规则 3）。
miscOpsWireSignalShutdown({
  onSignal: (/** @type {string} */ signal) => {
    log(`收到 ${signal}：回收子进程树后退出`, "WARN");
    void shutdown(signal === "SIGINT" ? 130 : 143);
  },
});
