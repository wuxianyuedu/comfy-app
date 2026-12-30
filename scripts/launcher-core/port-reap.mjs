/* sequential-await: 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序 */
/**
 * 端口占用扫描与进程树回收（ISSUE #1811 拆 R5 超限文件）。
 *
 * 从 `dev-launcher.mjs` 搬出来的这一层回答两件事：**这个端口上现在有谁**、
 * **怎么把它连同子树一起收干净**。回收一律转交
 * `src/lib/process/kill-process-tree.ts`（AGENTS 硬规则 3 的唯一出口），
 * 本模块只做「取 PID → 调它 → 记日志」的编排。
 *
 * **依赖靠注入**：`ctx.log`（日志出口）、`ctx.spawned`（子进程账本）、
 * `ctx.root`（本次操作的检出根）。回引主文件会成环。
 */
import process from "node:process";

import { resolveAppPort } from "../app-port.mjs";
import {
  isWindows,
  listeningPidsOnPort,
  pidBelongsToRoot,
  processCommandLines,
  runCapture,
} from "./procs.mjs";
import { PORT_OWNERSHIP, inspectPort, portOwnershipVerdict } from "./orchestrator.mjs";
import { classifyForeignPortOccupant, isAppDevServerCmdline } from "./port-collision.mjs";

export { isAppDevServerCmdline };
import {
  clearSession,
  isPidAlive,
  isSessionOwnerAlive,
  normalizeInstanceRoot,
  planOrphanTargets,
  readInstanceRecords,
  readSession,
} from "../dev-launcher-session.mjs";

/** 端口占用扫描范围：本端口与 +1/+2（Next 在端口被占时会静默顺延，导致
 *  「服务起来了但连着旧实例」——§1.1 的端口契约因此必须连同邻位一起看）。 */
/** @param {number} port @returns {number[]} */
export function scanPorts(port) {
  return [port, port + 1, port + 2];
}

/**
 * **本检出**的应用服务此刻有没有在跑 —— AGENTS 硬规则 9 的现场判据。
 *
 * 为什么需要它而不是「探端口有没有人监听」：原生模块被锁住的是**本检出的
 * `node_modules`**，隔壁检出（或任何别的进程）占着同一个端口并不会让它锁住。
 * 所以两条信号都必须问得出归属：
 *
 *   · **会话锚点**（`run/launcher-session.json` + 心跳新鲜 +  launcher PID 存活）
 *     —— 本检出的编排器还在，它起的 dev server 自然也在；这是最便宜的一条，
 *     同步、零子进程；
 *   · **端口上的应用进程** —— 端口取本检出解析出来的那一个（含 +1/+2 顺延位），
 *     占位 PID 的命令行必须命中「根路径 + 本仓库的 `dev.mjs` / `start.mjs` /
 *     `next dev|start`」（`isAppDevServerCmdline`；Windows 命令行的脚本路径带
 *     引号，`…\bin\next" dev` 这一形态也算），否则按「别人的进程」处理。
 *
 * 走第二条而不是只看会话，是因为用户完全可以绕过编排器自己 `pnpm dev` ——
 * 那时没有会话锚点，而 `node_modules` 一样被锁着。
 *
 *  ⚠️ **探测失效时抛 `ProbeUnavailableError`，不返回 `{running:false}`**：
 *  「没量到」与「量到空」必须是两种读数（§13.6.3）。底层 `listeningPidsOnPort` /
 *  `processCommandLines` 在命令起不来时抛的是同一族异常，这里刻意不吞 —— 吞成
 *  「没有实例在跑」正是硬规则 9 的 fail-open。调用方各自有 try/catch 把这一族
 *  转成「没有结论」（CLI exit 2 / 停止补装 / 启动失败），见各自文件的说明。
 *
 * @param {string} root 检出根
 * @returns {Promise<{running: boolean, pids: number[], via: "session" | "port" | null}>}
 * @throws {import("./procs.mjs").ProbeUnavailableError} 端口或命令行探测没跑起来
 */
export async function runningAppInstances(root) {
  if (isSessionOwnerAlive(root)) {
    const session = readSession(root);
    const pids = [
      Number(session?.launcher_pid),
      ...(Array.isArray(session?.child_pids) ? session.child_pids.map(Number) : []),
    ].filter((pid) => Number.isFinite(pid) && pid > 0);
    return {
      running: true,
      pids: [...new Set(pids)].sort((a, b) => a - b),
      via: "session",
    };
  }

  const held = [];
  /* 下面两次探测的失败出口都刻意不接：让 ProbeUnavailableError 原样冒泡到调用方。
   * 在这里 catch 成空数组 / 空 Map，等于把「没量到」写回「量到空」。 */
  for (const port of scanPorts(resolveAppPort(root))) {
    const pids = await listeningPidsOnPort(port);
    if (pids.length === 0) {
      continue;
    }
    // 命令行按一次批量查询取回（Windows 上逐 PID 起 PowerShell 是 0.5~1.5s 的冷启动）。
    const lines = await processCommandLines(pids);
    for (const pid of pids) {
      if (isAppDevServerCmdline(lines.get(pid) ?? "", root)) {
        held.push(pid);
      }
    }
  }
  if (held.length === 0) {
    return { running: false, pids: [], via: null };
  }
  return {
    running: true,
    pids: [...new Set(held)].sort((a, b) => a - b),
    via: "port",
  };
}

/**
 * 回收一棵进程树的**跨平台入口**（实现见 src/lib/process/kill-process-tree.ts，唯一出处）。
 *
 * 为什么不直接静态 `import "….ts"`：那是 TS 模块，在纯 Node 下需要运行时类型剥离
 * （Node ≥ 22.6 默认开启）。用动态 import 而非静态 import，是为了在旧 Node 上
 * 仍能给出可行动的报错，而不是让整个编排在加载阶段就崩。
 *
 * 说明符为什么经一个常量中转、不做成 `import("….ts")`：路径必须以 `.ts` 结尾
 * （少了扩展名纯 Node 解析不到），而 tsc 对「字面量 import 带 .ts 扩展」只认 TS5097
 * ——它没建模这条运行时约定。**中转的只是写法，路径本身仍是原样的字面量**：不拼
 * 字符串、不裁扩展名，因此能被搜索到，也被 `tests/cross-platform-launcher.test.ts`
 * 核对（拼字符串的形态正是它挡不住的那种：换目录时只在执行到这一行才炸）。
 * 同一份说明符在 `scripts/reap-process.mjs`（非 TS 宿主用的命令行入口）里也有一处，
 * 改路径时两处一起改。
 * @param {{ pid: number, detached?: boolean, force?: boolean }} options
 * @returns {Promise<{ ok: boolean, via: string }>}
 */
export async function reapProcessTree(options) {
  const specifier = "../../src/lib/process/kill-process-tree.ts";
  const mod = await import(specifier);
  return mod.killProcessTree(options);
}

/** 收尾：回收本次会话拉起的**整棵进程树**，并清理会话锚点。
 * @param {{ log: (m: string, l?: import("./log.mjs").LogLevel) => void, spawned: import("node:child_process").ChildProcess[], root: string }} ctx 日志出口、子进程账本、检出根
 */
export async function reapAll(ctx) {
  for (const child of ctx.spawned) {
    if (child.exitCode !== null || child.signalCode !== null) {
      continue;
    }
    try {
      if (child.pid) {
        const via = await reapProcessTree({
          pid: child.pid,
          detached: !isWindows(),
          force: true,
        });
        ctx.log(`回收子进程树 PID ${child.pid}：${via.via}`, "STEP");
      }
    } catch (error) {
      ctx.log(
        `回收子进程树失败：${error instanceof Error ? error.message : String(error)}`,
        "WARN",
      );
    }
  }
  clearSession(ctx.root);
}

/** 回收上一次运行遗留的进程树（崩溃 / 被 SIGKILL 时留下的孤儿）。
 *  判据是**心跳 + PID**两条（见 dev-launcher-session）：只判 PID 会被 PID 复用
 *  骗过，只判心跳会把卡死的实例当成死的。
 *
 *  **子进程再探一次活**：会话锚点残留本身不等于「有孤儿」——壳正常退出时用
 *  `Child.kill()`（Windows 上是 `TerminateProcess`）收编排器，编排器收不到信号、
 *  没机会执行自己的 `clearSession()`，锚点于是**必然**留下；而它拉起的整棵树
 *  早已被插件 kill / Job Object 收干净。这种情形只清锚点、**不回报**，否则每次
 *  正常关窗后的启动都会刷一条「回收上一次运行遗留的进程树」（PID 早已不存在，
 *  徒增噪声）。
 *
 *  **强杀前先验归属（#4330）**：锚点里的 PID 只说明「上次拉起过谁」，不说明
 *  「这个号现在还是它」——子进程 PID 只做 signal-0 探活就 `taskkill /T /F`
 *  整树强杀，PID 被系统复用给无关进程时会连它的子树一起误杀。所以动手前
 *  逐个读命令行（`processCommandLine`），只回收「命令行落在本检出根内」的 PID
 *  （编排器拉起的一切子进程都以检出内绝对路径为入参，见
 *  `spawnDevServer` / `spawnSchemaSync` / executor-host 的 spawn 实参；被复用的
 *  无关进程几乎必然不含这个路径）。读不到命令行、或验不出归属的一律**保守
 *  跳过**（§1.4「不猜着杀」），锚点保留，下次启动再验。
 *
 *  本函数**不写日志**（只清锚点或回报回收结果，调用方决定怎么说）—— 因此
 *  不接 ctx；唯一例外是「验不出归属而跳过」走 `console.warn` 落进编排日志，
 *  不让保守跳过变成静默失效。
 *  @param {string} [root] @returns {Promise<number[] | null>} 真正回收的 PID */
export async function reapStaleSession(root = process.cwd()) {
  if (isSessionOwnerAlive(root)) {
    return null;
  }
  const session = readSession(root);
  if (!session) {
    return null;
  }
  const pids = (Array.isArray(session.child_pids) ? session.child_pids : []).filter(
    (pid) => typeof pid === "number" && pid > 0,
  );
  const alive = pids.filter((pid) => isPidAlive(pid));
  if (alive.length === 0) {
    clearSession(root);
    return null;
  }
  const owned = [];
  for (const pid of alive) {
    const cmdline = await processCommandLine(pid);
    if (cmdlineBelongsToRoot(cmdline, root)) {
      owned.push(pid);
    }
  }
  if (owned.length === 0) {
    console.warn(
      `[port-reap] 会话锚点里的存活 PID 验不出本检出归属（PID ${alive.join(", ")}），` +
        "保守跳过不回收（防 PID 复用误杀，#4330）；锚点保留，下次启动再验。",
    );
    return null;
  }
  for (const pid of owned) {
    await reapProcessTree({ pid, detached: !isWindows(), force: true });
  }
  if (owned.length === alive.length) {
    clearSession(root);
  }
  return owned;
}

/** 命令行是否落在检出根内（#4330 的归属判据）。
 *
 *  与 `isAppDevServerCmdline` 的分工：那条回答「跑的是不是本仓库应用服务」
 *  （要求根路径 + dev/start/next 形状），这条只回答「这个进程是不是从本检出
 *  出去的」——锚点里的 PID 本就来自本检出的编排器，用它防「PID 复用误杀」
 *  足够，且能盖住 db-sync / executor-host 这类非 dev 形状的子进程。
 *
 *  子串命中后要求**路径边界**（#4423）：base 后一位必须是命令行结尾或 `/` `\`。
 *  裸子串下，前缀兄弟检出（`…comfy-app-t3-branch3-old` 的命令行包含
 *  `…comfy-app-t3-branch3`）与「命令行恰好带着本检出绝对路径的无关进程」都会
 *  命中——PID 复用撞上锚点里的陈旧 PID 时会连同子树被误杀。形状判据保持放宽
 *  （不要求 dev/start/next 形状），盖住 db-sync / executor-host 的语义不变。
 *  导出给测试钉边界（兄弟目录 / 边界内 / 边界外三类）。
 *  @param {string} cmdline @param {string} root @returns {boolean} */
export function cmdlineBelongsToRoot(cmdline, root) {
  /** @param {string} value */
  const norm = (value) => value.replaceAll("\\", "/").toLowerCase();
  const text = norm(cmdline);
  const base = norm(root).replace(/\/+$/, "");
  if (!text || !base) {
    return false;
  }
  let at = text.indexOf(base);
  while (at !== -1) {
    const next = text[at + base.length];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
    if (next === undefined || next === "/" || next === "\\") {
      return true;
    }
    at = text.indexOf(base, at + 1);
  }
  return false;
}

/** 该 PID 的命令行（判「端口上的是不是本仓库的应用服务」，拿不到返回空串）。
 *
 *  这里是**尽力而为**的单 PID 查询，刻意留在宽松档 `runCapture`：拿不到就返回
 *  空串（判据不清时按「不是本仓库的应用服务」处理，§1.4 不猜着杀）。它不在
 *  `runningAppInstances` 的归属判据链上 —— 那条链走的是 `processCommandLines`
 *  的严格版，失败要能冒泡成「没有结论」。两处用途不同，不许混成同一档。
 *  @param {number} pid @returns {Promise<string>} */
export async function processCommandLine(pid) {
  try {
    return (
      await runCapture(
        isWindows() ? "powershell" : "ps",
        isWindows()
          ? [
              "-NoProfile",
              "-Command",
              `(Get-CimInstance Win32_Process -Filter "ProcessId=${pid}").CommandLine`,
            ]
          : ["-o", "args=", "-p", String(pid)],
      )
    ).trim();
  } catch {
    return "";
  }
}

/** 端口检查：空闲 / 自己的残留（回收）/ 别人的（只提示，绝不擅自杀）。
 *
 *  「只回收自己的」是多检出并行的保护线（§1.4），因此这里必须**问得出归属**
 *  才动手。Windows 与 POSIX 的判据都由 launch-core/procs 提供，本函数不分平台。
 *
 *  ⚠️ **只有显式端口才自作主张回收**（ISSUE #621）：`pnpm dev` 一律经编排器
 *  `pnpm dev -p <port>` 拉起（Next 不认 COMFYAPP_PORT，必须显式传），所以
 *  「显式端口上有一个命令行的 cwd / 路径落在本检出、且跑的是本仓库应用服务的
 *  进程」只可能是本检出自己的残留。而**缺省解析链上的服务**（用户自己
 *  `pnpm dev` / 另一份检出的 .env 刚好解析到同一个端口）无法与残留区分 ——
 *  那时仍按「别的进程，不碰」处理。
 *  @param {{ log: (m: string, l?: import("./log.mjs").LogLevel) => void }} ctx 日志出口
 *  @param {number} port @param {string} [root]
 *  @param {{ explicit?: boolean }} [options] explicit = 端口由调用方显式指定
 *  @returns {Promise<{ summary: string,
 *                      blocked: { port: number, pids: number[], cmdline: string,
 *                                 kind: string, otherRoot: string | null } | null }>}
 *    `summary` 是结论摘要；`blocked` 只在**主端口**被 `foreign` 占用时非空
 *    （承接单 7189：800 槽哈希撞槽的现场）—— 调用方据此在起服务前快速失败，
 *    不抢不杀，按 `describePortCollision` 给出可行动作。+1/+2 探测位被占仍只是摘要里的提示。
 * @typedef {{ port: number, pids: number[], cmdline: string, kind: string,
 *             otherRoot: string | null }} BlockedPortOccupant
 * @typedef {{ summary: string, blocked: BlockedPortOccupant | null }} ReconcilePortResult */
export async function reconcilePort(ctx, port, root = process.cwd(), { explicit = false } = {}) {
  const summary = [];
  /** @type {{ port: number, pids: number[], cmdline: string, kind: string, otherRoot: string | null } | null} */
  let blocked = null;
  for (const p of scanPorts(port)) {
    // 自证只对「本次真正要用的那个端口」成立：扫描范围内的 +1/+2 是「Next 会不会
    // 顺延」的探测位，本次并不打算用它们，谈不上回收。
    const verdict = await inspectPort(p, {
      listenPids: listeningPidsOnPort,
      belongsToRoot: pidBelongsToRoot,
      root,
    });
    /* 命令行一次批量预取：`portOwnershipVerdict` 会对每个占位 PID 各调一次
     * `cmdlineOf`，Windows 上那是每 PID 一次 PowerShell 冷启动（0.5~1.5s）；
     * 合并为一条 CIM 查询后回填进 Map，回调只查表（契约不变，仍是逐 PID 取）。 */
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 脚本按步串行（命令行/进程编排），并行会打乱启动与回收顺序；运行期兜底保留（类型声明未覆盖未传/缺省值）
    const commandLines = await processCommandLines(verdict.pids ?? []);
    const decision = await portOwnershipVerdict({
      requestedPort: explicit && p === port ? port : null,
      verdict,
      cmdlineOf: (pid) => commandLines.get(pid) ?? "",
      isAppProcess: (_pid, cmdline) => isAppDevServerCmdline(cmdline, root),
    });
    if (decision.ownership === PORT_OWNERSHIP.free) {
      summary.push(`${p} 空闲`);
      continue;
    }
    if (decision.ownership === PORT_OWNERSHIP.own) {
      // 自证路径要交代清楚「为什么敢动它」：这条路径上 `pidBelongsToRoot` 是
      // 否定的（否则走的是旧分支），只凭「显式端口 + 应用服务自证」回收。
      ctx.log(
        `端口 ${p} 被本检出上一次启动的进程占用（PID ${decision.ownPids.join(", ")}），正在回收…`,
        "WARN",
      );
      for (const pid of decision.ownPids) {
        const via = await reapProcessTree({
          pid,
          detached: !isWindows(),
          force: true,
        });
        ctx.log(`  回收 PID ${pid}：${via.via}`, "INFO");
      }
      summary.push(`${p} 已回收自己的残留`);
      continue;
    }
    summary.push(`${p} 被其它进程占用（PID ${decision.foreignPids.join(", ")}）`);
    const firstForeignPid = decision.foreignPids[0] ?? -1;
    const cmdline = commandLines.get(firstForeignPid) ?? "";
    const classification = classifyForeignPortOccupant(cmdline, root);
    ctx.log(
      `端口 ${p} 被非本检出的进程占用（PID ${decision.foreignPids.join(", ")}）——多检出并行保护，不清理。` +
        `若与本检出冲突，请改 .env 的 COMFYAPP_PORT。`,
      "WARN",
    );
    if (p === port) {
      /* 主端口被外来进程占着：光在摘要里记一句、然后照样起 dev server，现场是
       * EADDRINUSE 或被 Next 顺延到邻位（就绪探测命中别家服务）。把占位者定性
       * 留给调用方快速失败 + 给出口（承接单 7189），这里只落数据。 */
      blocked = {
        port: p,
        pids: [...decision.foreignPids],
        cmdline,
        ...classification,
      };
    }
  }
  return { summary: summary.join("；"), blocked };
}

/** 有界等待端口族**全部空闲**（#4333）：回收派发与「清缓存 / 起新服务」之间的
 *  同步点。
 *
 *  为什么要有它：Windows 侧 taskkill 是异步派发，「进程死」与「端口 / 文件句柄
 *  释放」之间还有内核收尾的间隙。旧 Turbopack 未死透时 `rm -rf .next` 会
 *  EBUSY/EPERM（一次自愈重启被打成启动失败）；旧 server 还占着口时新 Next 会
 *  静默顺延 +1，而就绪探测只探原端口 → 空等满 180 秒（假超时）。所以在回收
 *  之后、动缓存 / spawn 之前**等一个有界的窗口**。
 *
 *  预算耗尽或探测不可用（`ProbeUnavailableError` 族）都不抛错：如实返回
 *  `free: false` 并记 WARN，由调用方决定继续（下游各自有探测与提示兜底）——
 *  「没量到」不许被说成「空闲」（§13.6.3）。
 *
 * @param {(port: number) => Promise<number[]>} probe 端口探测（注入，便于测试）
 * @param {number[]} ports 要等空闲的端口（含需要一并观察的顺延位）
 * @param {{ budgetMs?: number, intervalMs?: number, log?: (m: string, l?: import("./log.mjs").LogLevel) => void }} [options]
 * @returns {Promise<{ free: boolean, occupied: number[] }>} free=false = 预算内没等到空闲
 */
export async function waitForPortsFree(
  probe,
  ports,
  { budgetMs = 10_000, intervalMs = 250, log } = {},
) {
  const deadline = Date.now() + budgetMs;
  /** @type {number[]} */
  let occupied;
  /** 探测不可用（没量到）与「量到被占」是两种读数，文案要分开。 */
  let probeBroken;
  for (;;) {
    occupied = [];
    probeBroken = false;
    for (const port of ports) {
      const pids = await Promise.resolve(probe(port)).catch(() => null);
      if (pids === null) {
        probeBroken = true;
        continue;
      }
      if (pids.length > 0) {
        occupied.push(port);
      }
    }
    if (!probeBroken && occupied.length === 0) {
      return { free: true, occupied: [] };
    }
    if (Date.now() >= deadline) {
      const reason = probeBroken
        ? "端口探测不可用（没量到 ≠ 空闲）"
        : `端口 ${occupied.join(", ")} 仍被占用`;
      log?.(
        `等端口释放超时（${budgetMs}ms）：${reason} —— 继续启动；若接下来失败，请回看上方回收日志`,
        "WARN",
      );
      return { free: false, occupied };
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * **跨检出孤儿**的计划与回收（`pnpm dev:clean` 与编排器启动自清共用这一份）。
 *
 * 为什么要有它：`reapStaleSession` 只看**本检出**的 `run/` 锚点 —— 另一份检出
 * （branch5 的 next 占着 5 GB 挂了一夜）在它的视角里根本不存在。注册表
 * （`readInstanceRecords`）把各检出的会话镜像到一处，这里把记录翻成「实例形状」
 * 交给**唯一**的孤儿判据 `planOrphanTargets`（不另立第二套「什么算孤儿」）。
 *
 * 回收一律走 `reapProcessTree`（`kill-process-tree` 是硬规则 3 的唯一出口），
 * 且逐个 PID 复核命令行归属（`cmdlineBelongsToRoot`，路径边界版 ⇒ 跨分支不误杀）。
 *
 * @param {{ root?: string, all?: boolean, env?: Record<string, string | undefined>,
 *           now?: number, isAlive?: (pid: number) => boolean }} [options]
 * @returns {{ targets: Array<{ root: string, reason: string, pids: number[], live: boolean }>,
 *             skipped: Array<{ root: string, reason: string }> }}
 */
export function planCrossCheckoutClean({
  root,
  all = false,
  env,
  now = Date.now(),
  isAlive = isPidAlive,
} = {}) {
  const selfKey = root ? normalizeInstanceRoot(root) : null;
  const instances = readInstanceRecords(env === undefined ? {} : { env })
    .filter(({ record }) => selfKey === null || normalizeInstanceRoot(record.root) !== selfKey)
    .map(({ record }) => ({
      root: record.root,
      registered: true,
      ownerAlive: isAlive(record.launcher_pid),
      heartbeatAgeMs: now - record.updated_at,
      pids: record.child_pids.filter((pid) => pid > 0),
    }));
  return planOrphanTargets(instances, root === undefined ? { all } : { all, root });
}

/**
 * 启动时的**跨检出孤儿自清**：只收孤儿、探不到不阻断（这是保养，不是门禁）。
 *
 * @param {{ root?: string, now?: number }} [options]
 * @returns {Promise<{ swept: number, skipped: number, unavailable: string | null }>}
 */
export async function sweepCrossCheckoutOrphans({ root, now = Date.now() } = {}) {
  let plan;
  try {
    plan = planCrossCheckoutClean(root === undefined ? { now } : { root, now });
  } catch (error) {
    return {
      swept: 0,
      skipped: 0,
      unavailable: error instanceof Error ? error.message : String(error),
    };
  }
  let swept = 0;
  for (const target of plan.targets) {
    const lines = await processCommandLines(target.pids).catch(() => null);
    if (lines === null) {
      continue; // 命令行没量到 ⇒ 保守跳过（不猜着杀）
    }
    for (const pid of target.pids) {
      if (!cmdlineBelongsToRoot(lines.get(pid) ?? "", target.root)) {
        continue; // PID 复用：命令行验不出这个检出 ⇒ 跳过
      }
      await reapProcessTree({ pid, detached: !isWindows(), force: true }).catch(() => {
        /* 回收失败不阻断启动：下一轮启动还会再发现它 */
      });
      swept += 1;
    }
  }
  return { swept, skipped: plan.skipped.length, unavailable: null };
}
