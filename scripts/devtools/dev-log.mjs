#!/usr/bin/env node
/**
 * dev-log.mjs — 启动 dev server 并把 stdout/stderr 按次命名落到 log/current/dev/。
 *
 * 为什么不用手敲 `pnpm dev 2>&1 | Tee-Object -FilePath …`：每个开发人员各写一套，
 * 落点不统一（临时目录 / 固定名），而固定名日志文件会被残留句柄锁死（硬规则 4）。
 * 这里把「启动 + 落盘」收成一条 `pnpm dev:log`，日志按次命名 + 轮转，位置固定
 * 在规范 §4 的 log/current/dev/ 分区。
 *
 * 子进程仍由 scripts/dev.mjs → dev-launcher 自己收整棵进程树（硬规则 3），
 * 本模块只负责转发信号与关闭自己的写流，不另起进程管理。
 */
import { spawn } from "node:child_process";
import { createWriteStream, mkdirSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const LOG_DIR = path.join(ROOT, "log", "current", "dev");

/**
 * 按次命名：同一秒多次启动也不撞名（加 pid）。
 * @param {string} stamp
 * @param {number} pid
 */
export function logFileName(stamp, pid) {
  return `dev-${stamp}-${pid}.log`;
}

/**
 * 去掉超过 KEEP 份的旧日志（按文件名排序，保留最新）。
 * @param {ReadonlyArray<string>} files
 * @param {number} keep
 * @param {(file: string) => void} remove
 */
export function pruneOldLogs(files, keep, remove) {
  const sorted = [...files].sort();
  for (const name of sorted.slice(0, Math.max(0, sorted.length - keep))) {
    remove(path.join(LOG_DIR, name));
  }
}

const USAGE = [
  "用法：pnpm dev:log",
  "  启动 dev server（scripts/dev.mjs）并把 stdout/stderr 按次落到 log/current/dev/。",
  "  本入口不认识任何参数：--help 打印本行；不认识的参数退 2、不启动。",
].join("\n");

/**
 * 参数契约的纯函数面（ISSUE #6377）：返回 `{code, message}` 表示拒绝执行；
 * `null` = 零参、按默认行为启动。
 *
 * @param {ReadonlyArray<string>} argv
 * @returns {{code:number, message:string} | null}
 */
export function usageFor(argv) {
  if (argv.includes("--help")) {
    return { code: 2, message: USAGE };
  }
  if (argv.length > 0) {
    return {
      code: 2,
      message: `不认识的参数：${argv.join(" ")} —— 本入口零参，见 --help。\n${USAGE}`,
    };
  }
  return null;
}

function main() {
  /* 用法契约（ISSUE #6377）：--help / 不认识的参数退 2，不拉起任何子进程 ——
   * 这里的缺省动作是「启动整套 dev server + db-sync」，静默吞旗标的代价比只读工具大。 */
  const reject = usageFor(scriptArgs());
  if (reject) {
    process.stderr.write(`${reject.message}\n`);
    return reject.code;
  }
  mkdirSync(LOG_DIR, { recursive: true });
  const stamp = new Date().toISOString().replaceAll(/[:.]/g, "-");
  const file = path.join(LOG_DIR, logFileName(stamp, process.pid));
  const out = createWriteStream(file, { flags: "a" });
  const child = spawn(process.execPath, [path.join(ROOT, "scripts", "dev.mjs")], {
    cwd: ROOT,
    stdio: ["inherit", "pipe", "pipe"],
    env: process.env,
  });

  /** @param {Buffer | string} chunk @param {NodeJS.WriteStream} stream */
  const forward = (chunk, stream) => {
    out.write(chunk);
    stream.write(chunk);
  };
  child.stdout.on("data", (chunk) => {
    forward(chunk, process.stdout);
  });
  child.stderr.on("data", (chunk) => {
    forward(chunk, process.stderr);
  });

  /** @param {NodeJS.Signals} signal */
  const stop = (signal) => {
    if (!child.killed) {
      child.kill(signal);
    }
  };
  process.on("SIGINT", () => {
    stop("SIGINT");
  });
  process.on("SIGTERM", () => {
    stop("SIGTERM");
  });

  child.on("exit", (code, signal) => {
    out.end(() => {
      writeStdout(`[dev:log] 日志：${path.relative(ROOT, file)}\n`);
      process.exit(code ?? (signal ? 1 : 0));
    });
  });
  return 0;
}

/* 只在被直接执行时启动：测试 import 纯函数不能真的拉起 dev server。 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main();
}
