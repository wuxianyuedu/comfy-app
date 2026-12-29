/**
 * 下游收尾：依赖补装、起 dev server / executor host、下游退出后的结论（ISSUE #1811）。
 *
 * 从 `dev-launcher.mjs` 搬出来的这一层是「启动之后、用户看到界面之前」的那一段：
 * · `syncDependencies` —— lockfile 漂移时的补装（**看复核结果、不看退出码**，§9.2 第 4 条）；
 * · `spawnDevServer` / `spawnExecutorHost` —— 两个常驻子进程的拉起；
 * · `concludeDownstreamExit` —— 下游退出后判「是正常关窗还是要报错」。
 *
 * **依赖靠注入**：`ctx.log`、`ctx.spawned`（子进程账本）、`ctx.root`、
 * `ctx.shutdown`（收尾入口，住在主文件）。
 */
import process from "node:process";
import fs from "node:fs";
import path from "node:path";

import { SKIP_SCHEMA_SYNC_ENV } from "../db/db-schema-state.mjs";
import { maybeSpawnExecutorHost, SKIP_EXECUTOR_HOST_ENV } from "./executor-host-spawn.mjs";
import { pnpmInvocation, runSync, spawnInGroup } from "./shell.mjs";
import { lockfileDrift, verifyInstall } from "./worktree.mjs";
import { runningAppInstances } from "./port-reap.mjs";
import { writeLaunchStatus } from "./orchestrator.mjs";
import { writeAppServiceExit } from "../app-service-exit.mjs";
import {
  describeDownstreamExit,
  downstreamExitKind,
  readShellMarkers,
} from "./downstream-exit.mjs";
import { renderDriftReport } from "../lockfile/render-lock-diff.mjs";

//
// 「装了」与「装的是不是当前 lockfile」是两件事：拉了更新（新依赖进 lockfile）后
// 没重装时，`.modules.yaml` 与 `.bin/next` 都在 → 被当成「已就绪」跳过安装，而
// 真正的新依赖缺席 —— 用户看到的是一堆「Cannot find module」，而日志里没有任何
// 「依赖没装」的线索（重新双击入口还会显示「依赖已就绪」）。
//
// 补装用 `pnpm install`（不是 `--frozen-lockfile`：漂移的正是「lockfile 比
// node_modules 新」，冻结只会立刻失败）。**安装结果看复核，不看退出码**
// （§9.2 第 4 条：`drizzle-kit push` 那条「报错 + exit 0 + 留空库」是同一族的坑）：
// 复核走 `verifyInstall()`（`.modules.yaml` + 关键依赖目录 + lockfile 一致），
// 判据是「目标状态有没有达成」，不是进程怎么退的。

/** 「pnpm 探不到」时的三条 `PATH` 读数（ISSUE #2281）。
 *
 *  为什么这一格要单独留出口：失败提示此前只有一句「pnpm 不在 PATH 上」，而这句话
 *  在本仓**同时**对三种成因成立 —— 真没装、环境变量表里那个键名不是 `PATH`
 *  （`{ ...process.env }` 复制品里 Windows 常写作 `Path`）、PATH 那一串按错的
 *  分隔符切。三者下一动作完全不同，而日志里逐字同形（与 `ci-toolchain-selfcheck.mjs`
 *  的 `pnpmForensics` 同源：只有**这份检出自己看到的**那串才是可核对的事实）。
 *
 *  只打**这一份**读到的原文与切分结果，不去猜「应该是什么」。 */
function describePnpmMiss() {
  const raw = String(process.env["PATH"] ?? "");
  const entries = raw.split(path.delimiter).filter(Boolean);
  const lines = [
    `本进程读到的 PATH（原文 ${raw.length} 字符，键名 PATH）:`,
    raw.trim() ? raw : "  （空 —— 这个进程的环境变量表里 PATH 没有值）",
    `按 ${JSON.stringify(path.delimiter)} 切出 ${entries.length} 条:`,
    ...entries.slice(0, 20).map((e) => `  ${e}`),
  ];
  if (entries.length > 20) {
    lines.push(`  …（另有 ${entries.length - 20} 条）`);
  }
  /* 键名若不是 `PATH` 而是别的写法，`whichCommand` 在 Windows 上会自己按大小写
   * 不敏感再找一遍；把「表里到底有哪几个近似键」打出来，才能把那一种与「真没装」分开。 */
  const nearKeys = Object.keys(process.env).filter(
    (k) => k.toUpperCase() === "PATH" && k !== "PATH",
  );
  if (nearKeys.length > 0) {
    lines.push(`⚠️ 近似键: ${nearKeys.join(", ")}`);
  }
  return lines.join("\n");
}

/** 补装依赖（仅当 lockfile 漂移时）；返回 null = 无需补装或补装成功。
 *
 *  @param {string} root
 *  @param {{ log: (m: string, l?: import("./log.mjs").LogLevel) => void }} ctx 日志出口
 *  @param {string} root 检出根
 *  @param {{ status?: ((phase: string, progress: number, message: string, extra?: object) => void) | null,
 *            staleShell?: string | null }} [deps]
 *  @returns {Promise<string | null>} 失败原因（null = 通过）
 */
export async function syncDependencies(ctx, root, deps = {}) {
  const status = deps.status ?? null;
  const staleShell = deps.staleShell ?? null;
  const drift = lockfileDrift(root);
  if (drift.state === "fresh") {
    return null;
  }
  if (drift.state === "no-lockfile") {
    return "找不到仓库 pnpm-lock.yaml —— 检出可能不完整，请重新克隆后再试。";
  }
  /* AGENTS 硬规则 9 的现场拦截：**在决定要装之前**问一句「本检出的应用服务是不是
   * 正在跑」。顺序就是这条判据存在的理由 —— 编排主流程里端口检查（`reconcilePort`）
   * 排在补装**之后**几十行，而更早的 `reapStaleSession` 在「上一位 launcher 还活着」
   * 时刻意什么都不做，所以今天确实存在一条「实例活着 → 直接 pnpm install」的路。
   * 后果不是一句警告：better-sqlite3 那类原生模块（`.node`）被活进程锁住时 install 以
   * EPERM 失败，而它会连带后续每一条 pnpm 命令一起失败 —— 表现是「这个仓库忽然装不上
   * 也起不来」，排查方向还被指错（按 §13.6.3 会被读成「本机跑不了门禁」）。
   * 判据按**归属**而不是按端口有没有人：隔壁检出占着同一个端口不会锁本检出的
   * `node_modules`，拿「端口被占」当拦截条件会在多检出并行下天天误拦。 */
  let live;
  try {
    live = await runningAppInstances(root);
  } catch (error) {
    /* 端口 / 进程探测没跑起来 ⇒ 这一格**没有结论**，绝不能当成「没有实例在跑」
     * 而继续 `pnpm install`（那正是硬规则 9 的 fail-open，§13.6.3）。 */
    return (
      `归属判据没量到（${error instanceof Error ? error.message : String(error)}）：` +
      "端口 / 进程探测命令没跑起来，既不是「没有实例在跑」，也不是「判到有实例在跑」。\n" +
      "已停止补装依赖。出口：复跑启动器让判据给出结论；在拿到结论之前不要手工执行 pnpm install。"
    );
  }
  if (live.running) {
    return (
      `本检出的应用服务正在运行（PID ${live.pids.join(", ") || "见 run/launcher-session.json"}），` +
      "已停止补装依赖。\n" +
      "dev server 在跑时执行 pnpm install，原生模块（`.node`）会被进程锁住而 EPERM 连锁失败，" +
      "并拖垮后续每一条 pnpm 命令（AGENTS 硬规则 9）。\n" +
      "出口：先关掉本检出的应用窗口（或停掉正在跑的 `pnpm dev`），再重新启动 —— " +
      "依赖补装会在下一次启动时自动接着做。"
    );
  }
  const firstInstall = drift.state === "no-install";
  ctx.log(
    firstInstall
      ? "node_modules 尚未完整安装，正在执行 pnpm install（首次较久，请勿关闭窗口）…"
      : "检测到依赖与 lockfile 不一致（拉了更新后未重装），正在补装依赖…",
    "WARN",
  );
  if (drift.diff) {
    // 「不一致」只说了一半，用户接着要问的正是「哪儿不一致」（ISSUE #550）。
    ctx.log("依赖与 lockfile 的不一致明细（仓库 lockfile 对比最近一次安装用的那份）：", "INFO");
    for (const line of renderDriftReport(drift.diff, { maxPerSection: 8 })) {
      ctx.log(line, "INFO");
    }
  }
  status?.("deps-install", 0.03, "正在补装依赖（pnpm install）…", {
    staleShell,
  });

  const invocation = pnpmInvocation(["install"]);
  if (!invocation) {
    return `pnpm 不在 PATH 上，无法补装依赖（先执行 corepack enable）。\n${describePnpmMiss()}`;
  }
  const result = runSync(invocation.command, invocation.args, {
    cwd: root,
    timeoutMs: 30 * 60_000,
  });
  const tail = (result.stdout + result.stderr).trim().split("\n").slice(-15).join("\n");
  if (tail) {
    ctx.log(`pnpm install 输出尾部：\n${tail}`, result.ok ? "INFO" : "ERROR");
  }

  const verdict = verifyInstall(root);
  if (!verdict.ok) {
    return (
      `依赖补装后仍未就绪：${verdict.reason}\n` +
      "本次安装的输出可在上方日志里查看；修复后重新启动即可（不要只重试不改动）。"
    );
  }
  ctx.log("依赖补装完成并已复核（.modules.yaml + 关键依赖 + lockfile 一致）", "OK");
  return null;
}

/** 起 dev server：`node scripts/dev.mjs -p <port> -H <host>`（端口由 app-port.mjs 解析后显式传入，
 *  不靠环境变量兜底 —— 裸 `next dev` 会落 Next 默认 3000，与 .env / 壳 / e2e 对不上）。 */
/**
 * 起子进程并把它接到日志文件。
 * @param {{ spawned: import("node:child_process").ChildProcess[], root: string }} ctx 子进程账本与检出根
 * @param {{port: number, host: string, outFile: string, errFile: string, extraEnv?: Record<string, string>}} opts
 *   `port` 应用端口；`host` 绑定主机；`outFile` / `errFile` 是 stdout / stderr 落盘路径；
 *   `extraEnv` 追加环境变量。
 */
export function spawnDevServer(ctx, opts) {
  const { port, host, outFile, errFile, extraEnv = {} } = opts;
  // 直启 dev.mjs（ISSUE #4155）：`pnpm dev` 只是把「node scripts/dev.mjs」包进一层
  // Windows pnpm shim（实测 1~1.5s 冷启），而 `tauri.conf.json` 的 beforeDevCommand
  // 本来就是 `node scripts/dev.mjs` —— 编排器统一成同一形态，也把「shim 形态坏了
  // 服务起不来」（ISSUE #576 家族）这个失败类从 server 链摘掉。pnpm 形态判据
  // （shell.mjs）继续管**真正用 pnpm 的地方**（install / db-push / 探测）。
  // 进程归属不受影响：命令行含检出根 + scripts/dev.mjs，isAppDevServerCmdline 的
  // 第一种形状照常命中（§1.4「只回收自己的」判据不变）。
  const devEntry = path.join(ctx.root, "scripts", "dev.mjs");
  if (!fs.existsSync(devEntry)) {
    throw new Error("找不到 scripts/dev.mjs，无法启动 dev server（检出不完整？）");
  }
  const child = spawnInGroup({
    command: process.execPath,
    args: [devEntry, "-p", String(port), "-H", host],
    cwd: ctx.root,
    env: {
      ...process.env,
      COMFYAPP_PORT: String(port),
      PORT: String(port),
      /* 编排器已起过一份 schema 同步（本文件 950 行附近），通知 dev.mjs
       * 跳过它自己的那份 —— 否则一次启动两份 drizzle 并发写同一个库。 */
      [SKIP_SCHEMA_SYNC_ENV]: "1",
      /* 同理（ISSUE #3830）：编排器 6.5 步已起过一份 executor host，通知
       * dev.mjs 跳过它自己的那份 —— 否则 host 模式下一次启动确定性双宿主。 */
      [SKIP_EXECUTOR_HOST_ENV]: "1",
      ...extraEnv,
    },
    stdoutFile: outFile,
    stderrFile: errFile,
  });
  ctx.spawned.push(child);
  return child;
}

/**
 * 拉起 `scripts/executor-host.mjs`（P3 §5 第 2 期 · Phase 2-C）。
 *
 * 判据与落点全在 `launcher-core/executor-host-spawn.mjs`（§12.18 / §12.12）：
 * 这条编排 6.5 步、`scripts/start.mjs` 的生产链路、以及桌包外壳那条形态不同的链
 * 各自都要起宿主，三处各写一遍的下场是「某一条忘了起」——而 host 模式下的现场
 * 恰恰是「任务永远停在队列、没有失败出口」（`scripts/start.mjs` 缺这一步的实测
 * 后果见 ISSUE #1767：两条 `@critical` 主链路用例各超时 60s 全红）。
 *
 * 本函数只做编排器这一侧独有的两件事：把子进程记进 `spawned`（回收整树用）、
 * 把 `reason` 转成编排日志。
 *
 *  为什么不发 COMFYAPP_PORT：host 起 ComfyUI 用的是自己的 lifecycle，与 Next 端
 *  口不共享；Phase 2-C 骨架不 spawn ComfyUI，也就用不上端口。
 *
 * @param {{ root: string, runTimestamp: string, log: (m: string, l?: import("./log.mjs").LogLevel) => void,
 *           spawned: import("node:child_process").ChildProcess[] }} ctx 注入上下文
 * @returns {import("node:child_process").ChildProcess | null}
 */
export function spawnExecutorHost(ctx) {
  const result = maybeSpawnExecutorHost({
    root: ctx.root,
    runTimestamp: ctx.runTimestamp,
    logLine: (message, level = "INFO") => {
      ctx.log(message, level);
    },
  });
  if (!result) {
    return null;
  }
  ctx.spawned.push(result.child);
  return result.child;
}
/**
 * `stdoutFile` / `stderrFile` 必须是**本次运行**起 dev server 时用的那两份
 * （`nextOut` / `nextErr`）—— 曾经这里是按文件名重找「最近一份」（`lastNextLog`），
 * 而它按**字典序**取最新：`nextjs-stdout-<ISO-T>` 与历史遗留的
 * `nextjs-stdout-<下划线>` 命名混在一个目录里时，`_`（0x5F）排在 `T`（0x54）之后，
 * 于是「最新」永远落到旧命名的**上一次运行**的日志上 —— 用户照着报错里的路径去看，
 * 看到的是别的失败现场，「日志里什么都查不出来」正是这么来的（ISSUE #576）。
 * 本次的路径本来就是已知量，没有任何理由再按名字猜一次。
 *
 * @param {{ log: (m: string, l?: import("./log.mjs").LogLevel) => void, root: string, runId: string,
 *           shutdown: (code: number) => Promise<void> }} ctx 注入上下文
 * @param {{ dev: import("node:child_process").ChildProcess,
 *           shell: import("node:child_process").ChildProcess | null,
 *           heartbeat: NodeJS.Timeout, staleShell: string | null,
 *           stdoutFile: string, stderrFile: string,
 *           port?: number | null }} ended 本次退出的现场
 * @returns {Promise<number>}
 */
export async function concludeDownstreamExit(
  ctx,
  { dev, shell, heartbeat, staleShell, stdoutFile, stderrFile, port = null },
) {
  clearInterval(heartbeat);
  const markers = readShellMarkers(ctx.root);
  const shellExited = shell ? shell.exitCode !== null || shell.signalCode !== null : false;
  const kind = downstreamExitKind({
    shellExited,
    abandoned: markers.abandoned,
    shellCrashed: markers.crashed,
  });
  const detail = describeDownstreamExit(kind, {
    devCode: dev.exitCode,
    shellCode: shell?.exitCode ?? null,
    shellPid: shell?.pid,
    stderrFile,
    stdoutFile,
  });
  /* 把这次的成因落盘（ISSUE #1692），**在回收整棵树之前**。应用服务此刻已经
   * 不在了，而探测它的通道正是它自己的 HTTP——事后问不到，只能由旁证人此刻
   * 写下。用户随后看到的「应用服务已断开」由界面配这句话讲清为什么。
   *
   * 退出事实取 dev 的（`kind` 也描述了它如何结束）：信号优先于退出码的取舍在
   * 读取侧统一做（`summarizeAppServiceExit`），这里只如实带上两者。 */
  writeAppServiceExit(ctx.root, {
    kind,
    code: dev.exitCode,
    signal: dev.signalCode,
    reason: detail.split("\n")[0] ?? detail,
    port,
    runId: ctx.runId,
  });
  if (kind === "abandoned") {
    ctx.log(detail, "INFO");
    ctx.log(
      "（提示：要启动桌面应用请重新双击启动入口，启动页出现后请等它自动切换到主界面）",
      "INFO",
    );
    await ctx.shutdown(0);
    return 0;
  }
  ctx.log(detail, "ERROR");
  writeLaunchStatus(ctx.root, {
    phase: "error",
    progress: 1,
    message: "启动失败，见 log/",
    error: true,
    staleShell,
  });
  await ctx.shutdown(1);
  return 1;
}
