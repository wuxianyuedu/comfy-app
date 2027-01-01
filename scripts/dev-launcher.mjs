#!/usr/bin/env node
// 启动编排器 —— **全平台唯一实现**（`pnpm dev` / 双击链路 / `pnpm tauri dev`
// 都走这里，见 docs/standards/launch-and-build.md §3）。
// 为什么是唯一实现：
//   · 同一件「启动一个能用的开发环境」此前有两套编排（Windows 的 .ps1 与
//     POSIX 的 .mjs）。两套各自演进 → 平台间行为不一致，且只能靠「记得同步
//     另一侧」维持，而漏同步是静默的（`dev` 一侧长期没走端口契约就是这么来的）。
//   · 编排的 90% 是平台无关的（预检 / 端口 / 缓存 / 就绪 / 日志 / 会话锚点），
//     Windows 特有的只有**进程机制**（回收走 taskkill）与**入口形态**
//     （双击 .ps1 / 启动器 exe）。前者收在 src/lib/process/kill-process-tree.ts，
//     后者收在平台判据模块（scripts/launcher-core/*），本文件不再摸平台。
// 职责（与 .ps1 版逐项对齐，两侧同契约同产物）：
//   预检（.env / 工具链 / node_modules / pnpm 版本）→ 端口（app-port.mjs 单一
//   事实源）→ .next 缓存指纹 → 拉起 dev server（自建进程组）→ 可选拉起桌面壳
//   → 等就绪 → 进度快照 run/launch-status.json → 任一子进程退出即整树回收。
//
// 用法：
//   直接 node 调用时传参形如：--mode web|tauri|prebuilt、--no-open
//   --shell-exe <app.exe> 则用于由启动器指定桌面壳
//   直跑等价于 web 模式（前台：Ctrl-C 收尾并回收整棵进程树）。
//
// 环境变量开关（与 .ps1 版同名同义）：SKIP_CLEAN / FORCE_CLEAN / NO_OPEN /
// COMFYAPP_FOREGROUND / COMFYAPP_PREBUILT_SHELL。

import path from "node:path";

import {
  ROOT,
  HEARTBEAT_INTERVAL_MS,
  RUN_ID,
  nextjsLogDir,
  runTimestamp,
  log,
  spawned,
  runToolchainGate,
  reconcilePnpmVersion,
  appendRuntimeWarning,
  reapAll,
  reapStaleSession,
  reconcilePort,
  reportPortCollision,
  ensureSplashResource,
  spawnShell,
  openBrowser,
  shutdown,
  downstreamCtx,
  syncDependencies,
  spawnDevServer,
  spawnExecutorHost,
  parseArgs,
  clearIntervalGuard,
  createDevRestarter,
  resolveAppPort,
  writeAppServiceExit,
  applyPendingRestoreAtBoot,
  spawnSchemaSync,
  checkEnvFile,
  envInitHint,
  currentDirOf,
  patchRun,
  recordPid,
  classifyProbe,
  usesExplicitPort,
  writeLaunchStatus,
  READY_TIMEOUT_MS,
  describeReadyTimeout,
  waitForDevReady,
  createServerTimingWatcher,
  makeFileTailReader,
  createLaunchTimeline,
  formatLaunchTimeline,
  describeDownstreamExit,
  runtimeExitRecord,
  concludeDownstreamExit,
  shellStaleWarning,
  defaultShellExe,
  resetShellPidFile,
  startShellStage,
  runStartupGates,
  bootDevServerStage,
  portReapWaitForPortsFree,
  procsListeningPidsOnPort,
  ProbeUnavailableError,
  resolveExecutorMode,
  pruneTimestampedLogs,
  syncNextCache,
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
} from "./dev-launcher-facade.mjs";

export * from "./dev-launcher-facade.mjs";
import { scriptArgs } from "./lib/cli.mjs";
import { writeStdout } from "./lib/gate.mjs";
/**
 * 主流程：回收孤儿 → 预检 → 端口 → 缓存 → 起服务 →（可选）起壳 → 等就绪 → 常驻。
 * @param {string[]} [argv] @returns {Promise<number>} 退出码（0 正常，非 0 已打印可行动作）
 */
export async function run(argv = scriptArgs()) {
  const args = parseArgs(argv);
  const startedAt = Date.now();
  /** 启动耗时时间线（ISSUE #4185）：与 startedAt 同一刻起算，偏移口径一致。 */
  const timeline = createLaunchTimeline(startedAt);
  /* 归因用的「起点」：启动那一刻的 HEAD。只存内存、只为通知文案服务 —— 运行期
   * 自愈时拿它比一次 `git diff`（懒归因，见 launcher-core/runtime-heal.mjs）。
   * git 不可用 / 非检出 → null（文案退化为「无法归因」，自愈照常）。 */
  const headAtBoot = readGitHead(ROOT);
  const explicitPort = Number.parseInt(args.port ?? "", 10);
  const portOrNull = Number.isInteger(explicitPort) && explicitPort > 0 ? explicitPort : null;
  let currentPort = portOrNull;
  /** 进度快照 + 提醒字段（一次运行内共享）。 */
  /**
   * 写一次进度快照。
   * @param {string} phase 当前阶段名
   * @param {number} progress 进度百分比
   * @param {string} message 给用户看的说明
   *  @param {Partial<import("./launcher-core/orchestrator.mjs").LaunchStatusPayload>} [extra] 附加上报字段
   */
  const status = (phase, progress, message, extra = {}) =>
    writeLaunchStatus(ROOT, {
      phase,
      progress,
      message,
      appPort: portOrNull ?? currentPort,
      startedAt,
      timings: timeline.snapshot(),
      ...extra,
    });
  /** 逐阶段耗时落两处：dev-launcher.log 一行 + run.json 的 `timings` 字段。
   *  成功 / 超时 / 失败路径都调 —— 「时间花在哪」恰恰最常在没走完的路上被问起。
   *  run.json 由 patchRun 合并写入，随后随运行包归档进 log/runs/，跨运行可比。 */
  const reportTimeline = () => {
    const spans = timeline.snapshot();
    if (spans.length === 0) {
      return;
    }
    log(formatLaunchTimeline(spans), "INFO");
    patchRun(ROOT, { timings: spans });
  };
  // 0~2) 预检桥段（孤儿回收 → 环境/工具链门禁 → 依赖对齐 → 备份恢复 → 端口）
  // 实现见 `launcher-core/startup-gates.mjs`（ISSUE #1811 拆 R5 超限文件）；
  // 那一段的**内部顺序是契约**（回收在起进程前、换库在开库前），见模块注释。
  const gated = await runStartupGates(
    {
      log,
      root: ROOT,
      status,
      timeline,
      reapStaleSession,
      claimSession,
      isSessionOwnerAlive,
      clearSession,
      readSession,
      checkEnvFile,
      envInitHint,
      runToolchainGate,
      syncDependencies,
      applyPendingRestoreAtBoot,
      resolveAppPort,
    },
    { portOrNull, mode: args.mode },
  );
  if (!gated.ok) {
    log(gated.error.message, "ERROR");
    reportTimeline();
    status("error", 1, gated.error.statusMessage, {
      error: true,
      ...(gated.error.staleShell ? { staleShell: gated.error.staleShell } : {}),
    });
    return 1;
  }
  const port = gated.port;
  currentPort = port;
  /* 占坑后续拍（#4413）：占坑那一刻的心跳要撑到起服务之后的常驻 interval，中间
   * 夹着端口回收（逐 PID 验活）与 portsFree 等待，加起来可逼近 30s 阈值 —— 心跳
   * 一陈旧，并发互斥（ISSUE #4345）会把「启动中的编排器」当成死了的，第二个
   * 实例照样进来互抢。这里补一拍；清缓存那段由 dev-boot 桥段自己续拍。 */
  touchHeartbeat(ROOT);
  // 3) 桌面壳（prebuilt 模式最先拉起：用户双击后第一件事是看见窗口）
  // 这一段在 `launcher-core/shell-stage.mjs`（ISSUE #1811 拆 R5 超限文件）；
  // 主文件只把壳层动作与日志出口注进去，并接「找不到壳」这个提前返回。
  /** @type {import("node:child_process").ChildProcess | null} */
  let shell = null;
  let staleShell = null;
  if (args.mode === "prebuilt") {
    const staged = startShellStage(
      {
        log,
        root: ROOT,
        timeline,
        appendRuntimeWarning,
        defaultShellExe,
        ensureSplashResource,
        spawnShell,
        resetShellPidFile,
        shellStaleWarning,
      },
      {
        mode: args.mode,
        shellExe: args.shellExe,
        coldStart: args.coldStart,
        port,
      },
    );
    if (!staged.ok) {
      log(staged.error, "ERROR");
      status("error", 1, staged.error, { error: true });
      return 1;
    }
    shell = staged.shell;
    staleShell = staged.staleShell;
    status("port-check", 0.05, "桌面壳已启动，正在检查端口占用…", {
      staleShell,
    });
  }

  // 4) 端口归属：只回收自己的残留（§1.4）。`explicit` 由 `portOrNull` 决定——
  // 编排器一律显式把端口传给 dev server（Next 不认 COMFYAPP_PORT），因此显式
  // 口上的本仓库应用服务只可能是残留；缺省解析链上则一律不碰（见 reconcilePort）。
  //
  // **这一步不能因为「壳已查过」而跳过**（ISSUE #1687 的「同一次启动只问一次」前提
  // 只在「本次启动无历史残留」时成立）。壳的单实例判据（`another_instance_running`
  // 的命名互斥量，见 `shell_launch.rs`）只认「有没有别的壳在跑」，**从不碰端口**——
  // 它看不到「上一次启动残留的 dev server 还占着 3790」这种互斥量早已释放、只剩孤儿
  // 进程的情况（§1.7）。`reconcilePort` 才是回收本检出端口残留的**唯一入口**：跳过它，
  // 新 dev server 会撞 `EADDRINUSE` 立刻退出，编排器随之 `await [dev]` 解析为 1 整体退出
  // （一次双击起不来的典型现场：两个窗口没了，应用也起不来）。残留是**上一次**启动的，
  // 不在这一次启动的单一实例假设里，因此端口族回收必须每次都跑。
  let portCheck;
  timeline.begin("port-reclaim", "端口残留回收");
  try {
    portCheck = await reconcilePort(port, ROOT, {
      explicit: usesExplicitPort(portOrNull),
    });
    timeline.end("port-reclaim");
  } catch (error) {
    timeline.end("port-reclaim");
    /* 端口 / 进程探测没跑起来：不是「端口空闲」，也不是「被别人占着」。
     * 这一格**没有结论**，不许继续起服务（会撞残留 / EADDRINUSE），
     * 也不许被最外层泛化成「启动编排异常」而不给可行动作（§13.6.3）。 */
    if (error instanceof ProbeUnavailableError) {
      const reason = error.message;
      log(`端口归属判据没量到：${reason}`, "ERROR");
      reportTimeline();
      status("error", 1, "端口归属判据没量到，未继续启动", { error: true, staleShell: reason });
      return 1;
    }
    throw error;
  }
  log(`端口检查：${portCheck.summary}`, "OK");
  if (portCheck.blocked) {
    return reportPortCollision(portCheck.blocked, { log, status, reportTimeline });
  }
  /* #4333：回收派发与「清缓存 / 起服务」之间补一个**有界同步点** —— 旧进程
   * 没死透时清 .next 会 EBUSY、旧 server 还占口会让新 Next 顺延 +1（就绪探测
   * 只探原端口 → 180 秒假超时）。 */
  await portReapWaitForPortsFree(procsListeningPidsOnPort, [port], { log });
  status("port-ready", 0.12, "端口已就绪，处理编译缓存…", { staleShell });

  // 5~8) 起服务桥段（缓存策略 → dev server → 执行器宿主 → 会话锚点 → 后台 schema）
  // 实现见 `launcher-core/dev-boot.mjs`（ISSUE #1811 拆 R5 超限文件）。
  // 心跳定时器留在这一层：它的句柄要传给两个下游出口（下游退出 / 常驻结束），
  // 挪进阶段模块就得把句柄再透出来一次 —— 那不是拆分，是搬运所有权。
  const booted = bootDevServerStage(
    {
      log,
      root: ROOT,
      status,
      timeline,
      spawned,
      spawnedChildren: () => spawned,
      appendRuntimeWarning,
      syncNextCache,
      reconcilePnpmVersion,
      currentDirOf,
      pruneTimestampedLogs,
      spawnDevServer,
      recordPid,
      spawnExecutorHost,
      resolveExecutorMode,
      writeSession,
      touchHeartbeat,
      spawnSchemaSync,
    },
    {
      port,
      host: args.host,
      mode: args.mode,
      staleShell,
      runTimestamp,
      startedAt,
    },
  );
  let dev = booted.dev;
  const nextOut = booted.nextOut;
  const nextErr = booted.nextErr;
  staleShell = booted.staleShell;
  const heartbeat = setInterval(() => {
    touchHeartbeat(ROOT);
  }, HEARTBEAT_INTERVAL_MS);
  clearIntervalGuard(heartbeat);
  // 9) 等就绪（dev server 先退出则立刻定性；检测到路由表 404 则自愈一次）
  // 循环本体在 `launcher-core/ready-wait.mjs`（ISSUE #1811 拆 R5 超限文件，
  // §3.3 已随本刀列为实现去处）；这里只接两个出口。
  log(`等待服务就绪（http://${args.host}:${port}）…`, "STEP");
  status("dev-server-starting", 0.3, "本地服务已启动，等待就绪…", {
    staleShell,
  });
  const devExited = () => dev.exitCode !== null || dev.signalCode !== null;

  /* 常驻退出监听的接线：`dev` 会被轻量重启**换成新对象**，因此监听器必须跟着
   * 换 —— 否则「重启后 dev 崩了」不会被收尾。旧对象被我们主动回收时先摘掉监听，
   * 不然「自己回收自己」会当场被当成意外退出，把整棵进程树一起收走。 */
  /** @type {{ child: import("node:child_process").ChildProcess,
   *           listener: (code: number | null) => Promise<void> } | null} */
  let devWatch = null;
  /** 常驻收尾的解析器（step 11 填进来；dev 退出时由 watchDevChild 的监听器调它）。 */
  /** @type {((end: { who: string, code: number }) => void) | null} */
  let resolveLaunchEnd = null;
  const restartDevForReason = createDevRestarter({
    getDev: () => dev,
    setDev: (nextDev) => {
      dev = nextDev;
    },
    detachDevWatch,
    watchDevChild,
    port,
    host: args.host,
    mode: args.mode,
    nextOut,
    nextErr,
    startedAt,
  });
  const devExitHealListener = createDevExitHealListener({
    log,
    mode: args.mode,
    restart: (detail) => restartDevForReason("dev-exit-heal", detail),
    endLaunch: (code) => resolveLaunchEnd?.({ who: "dev", code: code ?? 0 }),
    hasEndLaunch: () => resolveLaunchEnd !== null,
  });
  /** 把「dev 退出」接到常驻收尾的解析器上（每次换 dev 都要重新接一次）。
   * @param {import("node:child_process").ChildProcess} child */
  function watchDevChild(child) {
    if (devWatch) {
      devWatch.child.off("exit", devWatch.listener);
    }
    const listener = devExitHealListener;
    devWatch = { child, listener };
    child.once("exit", listener);
  }

  /** 摘掉旧 dev 的退出监听（回收它**之前**调，避免把「主动重启」判成意外退出）。 */
  function detachDevWatch() {
    if (devWatch) {
      devWatch.child.off("exit", devWatch.listener);
      devWatch = null;
    }
  }

  /* 就绪等待的拆分显示（ISSUE #4577）：span 在 waitForDevReady 内部记——
   * 「等待端口应答」（进程未监听）与「等待健康检查」（/api/health 首次按需
   * 编译、建表 503 等待、陈旧路由 404 重试、轮询间隔）两段，取代原来的
   * 「等待服务就绪」整格黑盒；时间线与启动页据此分开显示。 */
  const waited = await waitForDevReady(
    {
      log,
      status,
      devExited,
      timeline,
      respawnDev: async (reason) => {
        /* 启动就绪期的自愈不带归因（headAtBoot 刚记下、此刻 diff 必为空）：这句
         * 「为什么」由既有文案给出，无需多跑一次 git。 */
        await restartDevForReason(reason, null);
        log(`dev server 已重启（PID ${dev.pid}）`, "OK");
      },
    },
    {
      port,
      host: args.host,
      staleShell,
      nextOut,
      nextErr,
      panelDir: nextjsLogDir,
      startedAt,
    },
  );

  if (devExited()) {
    reportTimeline();
    return await concludeDownstreamExit(downstreamCtx, {
      dev,
      shell,
      heartbeat,
      staleShell,
      // 本次运行**自己起的**日志文件，不按名字重找（见函数注释）。
      stdoutFile: nextOut,
      stderrFile: nextErr,
      port: currentPort,
    });
  }
  if (!waited.ready) {
    const verdict = describeReadyTimeout({
      lastProbeState: waited.lastProbeState,
      recovered: waited.recovered,
      tail: waited.tail ?? "(无输出)",
      timeoutMs: READY_TIMEOUT_MS,
    });
    log(verdict.log, verdict.level);
    reportTimeline();
    status("error", 1, verdict.statusMessage, { error: true, staleShell });
    await shutdown(1);
  }
  log(`服务已就绪：http://${args.host}:${port}`, "OK");
  /* 启动耗时分解（ISSUE #4137 三段行 → #4185 逐阶段化）：预检（工具链/依赖/备份）、
   * 端口与缓存、dev server 拉起、等待就绪各成一段；读数由 timeline 统一给出，
   * 三处出口同源（启动页耗时条 / 这行日志 / run.json 归档）。
   * 「哪一段变慢了」要在每一次启动的日志里直接可读，而不是让排查的人对着
   * 行首时间戳手工做减法；秒数带出处，后续优化才有可比的基线。 */
  reportTimeline();
  status("dev-server-ready", 0.9, "本地服务已就绪", {
    ready: true,
    staleShell,
  });
  /* 服务端耗时细分（#4365）：「等待服务就绪」此前是一段黑盒——Next 进程
   * 启动、健康探针编译各占多少没有读数。dev server 的 stdout 落盘文件由
   * 编排器持有，这里按增量扫描其中的标记，把「服务进程启动 / 首页编译」
   * 反推进时间线（分解行、启动页耗时条与应用内卡片随即可见）。 */
  createServerTimingWatcher({
    timeline,
    refreshStatus: () =>
      status("dev-server-ready", 0.9, "本地服务已就绪", {
        ready: true,
        staleShell,
      }),
    readNew: makeFileTailReader(nextOut),
    now: () => Date.now(),
    startedAt,
    devExited,
  }).start();

  // 9.5) 运行期自愈：常驻探测「接口层是不是整体 404」。
  //
  // **症状驱动，不看代码**：与 HMR 零重叠 —— HMR 已吸收的 pull 下 `/api/health`
  // 仍是 200，探测毫不知情、零动作；真坏了（页面 200 而 `/api/health` 404）才
  // 轻量重启 dev server。归因（为什么改坏）在这一刻才懒跑一次 git（见 runtime-heal.mjs），
  // 拿不到就退化为「无法归因」，不影响自愈。`armedInitially` 为真：本行只在就绪
  // 之后才走到。
  const runtimeWatch = createRuntimeRouteWatch({
    log,
    armedInitially: true,
    probeHealth: () => classifyProbe({ port, host: args.host }),
    probeRoot: async () => (await classifyProbe({ port, host: args.host, path: "/" })) === "ready",
    onHeal: async () => {
      const detail = describeRuntimeHealCause(ROOT, headAtBoot);
      log(`陈旧路由表自愈归因：${detail ?? "（无法归因）"}`, detail ? "INFO" : "WARN");
      await restartDevForReason("route-404-heal", detail);
      log(`dev server 已重启（PID ${dev.pid}）`, "OK");
    },
  });

  // 10) 打开浏览器（仅纯 Web 模式；桌面模式界面就是壳窗口）
  if (args.open && process.env["NO_OPEN"] !== "1" && args.mode === "web") {
    openBrowser(`http://localhost:${port}`);
  }

  // 11) 常驻：任一子进程退出即收尾（与 .ps1 的「等任一退出」同语义）。
  //
  // **要记住是谁退出的**：写侧只在「dev 先走」时才有一件事可做（见下），而
  // 「等任一退出」这个语义本身不回答是谁。
  const ended = await new Promise((resolve) => {
    /* dev 的监听由 watchDevChild 接（它随每次轻量重启重新武装）；这里只把解析器
     * 交出去 + 接壳退出这条边。**signal 不在这里 resolve**（#4409）：它一律走
     * 模块级处理器的「回收后退出」单出口，本 promise 只服务「谁先正常退出」。 */
    resolveLaunchEnd = resolve;
    shell?.once("exit", (code) => {
      resolve({ who: "shell", code: code ?? 0 });
    });
    watchDevChild(dev);
  });
  runtimeWatch.stop();
  clearInterval(heartbeat);
  /* 运行期退出的落盘（ISSUE #1692 的第二半）。判据与措辞在
   * {@link runtimeExitRecord}（可单测），这里只负责把它写下去。 */
  const record = runtimeExitRecord({
    who: ended.who,
    devCode: dev.exitCode,
    devSignal: dev.signalCode,
    port: currentPort,
    runId: RUN_ID,
  });
  if (record) {
    writeAppServiceExit(ROOT, record);
    log("dev server 已退出：结束原因已记进 run/app-service-exit.json（界面恢复后会读它）", "WARN");
    log(
      describeDownstreamExit("dev-server", {
        devCode: dev.exitCode,
        shellCode: shell?.exitCode ?? null,
        shellPid: shell?.pid,
        stderrFile: nextErr,
        stdoutFile: nextOut,
      }),
      "ERROR",
    );
  }
  if (args.mode === "prebuilt") {
    log("桌面壳或 dev server 已退出，正在回收整棵进程树…", "STEP");
  } else {
    log("检到子进程退出，正在回收整棵进程树…", "STEP");
  }
  await shutdown(ended.code);
  return ended.code;
}

// 直跑（被 import 时不执行）：供测试复用上面这些纯函数。
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  if (process.env["COMFYAPP_LAUNCHER_DRY_RUN"] === "1") {
    writeStdout("dry-run：未启动任何进程\n");
  } else {
    try {
      process.exit(await run());
    } catch (error) {
      log(`启动编排异常：${error instanceof Error ? error.stack : String(error)}`, "ERROR");
      await reapAll();
      process.exit(1);
    }
  }
}
