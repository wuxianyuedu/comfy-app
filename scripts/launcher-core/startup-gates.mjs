/**
 * 主流程的预检桥段：孤儿回收 → 环境/工具链门禁 → 依赖对齐 → 备份恢复 → 端口解析
 * （ISSUE #1811 拆 R5 超限文件，对应 §3.3 主流程的步骤 0~2）。
 *
 * 这一段此前住在 `run()` 里，与端口归属、缓存策略、就绪等待同处一个 400 行的函数。
 * 搬出来的是**判决逻辑**（每一步是继续还是早退），编排器那层只负责把出口接上
 * 「写启动页 + 退 1」。
 *
 * **内部顺序是契约，不是排版**：
 *   · 孤儿回收在起任何新进程之前（否则新旧实例抢同一端口，§1.7）；
 *   · 备份恢复在**任何会开库的东西**之前（壳 / Next / 执行宿主 / schema 同步）——
 *     运行期多个进程持有同一个库，此时换文件是唯一安全的时刻（§9.1）；
 *   · 互斥占坑（2.5，ISSUE #4345）在依赖补装之后、起任何服务之前 —— 占坑即写
 *     会话锚点，补装前的「实例在跑」判据会把自己当成已在跑的实例、误停补装。
 * 两条都有回归判据（`tests/db-backup-wiring.test.ts`、`cross-platform-launcher`）。
 *
 * **依赖靠注入**：本模块不 import 主文件（回引会成环），三个主文件侧的能力
 * （进度快照、工具链门禁、依赖补装）走 `ctx`。
 */
import process from "node:process";

import { checkStorageRoot as runStoragePreflightGate } from "./preflight.mjs";
import { sweepCrossCheckoutOrphans } from "./port-reap.mjs";

/**
 * 跑预检桥段。返回 `{ error }` 时调用方写启动页并退 1；否则带回解析出的端口。
 *
 * @param {object} ctx
 * @param {(m: string, l?: import("./log.mjs").LogLevel) => void} ctx.log 日志出口
 * @param {string} ctx.root 检出根
 * @param {(phase: string, progress: number, message: string, extra?: object) => void} ctx.status 进度快照
 * @param {import("./timeline.mjs").LaunchTimeline} [ctx.timeline]
 *   启动耗时时间线（ISSUE #4185）；测试夹具可不传 —— 各埋点都是可选调用。
 * @param {(root: string) => Promise<number[] | null>} ctx.reapStaleSession 回收上次孤儿
 * @param {(root: string, session: import("../dev-launcher-session.mjs").LauncherSession) => "claimed" | "exists" | "unavailable"} ctx.claimSession 原子占坑（互斥锚点，ISSUE #4345）
 * @param {(root: string, now?: number) => boolean} ctx.isSessionOwnerAlive 上一位编排器是否还活着（心跳 + PID）
 * @param {(root: string) => void} ctx.clearSession 清会话锚点
 * @param {(root: string) => import("../dev-launcher-session.mjs").LauncherSession | null} ctx.readSession 读会话锚点
 * @param {(root: string) => { message: string } | null} ctx.checkEnvFile 环境文件门禁
 * @param {(root: string) => string | null} ctx.envInitHint 非阻断读数：`.env` 缺哪些 `env:init` 会补的键
 * @param {(root: string) => { error: string | null, warning: string | null, root: string | null }} [ctx.checkStorageRoot] 存储根预检（注入，缺失时跳过）
 * @param {(root: string) => string | null} ctx.runToolchainGate 工具链门禁
 * @param {(root: string, deps: object) => Promise<string | null>} ctx.syncDependencies 依赖补装
 * @param {(root: string, opts: { write?: (line: string) => void }) => import("../db/db-backup-core.mjs").RestoreResult} ctx.applyPendingRestoreAtBoot 待恢复备份
 * @param {(root: string) => number} ctx.resolveAppPort 端口单一事实源
 * @param {object} target
 * @param {number | null} target.portOrNull 显式端口（`--port` 且为正整数），否则 null
 * @param {string} target.mode
 * @returns {Promise<{ ok: true, port: number } | { ok: false, error: { message: string, statusMessage: string, staleShell?: string | null } }>}
 */
export async function runStartupGates(ctx, target) {
  const { log, root, status, timeline } = ctx;
  const { portOrNull, mode } = target;

  log(`project_root=${root}`, "INFO");
  log(`平台=${process.platform}，模式=${mode}`, "INFO");

  // 0) 上一次的孤儿回收（必须在起新进程之前：否则新旧实例抢同一端口）
  timeline?.begin("stale-reap", "回收上次残留");
  const reaped = await ctx.reapStaleSession(root);
  timeline?.end("stale-reap");
  if (reaped) {
    log(`回收上一次运行遗留的进程树：PID ${reaped.join(", ")}`, "WARN");
  }

  // 0.5) 跨检出孤儿自清：上面只看**本检出**的 `run/` 锚点，另一份检出（另一分支的
  //      next 占着内存挂了一夜）在它视角里不存在。注册表里按「孤儿」判据挑目标、
  //      动手前逐 PID 复核归属。**只收孤儿、探不到只记一句、不阻断启动**。
  if (process.env["COMFYAPP_DISABLE_ORPHAN_SWEEP"] !== "1") {
    timeline?.begin("orphan-sweep", "跨检出孤儿清理");
    const swept = await sweepCrossCheckoutOrphans({ root });
    timeline?.end("orphan-sweep");
    if (swept.unavailable !== null) {
      log(`跨检出孤儿扫描没量到（${swept.unavailable}）——不阻断启动`, "WARN");
    } else if (swept.swept > 0) {
      log(`回收跨检出孤儿进程：${swept.swept} 个`, "WARN");
    }
  }

  // 1) 预检：环境文件（与 dev.mjs / start.mjs 同判据）+ 工具链
  timeline?.begin("env-toolchain", "环境与工具链");
  const envProblem = ctx.checkEnvFile(root);
  if (envProblem) {
    timeline?.end("env-toolchain");
    return {
      ok: false,
      error: {
        message: `环境配置未就绪，**不会**启动服务。\n${envProblem.message}`,
        statusMessage: "环境配置未就绪：先执行 pnpm env:init",
      },
    };
  }
  // 1.1) 非阻断读数（ISSUE #2205）：必填项齐了，但 `.env` 还缺 `.env.example` 里的
  //      键（典型是后来新增的 COMFYAPP_DEV_HANDLE）⇒ 念一句 `pnpm env:init`。
  //      只念不改：不写文件、不改退码。启动是人人都会碰到的时刻，而 `env:init`
  //      此前没有任何时刻提醒人去跑它 —— 不经过 `pnpm ship` 的人永远看不到。
  const envHint = ctx.envInitHint(root);
  if (envHint) {
    log(`环境配置提醒：${envHint}`, "WARN");
  }

  timeline?.begin("storage-preflight", "存储根预检");
  const storage = ctx.checkStorageRoot ? ctx.checkStorageRoot(root) : runStoragePreflightGate(root);
  timeline?.end("storage-preflight");
  if (storage.warning) {
    log(storage.warning, "WARN");
  }
  if (storage.error) {
    return {
      ok: false,
      error: {
        message: storage.error,
        statusMessage: "存储根预检失败：未启动服务",
        staleShell: storage.error,
      },
    };
  }
  log(`存储根预检通过：${storage.root ?? "(未知)"}`, "OK");
  const gateProblem = ctx.runToolchainGate(root);
  timeline?.end("env-toolchain");
  if (gateProblem) {
    // 多行提示分两条写：`status` 的 message 是启动页**一行**标题位，塞整段
    // 会把「先做什么」挤没；完整提示（含修复命令）放 stale_shell 横幅，
    // 启动页是多行渲染（见 splash.html 的 renderNotice）。
    return {
      ok: false,
      error: {
        message: gateProblem,
        statusMessage: gateProblem.split("\n")[0] ?? "工具链不可用",
        staleShell: gateProblem,
      },
    };
  }
  log("工具链门禁：pnpm 可用、node_modules 已安装", "OK");

  // 1.5) 依赖与 lockfile 对齐：拉了更新但没重装时，`node_modules` 是「在但陈旧」的，
  //      报错会落在业务模块解析失败上，与「依赖没装」这句结论长得完全不一样。
  //      判据是 lockfile 的**实质差异**（`lockfileDrift`），差异明细复用
  //      scripts/lockfile/ 的既有实现（唯一出处，质量门禁同源）。
  //      这一段是启动耗时里最可能「分钟级」的一格（pnpm install），必须单独立段。
  timeline?.begin("deps-sync", "依赖对齐");
  const syncProblem = await ctx.syncDependencies(root, { status });
  timeline?.end("deps-sync");
  if (syncProblem) {
    return {
      ok: false,
      error: {
        message: syncProblem,
        statusMessage: syncProblem.split("\n")[0] ?? "依赖未对齐",
        staleShell: syncProblem,
      },
    };
  }
  log("依赖与 lockfile 一致（无需补装）", "OK");

  // 1.6) 待恢复的备份：**必须**排在起任何会打开数据库的东西之前（壳、Next、
  //      执行宿主、后台 schema 同步）。运行期多个进程持有同一个库，运行期覆盖
  //      `db.sqlite` 等于在别人握着句柄时换掉文件 —— 这里换是唯一安全的时刻。
  //      空转（没有标记）是绝大多数启动的形态。
  timeline?.begin("db-restore", "备份恢复");
  const restore = ctx.applyPendingRestoreAtBoot(root, {
    write: (/** @type {string} */ line) => {
      log(line.replace(/^\[db-backup\] /, "").trimEnd(), "INFO");
    },
  });
  timeline?.end("db-restore");
  if (restore.status === "restored") {
    log(`数据库已从备份恢复（${restore.from}）`, "OK");
  } else if (restore.status === "failed") {
    /* 库已换好、但应用数据那半没恢复：这一句要说清「只有数据库恢复了」，
     * 不能与「库都没换成」共用一句话（那两件事对用户的下一步完全不同）。 */
    log(
      restore.databaseRestored
        ? `数据库已从备份换好，但本机应用数据没有恢复：${restore.appDataReason ?? restore.reason}`
        : `数据库恢复没能完成：${restore.reason}`,
      "WARN",
    );
  }

  // 2) 端口（单一事实源：app-port.mjs，绝不在这里重算）
  timeline?.begin("port-resolve", "端口解析");
  const port = portOrNull ?? ctx.resolveAppPort(root);
  timeline?.end("port-resolve");
  log(`使用端口 ${port}（.env 显式值优先，否则按检出路径推导，见 §1.1）`, "INFO");
  status("port-check", 0.05, "正在检查端口占用…");

  // 2.5) 编排器并发互斥（ISSUE #4345）：同一检出同时只允许一个编排器进入「起服务」段。
  //      原子占坑（`claimSession` 的 `wx` 独占创建）先到者得，后到者占不到即退出 ——
  //      否则两份编排各自 spawn dev server，后到者的 Next 在端口被占时静默顺延 +1，
  //      而它的就绪探测打的是原端口，命中先到者的服务，「就绪」结论被冒领。
  //      **必须排在依赖补装（1.5）之后**：占坑即写会话锚点，而补装前的「实例在跑」
  //      判据（runningAppInstances 的 session 支路）会把自己当成已在跑的实例、误停补装。
  timeline?.begin("session-claim", "编排器互斥占坑");
  /** @type {import("../dev-launcher-session.mjs").LauncherSession} */
  const session = {
    launcher_pid: process.pid,
    child_pids: [],
    app_port: port,
    mode,
    started_at: new Date().toISOString(),
  };
  let claim = ctx.claimSession(root, session);
  if (claim === "exists" && !ctx.isSessionOwnerAlive(root)) {
    // 锚点在但上一位已死（写完锚点即被杀、或回收时保守跳过留下的残留）：清掉重占一次。
    // 重占再失败 = 清与占之间又有人占到（真并发），按冲突处理。
    ctx.clearSession(root);
    claim = ctx.claimSession(root, session);
  }
  timeline?.end("session-claim");
  if (claim !== "claimed") {
    const holder = ctx.readSession(root);
    const holderPid = Number(holder?.launcher_pid);
    const detail =
      Number.isInteger(holderPid) && holderPid > 0
        ? `（PID ${holderPid}，锚点 run/launcher-session.json）`
        : "（锚点 run/launcher-session.json）";
    return {
      ok: false,
      error: {
        message:
          `本检出已有编排器实例在运行${detail}，本次启动退出。\n` +
          "同一检出同时只允许一个启动编排：双实例会互抢同一端口，后启动一方的就绪探测会命中先启动一方的服务，「就绪」结论被冒领（ISSUE #4345）。\n" +
          "出口：先停掉现有实例（关闭应用窗口，或结束正在跑的 pnpm dev / dev-launcher），再重新启动。",
        statusMessage: "已有实例在运行，本次未启动",
      },
    };
  }
  log(`编排器互斥占坑：已写入会话锚点（PID ${process.pid}，端口 ${port}）`, "INFO");
  return { ok: true, port };
}
