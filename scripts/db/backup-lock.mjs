/**
 * 备份发布跨进程互斥：同一 `data/backups` 目录同刻只允许一个发布者。
 *
 * 用锁文件 `data/backups/.backup.lock` 的 `wx` 创建做原子占位；内容记录 pid/time
 * 供排障与过期回收。拿不到锁时在短预算内等待，超时返回可读原因（不并行发布）。
 */
import fs from "node:fs";
import path from "node:path";

import { backupDir, messageOf } from "./db-backup-core-parts.mjs";

const LOCK_NAME = ".backup.lock";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_STALE_MS = 10 * 60 * 1000;
const POLL_MS = 100;

/** @param {number} ms */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** @param {string} lockFile */
function readLock(lockFile) {
  try {
    return JSON.parse(fs.readFileSync(lockFile, "utf8"));
  } catch {
    return null;
  }
}

/** @param {string} lockFile @param {number} staleMs @param {number} now */
function clearStaleLock(lockFile, staleMs, now) {
  const meta = readLock(lockFile);
  if (!meta || typeof meta !== "object") {
    // 读不出内容：可能是半写入或损坏，按过期处理前先给一点宽限。
  }
  const at = typeof meta?.at === "number" ? meta.at : 0;
  const age = now - at;
  if (age >= 0 && age < staleMs) {
    return false;
  }
  try {
    fs.rmSync(lockFile, { force: true });
    return true;
  } catch {
    return false;
  }
}

/**
 * 获取备份锁。返回释放函数；失败返回可读原因。
 * @param {string} root
 * @param {{ timeoutMs?: number, staleMs?: number, now?: () => number }} [options]
 * @returns {{ ok: true, release: () => void } | { ok: false, reason: string }}
 */
export function acquireBackupLock(root, options = {}) {
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const staleMs = options.staleMs ?? DEFAULT_STALE_MS;
  const now = options.now ?? (() => Date.now());
  const dir = backupDir(root);
  const lockFile = path.join(dir, LOCK_NAME);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    return { ok: false, reason: `无法创建备份锁目录（${messageOf(error)}）` };
  }

  const started = now();
  for (;;) {
    try {
      const fd = fs.openSync(lockFile, "wx");
      try {
        fs.writeFileSync(
          fd,
          JSON.stringify({ pid: process.pid, at: now(), host: process.env["COMPUTERNAME"] ?? "" }),
          "utf8",
        );
      } finally {
        fs.closeSync(fd);
      }
      let released = false;
      return {
        ok: true,
        release() {
          if (released) {
            return;
          }
          released = true;
          try {
            const current = readLock(lockFile);
            if (current?.pid === process.pid) {
              fs.rmSync(lockFile, { force: true });
            }
          } catch {
            /* 忽略：释放失败不覆盖主流程结果 */
          }
        },
      };
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error ? String(error.code) : "";
      if (code !== "EEXIST") {
        return { ok: false, reason: `无法创建备份锁（${messageOf(error)}）` };
      }
      const current = now();
      if (clearStaleLock(lockFile, staleMs, current)) {
        continue;
      }
      if (current - started >= timeoutMs) {
        const meta = readLock(lockFile);
        const owner = typeof meta?.pid === "number" ? `pid=${meta.pid}` : "未知持有者";
        return {
          ok: false,
          reason: `另一个备份正在进行（${owner}），为避免并发发布冲突已拒绝本次备份；稍后重试`,
        };
      }
      sleepSync(POLL_MS);
    }
  }
}
