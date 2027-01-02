#!/usr/bin/env node
// `git commit` 的**受控执行器**（ISSUE #5579）。
//
// 为什么不能直接用 `spawnSync`：Node 的 `timeout` 只杀直接子进程（`git.exe`），
// pre-commit 钩子的进程树（sh → node → 各判据）不会跟着死；钩子继续跑完时
// 提交会**实际落地**，而 ship 已经把 `status=null` 念成「门槛拦下」——读数与事实
// 相反。本执行器用异步 spawn 拿到 pid，到点后按硬规则 3 的唯一入口
// `kill-process-tree` 回收整棵树，再回读 HEAD 给出事实：
//   · HEAD 前进 ⇒ timeout_committed（提交落地，不是红）
//   · HEAD 未前进 ⇒ timed_out（预算到点、已回收，NOT_RUN）
//
// 输出：一行 JSON（stdout）。字段：outcome / status / headBefore / headAfter /
// stdout / stderr / reaped / reapVia / timeoutMs。ship-exec 的 `makeRunner`
// 解析它并映射回既有 ExecResult（`git commit` 的调用形状不变）。
import { spawn } from "node:child_process";
import process from "node:process";
import { runGateStep } from "../lib/proc.mjs";
import { writeStdout } from "../lib/gate.mjs";

const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_KILL_GRACE_MS = 10_000;

/**
 * @param {string} name 环境变量名
 * @param {number} fallback 缺省 / 非法值回落
 * @returns {number} 毫秒
 */
function envMs(name, fallback) {
  const raw = process.env[name] ?? "";
  const n = Number.parseInt(raw, 10);
  return Number.isInteger(n) && n >= 1000 ? n : fallback;
}

const TIMEOUT_MS = envMs("SHIP_COMMIT_TIMEOUT_MS", DEFAULT_TIMEOUT_MS);
const KILL_GRACE_MS = envMs("SHIP_COMMIT_KILL_GRACE_MS", DEFAULT_KILL_GRACE_MS);
const message = Buffer.from(process.env["SHIP_COMMIT_MESSAGE_B64"] ?? "", "base64").toString(
  "utf8",
);

/**
 * 透传 `git commit` 的其它旗标（ISSUE #6328）：`--rerun-ci` 的空提交必须带
 * `--allow-empty`，而受控执行器此前只重建了 `--message=` —— 旗标在包装层被丢掉，
 * 干净工作树上的 `git commit` 自然退 1，ship 把这次「没allow」读成「钩子拦下」。
 * 与消息同一形状走 B64 JSON；形状不合法就空数组，不把外部输入拼进 argv。
 * @returns {string[]}
 */
function extraCommitArgs() {
  const raw = process.env["SHIP_COMMIT_EXTRA_ARGS_B64"];
  if (!raw) {
    return [];
  }
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64").toString("utf8"));
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter(
      (item) => typeof item === "string" && item.startsWith("--") && !item.includes("\0"),
    );
  } catch {
    return [];
  }
}

const commitArgs = ["commit", ...extraCommitArgs(), `--message=${message}`];

/** 读 HEAD（失败给空串，调用方按「没读到」处理）。 */
function head() {
  try {
    const res = runGateStep("git", ["rev-parse", "HEAD"], {
      cwd: process.cwd(),
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      echo: false,
    });
    return res.ok ? res.stdout.trim() : "";
  } catch {
    return "";
  }
}

/** @param {Record<string, unknown>} payload */
function emit(payload) {
  writeStdout(`${JSON.stringify(payload)}\n`);
}

/* 钩子输出可能很大（D0 全量日志）：先等 stdout 冲出去再退出，否则 Windows 上
 * `process.exit` 会把最后那行 JSON 截断，外层只能读成「没给出可读结果」。 */
function flushAndExit() {
  writeStdout("", () => {
    process.exit(0);
  });
}

if (message.trim() === "") {
  emit({ outcome: "spawn_error", status: null, error: "缺少 SHIP_COMMIT_MESSAGE_B64" });
  flushAndExit();
}

const headBefore = head();
const child = spawn("git", commitArgs, {
  cwd: process.cwd(),
  env: process.env,
  stdio: ["ignore", "pipe", "pipe"],
  windowsHide: true,
  /* POSIX 要独立进程组，killProcessTree 才能按组回收；Windows 走 taskkill /T。 */
  detached: process.platform !== "win32",
});

let stdout = "";
let stderr = "";
let settled = false;
/* 预算到点后，close 事件是**我们杀掉它**的结果，不许再按 gate_failed 收口：
 * 真正的结论（timed_out / timeout_committed）由 timer 回读 HEAD 后给出。 */
let timingOut = false;
/** @type {NodeJS.Timeout | undefined} */
let timer;

/** @param {Record<string, unknown>} payload */
function finish(payload) {
  if (settled) {
    return;
  }
  settled = true;
  clearTimeout(timer);
  emit(payload);
  /* 钩子若没被回收干净，不让它的管道把本执行器挂住。 */
  flushAndExit();
}

timer = setTimeout(async () => {
  timingOut = true;
  let reaped = false;
  let reapVia;
  try {
    /* 与 scripts/reap-process.mjs 同一份实现（硬规则 3 唯一入口）：
     * Node 26 可直接动态加载 .ts；这里只做「按 pid 杀整棵树」这一件事。 */
    const specifier = new URL("../../src/lib/process/kill-process-tree.ts", import.meta.url).href;
    const mod = await import(specifier);
    const result = await mod.killProcessTree({
      pid: child.pid ?? 0,
      detached: process.platform !== "win32",
      force: true,
      wait: true,
    });
    reaped = result.ok;
    reapVia = result.via;
  } catch (error) {
    reapVia = `回收失败：${error instanceof Error ? error.message : String(error)}`;
  }
  /* 给 close / taskkill 一个短窗口；拿不到也照样回读 HEAD 下结论。 */
  /** @type {Promise<void>} */
  const closed = new Promise((resolve) => {
    const done = () => {
      resolve();
    };
    child.once("close", done);
    setTimeout(done, KILL_GRACE_MS);
  });
  await closed;
  const headAfter = head();
  const committed = headAfter !== "" && headAfter !== headBefore;
  finish({
    outcome: committed ? "timeout_committed" : "timed_out",
    status: null,
    headBefore,
    headAfter,
    stdout,
    stderr,
    reaped,
    reapVia,
    timeoutMs: TIMEOUT_MS,
  });
}, TIMEOUT_MS);

child.stdout.on("data", (chunk) => {
  stdout += String(chunk);
});
child.stderr.on("data", (chunk) => {
  stderr += String(chunk);
});
child.on("error", (error) => {
  finish({
    outcome: "spawn_error",
    status: null,
    error: error.message,
    headBefore,
    headAfter: head(),
    stdout,
    stderr,
    timeoutMs: TIMEOUT_MS,
  });
});
child.on("close", (code, signal) => {
  if (timingOut) {
    return;
  }
  const headAfter = head();
  const committed = headAfter !== "" && headAfter !== headBefore;
  finish({
    outcome: code === 0 || committed ? "committed" : "gate_failed",
    status: code,
    signal,
    headBefore,
    headAfter,
    stdout,
    stderr,
    reaped: false,
    timeoutMs: TIMEOUT_MS,
  });
});
