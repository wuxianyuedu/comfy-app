#!/usr/bin/env node
/* sequential-await: 逐个 pid 回收要按序等到确认，并发会让回收读数交错 */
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
 * 同步起 Next 的调用上，事件循环不转，子进程 `exit` 回调不会执行；而 `dev-launcher`
 * 与 `standalone-runtime` 的事件循环形态又各自不同。监督者作为独立进程由
 * `maybeSpawnExecutorHost` / `standalone-runtime` 统一起起，四条入口一次覆盖，
 * 且宿主与监督者在同一个进程组里（POSIX 组回收 / Windows `taskkill /T` 都能收整树）。
 *
 * **重启前必须先把上一轮宿主的在飞子进程收干净**：宿主是被强杀 / 崩溃走掉的话，
 * 它用 `spawn` 拉起的 comfy-cli 不会被带走（POSIX 被 init 收养、Windows 父进程终止后
 * 子进程默认存活），于是旧的一轮还在吃显存，新宿主又领下一条任务 —— 同机双跑。
 * 那时「按旧宿主 pid 整树回收」也抓不到它们（它们已经不在旧宿主下面），所以宿主自己
 * 把在飞子进程的 pid 记在跨进程账本（`src/lib/comfyui/cli-procs-ledger.ts`），
 * 本进程照单逐个整树回收，**收完再起新宿主**。
 *
 * 退出码：监督者只在自己收到终止信号时退出 0；宿主退出由本进程自动重启并留读数。
 * 环境变量：
 *   COMFY_EXECUTOR            归一化后的模式；只有 `host` 才真正拉起运行时宿主
 *   COMFYAPP_HOST_BOOT_ID     首轮 boot id（重启后追加 `-rN`）
 *   COMFYAPP_HOST_LOG         宿主编排日志（默认 `log/current/services/executor-host.log`）
 *   COMFYAPP_HOST_CLI_PROCS   在飞子进程账本（默认 `log/current/services/executor-host-cli-procs.json`）
 *   COMFYAPP_HOST_RESTART_DELAY_MS 首次重启等待毫秒（默认 250；测试可调小）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { writeStdout } from "../lib/gate.mjs";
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
/* 在飞子进程账本：宿主写、本进程读（见文件头）。路径只在这里算一次，再经 env 传给
 * 宿主 —— 两侧各按自己的 cwd 拼一遍，换了启动形态（standalone 的 APP_ROOT）就会对不上。
 * 缺省落在宿主日志的同目录（`COMFYAPP_HOST_LOG` 被测试指到 tmpdir 时账本也跟着走，
 * 不会把仓库的 `log/` 写脏）。 */
const cliProcsLedgerPath =
  process.env["COMFYAPP_HOST_CLI_PROCS"] ??
  path.join(path.dirname(logPath), "executor-host-cli-procs.json");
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
  writeStdout(`${line}\n`);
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

/** 读宿主写下的在飞子进程账本；缺失 / 损坏一律当空（宿主可能根本没起过）。 */
function readCliProcs() {
  let raw;
  try {
    raw = fs.readFileSync(cliProcsLedgerPath, "utf8");
  } catch {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  return parsed
    .filter(
      (row) =>
        row !== null &&
        typeof row === "object" &&
        typeof row.pid === "number" &&
        Number.isInteger(row.pid) &&
        row.pid > 0,
    )
    .map((row) => row.pid);
}

/** 清账：这批 pid 已经由本函数收过（或本来就已退出），宿主起来会从空账重新记。 */
function clearCliProcs() {
  try {
    fs.rmSync(cliProcsLedgerPath, { force: true });
  } catch {
    /* 清账失败不阻断重启：下一轮重启前照旧照单回收（repeat 回收是无害的） */
  }
}

/** 逐个回收给定的 pid（整树，硬规则 3 的唯一出口），返回实际收掉的条数。
 *
 *  **为什么必须逐个 pid 收而不是「按旧宿主 pid 收整棵树」**：宿主走掉之后它那几个
 *  子进程已经不在它下面了（POSIX 被 init 收养、Windows 父进程终止后存活），`kill
 *  -pgid 旧宿主 / taskkill /PID 旧宿主 /T` 谁也抓不到。账本是唯一还认得出它们的线索。
 *
 *  回收失败（进程本就已退 / 权限不足）只记录不阻断重启：卡在这里等一个收不掉的
 *  进程，比「少收一个」更坏 —— 宿主的领取循环会停在那里。
 * @param {number[]} pids
 * @returns {Promise<number>} */
async function reapPids(pids) {
  /* 惰性 import：`port-reap.mjs` 的加载链不短（进程探测 / 编排器 / 可执行件解析）。
   * 把它放到模块顶层会在**每次启动**都付一遍 —— 而绝大多数重启的账本是空的、根本
   * 走不到这里；那条延迟会把「监督者起了、宿主却还没来得及出声」的窗口拉长，
   * `standalone-runtime` 那种「桩 server 几百毫秒就收尾」的现场就会输掉这一跳。 */
  const { reapProcessTree } = await import("./port-reap.mjs");
  let reaped = 0;
  for (const pid of pids) {
    const result = await reapProcessTree({ pid, detached: false, force: true });
    if (result.ok) {
      reaped += 1;
    }
    note(`reap stale cli pid=${pid} → ${result.via}`);
  }
  clearCliProcs();
  note(`stale cli procs reaped=${reaped}/${pids.length}（上一轮宿主遗留的在飞子进程）`);
  return reaped;
}

/** 「先回收、再继续」的唯一装配点：**账本为空时同步调用 `next`**。
 *
 *  为什么要在空账时走同步：绝大多数重启的账本是空的（上一轮是正常退出的 / 宿主还没
 *  起过子进程）。把一次「什么都没做」的回收排成微任务，等于给每次启动插一段无谓的
 *  延迟 —— 而入口侧（`standalone-runtime.mjs`）在桩件下几百毫秒就收尾，这段延迟会
 *  让它看见「监督者起了、宿主却还没来得及出声」。
 * @param {() => void} next 收完之后要做的事（排重启 / 起首轮宿主） */
function afterStaleCliProcsReaped(next) {
  const pids = readCliProcs();
  if (pids.length === 0) {
    clearCliProcs();
    next();
    return;
  }
  void reapPids(pids)
    .catch((/** @type {unknown} */ error) => {
      note(
        `reap stale cli procs FAILED：${error instanceof Error ? error.message : String(error)}`,
      );
    })
    .then(() => {
      next();
    });
}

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
      /* 账本路径显式透传：宿主按同一份路径写，本进程按同一份读 —— 两侧各按自己的
       * cwd 拼一遍，换了启动形态（standalone 的 APP_ROOT）就会对不上。 */
      env: {
        ...process.env,
        COMFYAPP_HOST_BOOT_ID: bootId,
        COMFYAPP_HOST_CLI_PROCS: cliProcsLedgerPath,
      },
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
    /* 先回收上一轮遗留的在飞子进程，**收完再排重启**：新宿主一起就会去领下一条任务，
     * 那时旧的那一轮还在吃显存就是同机双跑（`MAX_CONCURRENCY=1` 的全局语义也被打破）。 */
    afterStaleCliProcsReaped(() => {
      scheduleRestart(attempt, uptimeMs);
    });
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

/* 首轮启动前也照单回收一次：监督者自己被外部硬杀后由入口重启时，上一轮的宿主虽然
 * 已随 pid 文件被收走，但它那几个 comfy-cli 子进程还在（账本仍在盘上）。 */
afterStaleCliProcsReaped(() => {
  spawnHost();
});
