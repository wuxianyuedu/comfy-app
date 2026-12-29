#!/usr/bin/env node
/**
 * `executor-host-supervisor.mjs` — 执行器宿主的常驻监督者。
 *
 * 为什么需要这一层：宿主是长任务的执行者，进程中途退出（渲染 OOM、外部误杀、
 * 运行时图加载失败）时，旧口径是「入口打一行 host exited，不降级不重启」，
 * 结果在飞任务停在半路、排队行也没有可见出口。这一层把「宿主退出」变成确定的
 * 处置：退出即按退避重启，由新宿主在 boot 时按 promptId 向 ComfyUI 接管在飞任务
 * （`reapStaleRunningTasks` 对 host 片取消 60s 年龄门槛）。
 *
 * 为什么不把重启逻辑放进各个启动入口：四个入口里 `dev.mjs` / `start.mjs` 都阻塞在
 * `spawnSync(next)` 上，事件循环不转，子进程 `exit` 回调不会执行；而 `dev-launcher`
 * 与 `standalone-runtime` 的事件循环形态又各自不同。监督者作为独立进程由
 * `maybeSpawnExecutorHost` / `standalone-runtime` 统一起起，四条入口一次覆盖，
 * 且宿主与监督者在同一个进程组里（POSIX 组回收 / Windows `taskkill /T` 都能收整树）。
 *
 * 退出码：监督者只在自己收到终止信号时退出 0；宿主退出由本进程自动重启并留读数。
 * 环境变量：
 *   COMFY_EXECUTOR            归一化后的模式；只有 `host` 才真正拉起运行时宿主
 *   COMFYAPP_HOST_BOOT_ID     首轮 boot id（重启后追加 `-rN`）
 *   COMFYAPP_HOST_LOG         宿主编排日志（默认 `log/current/services/executor-host.log`）
 *   COMFYAPP_HOST_RESTART_DELAY_MS 首次重启等待毫秒（默认 250；测试可调小）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawn } from "node:child_process";

const ROOT = process.cwd();
const HOST_SCRIPT = path.join("scripts", "executor-host.mjs");

/** 首次重启等待（毫秒）。退避上限 30s；宿主稳定运行过 60s 后重置到首次档。 */
const BASE_DELAY_MS = parseDelayMs(process.env["COMFYAPP_HOST_RESTART_DELAY_MS"], 250);
const MAX_DELAY_MS = 30_000;
const STABLE_UPTIME_MS = 60_000;

const logPath =
  process.env["COMFYAPP_HOST_LOG"] ??
  path.join(ROOT, "log", "current", "services", "executor-host.log");
const childPidFile = process.env["COMFYAPP_HOST_PID_FILE"] ?? null;
const baseBootId = process.env["COMFYAPP_HOST_BOOT_ID"] ?? Date.now().toString(36);

/** 把当前宿主 PID 写给入口侧：监督者若被外部硬杀，入口据此回收遗留宿主再重启。 */
function writeChildPid(/** @type {number | undefined} */ pid) {
  if (!childPidFile || pid === undefined) {
    return;
  }
  try {
    fs.mkdirSync(path.dirname(childPidFile), { recursive: true });
    fs.writeFileSync(childPidFile, String(pid), "utf8");
  } catch {
    /* 读数文件写失败不影响重启主路径 */
  }
}

/** @param {number | undefined} pid */
function clearChildPid(pid) {
  if (!childPidFile) {
    return;
  }
  try {
    if (fs.readFileSync(childPidFile, "utf8").trim() === String(pid)) {
      fs.rmSync(childPidFile, { force: true });
    }
  } catch {
    /* 文件不在就无需清理 */
  }
}

/** @param {unknown} raw @param {number} fallback @returns {number} */
function parseDelayMs(raw, fallback) {
  const value = Number.parseInt(String(raw ?? ""), 10);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
}

function localStamp() {
  const d = new Date();
  /** @param {number} n */
  const p2 = (n) => String(n).padStart(2, "0");
  /** @param {number} n */
  const p3 = (n) => String(n).padStart(3, "0");
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}.${p3(d.getMilliseconds())}`;
}

/**
 * 监督者读数同时落编排日志与自己的 stdout（stdout 由入口重定向到按次日志）。
 * @param {string} message
 * @returns {void}
 */
function note(message) {
  const line = `[${localStamp()}] [INFO] [executor-host-supervisor] ${message}`;
  process.stdout.write(`${line}\n`);
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, `${line}\n`, "utf8");
  } catch {
    /* 日志写失败不拖垮重启循环（与宿主 writeLine 同待遇） */
  }
}

/**
 * 计算下一次重启前的等待：短命连续退出按 2 倍退避封顶 30s，稳定运行后复位。
 * @param {number} attempt 第几次重启（从 1 起）
 * @param {number} uptimeMs 上一轮宿主存活时长
 * @returns {number}
 */
function nextRestartDelayMs(attempt, uptimeMs) {
  if (uptimeMs >= STABLE_UPTIME_MS) {
    return BASE_DELAY_MS;
  }
  const shifted = BASE_DELAY_MS * 2 ** Math.max(0, attempt - 1);
  return Math.min(shifted, MAX_DELAY_MS);
}

/** @type {import("node:child_process").ChildProcess | null} */
let child = null;
let attempt = 0;
let stopping = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let restartTimer = null;

function spawnHost() {
  if (stopping) {
    return;
  }
  attempt += 1;
  const bootId = attempt === 1 ? baseBootId : `${baseBootId}-r${attempt}`;
  const startedAt = Date.now();
  let current;
  try {
    current = spawn(process.execPath, [HOST_SCRIPT], {
      cwd: ROOT,
      env: { ...process.env, COMFYAPP_HOST_BOOT_ID: bootId },
      stdio: "inherit",
      windowsHide: true,
      shell: false,
    });
  } catch (error) {
    note(
      `spawn host FAILED attempt=${attempt}：${error instanceof Error ? error.message : String(error)}`,
    );
    scheduleRestart(attempt, 0);
    return;
  }
  child = current;
  writeChildPid(current.pid);
  note(`starting host attempt=${attempt} pid=${current.pid ?? "?"} bootId=${bootId}`);
  /** `exit` 在正常退出时触发；起不来（spawn 失败）只有 `error` + `close`，
   *  统一用 `close` 收口，避免「起不来就再也不重启」的静默停摆。 */
  current.on("close", (code, signal) => {
    clearChildPid(current.pid);
    if (child === current) {
      child = null;
    }
    if (stopping) {
      return;
    }
    const uptimeMs = Date.now() - startedAt;
    const delayMs = nextRestartDelayMs(attempt, uptimeMs);
    note(
      `host exited pid=${current.pid ?? "?"} code=${code ?? "null"} signal=${signal ?? "null"} ` +
        `uptimeMs=${uptimeMs} attempt=${attempt} nextDelayMs=${delayMs}`,
    );
    scheduleRestart(attempt, uptimeMs);
  });
  current.on("error", (error) => {
    /* spawn 失败时 `close` 仍会到（见上）；这里只留一行原因，不重复排重启。 */
    note(`host spawn error pid=${current.pid ?? "?"}：${error.message}`);
  });
}

/** @param {number} usedAttempt @param {number} uptimeMs */
function scheduleRestart(usedAttempt, uptimeMs) {
  if (stopping) {
    return;
  }
  const delayMs = nextRestartDelayMs(usedAttempt, uptimeMs);
  restartTimer = setTimeout(() => {
    restartTimer = null;
    spawnHost();
  }, delayMs);
}

/**
 * 收到终止信号：停掉重启定时器，让当前宿主随进程组一起被入口回收。
 * @param {string} signal
 * @returns {void}
 */
function stop(signal) {
  stopping = true;
  if (restartTimer !== null) {
    clearTimeout(restartTimer);
    restartTimer = null;
  }
  note(`supervisor stopping sig=${signal} childPid=${child?.pid ?? "none"}`);
  process.exit(0);
}

process.on("SIGTERM", () => {
  stop("SIGTERM");
});
process.on("SIGINT", () => {
  stop("SIGINT");
});

const mode = String(process.env["COMFY_EXECUTOR"] ?? "")
  .trim()
  .toLowerCase();
if (mode !== "host") {
  note(`COMFY_EXECUTOR=${JSON.stringify(mode)} 非 host：监督者不拉起宿主，直接退出`);
  process.exit(0);
}

spawnHost();
