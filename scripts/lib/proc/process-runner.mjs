/* sequential-await: 并发池按共享索引逐项领取，等待仅限本执行道任务 */
/**
 * 工具脚本的异步子进程统一执行器：超时、退出码、错误输出、整树回收与并发上限。
 *
 * 与 `scripts/launcher-core/shell.mjs` 的同步门禁执行器互补：这里给需要并发或
 * 整树回收的工具脚本用，全部调用都记入 `stats.cjs` 的读数账。
 */
import { spawn } from "node:child_process";
import { performance } from "node:perf_hooks";

import { killProcessTree } from "../../../src/lib/process/kill-process-tree.ts";
import procStats from "./stats.cjs";

const { noteSpawn } = procStats;
const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_MAX_OUTPUT = 64 * 1024 * 1024;

/**
 * @typedef {object} ProcResult
 * @property {boolean} ok
 * @property {number | null} status
 * @property {NodeJS.Signals | null} signal
 * @property {NodeJS.ErrnoException | null} error
 * @property {string | null} errorCode
 * @property {boolean} timedOut
 * @property {number} timeoutMs
 * @property {number} elapsedMs
 * @property {string} stdout
 * @property {string} stderr
 * @property {"ran" | "aborted"} outcome
 * @property {string} command
 * @property {string[]} args
 */

/**
 * @param {string} command
 * @param {string[]} args
 * @param {{cwd?: string, env?: NodeJS.ProcessEnv, timeoutMs?: number,
 *          maxOutputBytes?: number, input?: string | Buffer, detached?: boolean,
 *          onStdout?: (chunk: Buffer) => void, onStderr?: (chunk: Buffer) => void}} [options]
 * @returns {Promise<ProcResult>}
 */
export async function runProcess(command, args = [], options = {}) {
  const {
    cwd,
    env = process.env,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    maxOutputBytes = DEFAULT_MAX_OUTPUT,
    input,
    detached = process.platform !== "win32",
    onStdout,
    onStderr,
  } = options;
  return new Promise((resolve) => {
    const startedAt = performance.now();
    let settled = false;
    let timedOut = false;
    let stdout = "";
    let stderr = "";
    /** @type {NodeJS.Timeout | undefined} */
    let timer;
    /** @type {import("node:child_process").ChildProcess} */
    let child;
    try {
      child = spawn(command, args, {
        cwd,
        env,
        detached,
        windowsHide: true,
        shell: false,
        stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      });
    } catch (error) {
      const err = /** @type {NodeJS.ErrnoException} */ (error);
      noteSpawn(command, args, { ms: performance.now() - startedAt, timedOut: false });
      resolve({
        ok: false,
        status: null,
        signal: null,
        error: err,
        errorCode: err.code ?? null,
        timedOut: false,
        timeoutMs,
        elapsedMs: Math.round(performance.now() - startedAt),
        stdout: "",
        stderr: "",
        outcome: "aborted",
        command,
        args,
      });
      return;
    }

    /** @param {unknown} error @param {number | null} status @param {NodeJS.Signals | null} signal */
    const finish = (error, status, signal) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timer) {
        clearTimeout(timer);
      }
      const err = /** @type {NodeJS.ErrnoException | null} */ (
        error ??
        (timedOut ? Object.assign(new Error("process timed out"), { code: "ETIMEDOUT" }) : null)
      );
      const errorCode = err?.code ?? null;
      const outcome = errorCode || status === null ? "aborted" : "ran";
      const elapsedMs = Math.round(performance.now() - startedAt);
      noteSpawn(command, args, { ms: elapsedMs, status, timedOut });
      resolve({
        ok: outcome === "ran" && status === 0,
        status,
        signal: signal ?? null,
        error: err,
        errorCode,
        timedOut,
        timeoutMs,
        elapsedMs,
        stdout,
        stderr,
        outcome,
        command,
        args,
      });
    };

    timer = setTimeout(() => {
      if (settled) {
        return;
      }
      timedOut = true;
      if (child.pid) {
        void killProcessTree({ pid: child.pid, detached, force: true }).catch(() => {
          try {
            child.kill("SIGKILL");
          } catch {
            // 进程可能已退出。
          }
        });
      }
    }, timeoutMs);

    child.stdout?.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (stdout.length < maxOutputBytes) {
        stdout += buf.subarray(0, Math.max(0, maxOutputBytes - stdout.length)).toString("utf8");
      }
      onStdout?.(buf);
    });
    child.stderr?.on("data", (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (stderr.length < maxOutputBytes) {
        stderr += buf.subarray(0, Math.max(0, maxOutputBytes - stderr.length)).toString("utf8");
      }
      onStderr?.(buf);
    });
    child.on("error", (error) => {
      finish(error, null, null);
    });
    child.on("close", (status, signal) => {
      finish(null, status, signal);
    });
    if (input !== undefined) {
      child.stdin?.end(input);
    }
  });
}

/**
 * 有上限的并发池：返回一个按顺序回收结果的 map。
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} worker
 * @returns {Promise<R[]>}
 */
export async function mapLimit(items, limit, worker) {
  const width = Math.max(1, Math.min(Math.floor(Number(limit) || 1), items.length || 1));
  const results = Array.from({ length: items.length });
  const tasks = items.map((item, index) => ({ item, index }));
  let next = 0;
  /** @returns {Promise<void>} */
  const lane = async () => {
    while (next < tasks.length) {
      const task = tasks.at(next);
      next += 1;
      if (!task) {
        break;
      }
      results[task.index] = await worker(task.item, task.index);
    }
  };
  await Promise.all(Array.from({ length: width }, () => lane()));
  return results;
}

/**
 * 固定并发上限的限流器。
 * @param {number} limit
 */
export function createConcurrencyLimiter(limit) {
  const width = Math.max(1, Math.floor(Number(limit) || 1));
  let active = 0;
  /** @type {Array<() => void>} */
  const queue = [];
  const next = () => {
    active -= 1;
    const wake = queue.shift();
    if (wake) {
      wake();
    }
  };
  /**
   * @template R
   * @param {() => Promise<R>} task
   * @returns {Promise<R>}
   */
  return async function runLimited(task) {
    if (active >= width) {
      await new Promise((resolve) => {
        queue.push(() => {
          resolve(undefined);
        });
      });
    }
    active += 1;
    try {
      return await task();
    } finally {
      next();
    }
  };
}
