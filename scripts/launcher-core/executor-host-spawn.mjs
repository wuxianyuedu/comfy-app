#!/usr/bin/env node
/**
 * `executor-host-spawn.mjs` — 「按开关拉起执行器宿主」的**同一份实现**
 * （跨平台启动编排的共用件）。
 *
 * ## 它取代的那三份分叉
 *
 * `COMFY_EXECUTOR=host` 时行会被写成 `claimedBy='host'`，而**只有宿主**会去领它
 * （inline 那一侧的回收器不跨片误杀，见 ISSUE #1204）。于是「谁拉起宿主」这件事
 * 一旦在某个启动入口上漏掉，现场就是「任务永远停在队列、无失败出口」——
 * 本文件的调用方是四个启动入口：
 *
 *   · `dev-launcher.mjs`（编排 6.5 步）—— 薄包装；
 *   · `standalone-runtime.mjs`（桌包）—— 有（形态不同：env 复用外壳装配结果）；
 *   · `dev.mjs`（`pnpm dev` / `tauri dev`）—— 曾缺，后补；
 *   · `start.mjs`（`pnpm start` / Playwright 的 CI 档 webServer）—— 曾缺，后补。
 *
 * 后两个是真实事故：`start.mjs` 那一格**此前没有任何执行者** —— 它的调用方含
 * Playwright 的 CI 档（`playwright.config.ts` 的 webServer 在 `CI=1` 时跑
 * `pnpm start`），于是本机 `.env` 里写着 host 的开发者在 `CI=1 pnpm test:e2e`
 * 下会看到两条 `@critical` 主链路用例各超时 60s 全红，报错话术却是「下游替身
 * 没应答」；`dev.mjs` 那一格则是被 §5 排障表记着的「已知未修」，同一个缺口在
 * `pnpm dev` / `tauri dev` 上照旧成立。四个入口的接线与「排在起 Next 之前」
 * 由 `tests/executor-host-spawn.test.ts` 逐一钉住。
 *
 * ## 为什么不是「把这段抄进 `start.mjs`」
 *
 * 三处各写一份（哪怕逐字相同）的下场在 §12.12 已判过：两边一起改是纪律，
 * 不是机制。这里把「开关判据 → 拉起形态」收成一次，调用点只传自己的
 * `runTimestamp` 与 env。
 *
 * 平台机制（POSIX 进程组 / Windows taskkill 走 `/T`）走 `spawnInGroup`
 * 那**唯一**一份（AGENTS 硬规则 3），本模块不自建第二套。
 */
import fs from "node:fs";
import path from "node:path";
import { EXECUTOR_ENV_KEY, resolveExecutorMode } from "./executor-mode.mjs";
import { currentDirOf } from "./log.mjs";
/** launcher 那一份日志分级（`launcher-core/log.mjs` 的同名 typedef）。
 *
 *  @typedef {"STEP" | "OK" | "WARN" | "ERROR" | "INFO"} LogLevel */
import { resolveSpawnTarget, spawnInGroup } from "./shell.mjs";
import { pruneTimestampedLogs } from "./worktree.mjs";

/** 宿主入口：相对**项目根**（不是相对本文件——宿主自己按 ROOT 锚定 CWD）。 */
export const EXECUTOR_HOST_SCRIPT = "scripts/executor-host.mjs";

/** 宿主监督者入口：退出即重启 + 重启读数；宿主本体由它拉起。四个入口起的都是
 *  这一份，宿主中途退出（被杀 / OOM / 注入链起不来）才不会停在半路无人接。 */
export const EXECUTOR_HOST_SUPERVISOR_SCRIPT = "scripts/launcher-core/executor-host-supervisor.mjs";

/** 宿主 stdout/stderr 的按次命名前缀（保留份数由 {@link pruneTimestampedLogs} 管）。 */
export const EXECUTOR_HOST_LOG_PREFIXES = ["executor-host-stdout-", "executor-host-stderr-"];

/** 最近 N 份宿主日志留下（与 nextjs 那两路同值：够追溯最近几次启动即可）。 */
export const EXECUTOR_HOST_LOG_KEEP = 5;

/**
 * 「宿主已由编排器负责」的跳过标记（ISSUE #3830）：launcher 链路里
 * `dev-launcher`（编排 6.5 步）与它拉起的 dev server（`dev.mjs`）**先后都会执行**，
 * 没有这道标记就会确定性起两个宿主（双领取循环打破全局单并发语义）。与
 * `COMFYAPP_SKIP_SCHEMA_SYNC` 同构：编排器起过自己那份后，通知下游入口跳过。
 */
export const SKIP_EXECUTOR_HOST_ENV = "COMFYAPP_SKIP_EXECUTOR_HOST";

/** 本次要起宿主的判决。抽成纯函数，好让「哪些值会起」不依赖真起一次进程。 */
/**
 * @param {{ env?: Record<string, string | undefined>, defaultMode?: "host" | "inline" }} [options]
 * @returns {{ mode: "host" | "inline", unknown: string | null, shouldSpawn: boolean }}
 */
export function planExecutorHostSpawn({ env = process.env, defaultMode = "inline" } = {}) {
  const { mode, unknown } = resolveExecutorMode({ procEnv: env, defaultMode });
  /* 跳过标记在场 ⇒ 判决照算（unknown 提示等语义不变），只是不起进程。 */
  if (env[SKIP_EXECUTOR_HOST_ENV] === "1") {
    return { mode, unknown, shouldSpawn: false };
  }
  /* 认不出的值**不猜意图**：按 inline 起（与 Next 侧同判据），但调用方要留一行
   * 可见提示（规范硬规则 4）。`shouldSpawn` 因此只看归一化后的 mode。 */
  return { mode, unknown, shouldSpawn: mode === "host" };
}

/**
 * 按开关拉起 `scripts/executor-host.mjs`；不该起 / 起不来时返回 `null`（**不抛**）。
 *
 * 返回 `null` 的三种情形各自的含义写清，因为它们的现场完全不同：
 *   · inline（含未设 / 认不出的值）—— 正常，Next 自己就是执行宿主；
 *   · 设了 host 但入口文件不在 —— 行已经会写成 host 归属，**只能留在队列**；
 *     这一条必须让调用方说出口（`reason`），否则就是「静默什么都需要解释」；
 *   · `spawn` 本身抛（权限 / 路径）—— 同样只警告不阻断：起不来的是宿主，
 *     应用本体还能跑（用户仍看得见界面与排队数）。
 *
 * @param {{
 *   root: string,
 *   runTimestamp: string,
 *   env?: Record<string, string | undefined>,
 *   platform?: NodeJS.Platform,
 *   defaultMode?: "host" | "inline",
 *   logLine?: (message: string, level?: LogLevel) => void,
 * }} options
 * @returns {{ child: import("node:child_process").ChildProcess, stdoutFile: string, stderrFile: string } | null}
 */
export function maybeSpawnExecutorHost({
  root,
  runTimestamp,
  env = process.env,
  platform = process.platform,
  defaultMode = "inline",
  logLine = () => {},
}) {
  const plan = planExecutorHostSpawn({ env, defaultMode });
  if (plan.unknown !== null) {
    logLine(
      `${EXECUTOR_ENV_KEY}="${plan.unknown}" 不识别，按默认 inline 处理（可选：inline|host）`,
      "WARN",
    );
  }
  if (!plan.shouldSpawn) {
    return null;
  }

  /* 根的形态与入口的落点先过判据（ISSUE #3327）：`root` 必须是规范化的绝对路径，
   * `EXECUTOR_HOST_SCRIPT` 必须是根内、无父级跳转的写死相对路径。非法值显式报一批，
   * 不静默归一化、也不退回 inline。 */
  let hostScript;
  let supervisorScript;
  try {
    hostScript = resolveSpawnTarget(root, EXECUTOR_HOST_SCRIPT, "执行器宿主入口");
    supervisorScript = resolveSpawnTarget(
      root,
      EXECUTOR_HOST_SUPERVISOR_SCRIPT,
      "执行器宿主监督者入口",
    );
  } catch (error) {
    logLine(
      `✗ 拒绝拉起执行器宿主：${error instanceof Error ? error.message : String(error)}`,
      "ERROR",
    );
    return null;
  }
  if (!fs.existsSync(hostScript) || !fs.existsSync(supervisorScript)) {
    /* 设了开关而入口不在：**不退回 inline**。退回才是更坏的一档——那时已经按
     * host 归属写下的行没有任何宿主会领，而「谁该来领」这件事就从现场消失了
     * （与 `standalone-runtime.mjs` 的同款判断一致）。 */
    logLine(
      `✗ ${EXECUTOR_ENV_KEY}=host 但找不到 ${EXECUTOR_HOST_SCRIPT} 或 ` +
        `${EXECUTOR_HOST_SUPERVISOR_SCRIPT}：任务会按 host 归属写库、留在队列等不到人领` +
        "（不退回 inline）。",
      "WARN",
    );
    return null;
  }

  /* 宿主的 stdout/stderr 落**按次命名**的文件（与 nextjs-stdout/stderr 同族同
   * 处理），不接进调用方控制台：pino 的中文 warn 直接进 Windows 控制台会被按
   * GBK 解码成乱码（文件通道恒 UTF-8），且宿主逐 tick 的输出会淹没启动进度。 */
  const servicesDir = currentDirOf("services", root);
  pruneTimestampedLogs(servicesDir, EXECUTOR_HOST_LOG_PREFIXES, EXECUTOR_HOST_LOG_KEEP);
  const stdoutFile = path.join(servicesDir, `executor-host-stdout-${runTimestamp}.log`);
  const stderrFile = path.join(servicesDir, `executor-host-stderr-${runTimestamp}.log`);

  const nodeEnv =
    env["NODE_ENV"] === "production" || env["NODE_ENV"] === "test"
      ? env["NODE_ENV"]
      : "development";
  let child;
  try {
    child = spawnInGroup({
      command: process.execPath,
      /* 参数里只放写死的相对入口，变量部分（根）留在 `cwd`：即使根被打歪，
       * 也不能把任意路径塞进命令行（ISSUE #3327）。 */
      args: [EXECUTOR_HOST_SUPERVISOR_SCRIPT],
      cwd: root,
      stdoutFile,
      stderrFile,
      env: {
        ...env,
        NODE_ENV: nodeEnv,
        /* 显式回写归一化后的值：`.env` 来源时它不在 `process.env` 里，而宿主自己
         * 只认这个 key 来决定跑骨架还是运行时链——不传会出现「调用方认为 host
         * 模式、宿主起着骨架」的静默错配（ADR §14 D5）。 */
        [EXECUTOR_ENV_KEY]: plan.mode,
        // boot id 传下去，让宿主日志与调用方日志能按同一时间戳串起来。
        COMFYAPP_HOST_BOOT_ID: runTimestamp,
      },
      platform,
    });
  } catch (error) {
    logLine(
      `✗ 拉起 executor-host 失败（${
        error instanceof Error ? error.message : String(error)
      }）：任务会留在队列，` +
        `改用 inline 重启即可恢复（去掉 ${EXECUTOR_ENV_KEY} 或设成 inline）。`,
      "WARN",
    );
    return null;
  }

  logLine(
    `executor-host 已启动（supervisor PID ${child.pid ?? "?"}，${EXECUTOR_ENV_KEY}=host；` +
      "宿主退出自动重启并接管在飞任务，host 领取 claimedBy='host' 的行）",
    "OK",
  );
  logLine(`host 输出通道：${stdoutFile} / ${stderrFile}`, "INFO");
  return { child, stdoutFile, stderrFile };
}
