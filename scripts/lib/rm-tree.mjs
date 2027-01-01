/**
 * rm-tree.mjs —— 「整树删除、失败要留声」的唯一出口。
 *
 * 为什么不是裸 `rmSync(dir, { recursive: true, force: true })`：Windows 上
 * `git init` / `git add` 会在 `.git/objects` 里落**只读**对象文件，`fs.rmSync`
 * 对只读文件退 EPERM，递归删除**半途而废** —— 剩下的那一半目录就是泄漏
 * （实测 `%TEMP%/comfy-ship-merge-state-*` 单棵 110MB+，本机积到 1GB）。
 * `force: true` 只吞 ENOENT，吞不了 EPERM / EBUSY。
 *
 * 这里的打法：先按原样删；失败就把全树 chmod 成可写（目录 0o777 / 文件 0o666）
 * 再删，最多重试 `attempts` 轮。每一跳的失败原因都交回给调用方 —— 调用方负责
 * 在 stderr 留一行（不静默），并把「怎么扫残留」指给使用者。
 */
import fs from "node:fs";
import path from "node:path";

/** 同步等 `ms` 毫秒（`Atomics.wait` 的超时形态；删除重试要留在同步调用栈里）。
 *
 * @param {number} ms
 */
function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** 全树 best-effort chmod：目录 0o777、文件 0o666；任何一格失败都不抛（删除那一跳会如实报）。
 *
 * @param {string} dir
 */
function chmodTreeWritable(dir) {
  try {
    fs.chmodSync(dir, 0o777);
  } catch {
    /* 目录本身 chmod 不动：交给删除那一跳如实报错。 */
  }
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const child = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      chmodTreeWritable(child);
      continue;
    }
    try {
      fs.chmodSync(child, 0o666);
    } catch {
      /* 同上：留给删除那一跳报。 */
    }
  }
}

/**
 * 删除一棵目录树：先按原样删，EPERM / EBUSY 一族就 chmod 全树可写后重试。
 *
 * @param {string} dir
 * @param {{ attempts?: number, delayMs?: number }} [options]
 * @returns {{ ok: boolean, error: string | null }} `ok: false` 时 `error` 是最后一轮的原因
 */
export function removeTreeWithRetry(dir, { attempts = 3, delayMs = 250 } = {}) {
  let lastError = null;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return { ok: true, error: null };
    } catch (error) {
      lastError =
        error instanceof Error
          ? `${"code" in error ? String(/** @type {{code?: unknown}} */ (error).code) : ""} ${error.message}`.trim()
          : String(error);
      if (attempt < attempts) {
        chmodTreeWritable(dir);
        sleepSync(delayMs);
      }
    }
  }
  return { ok: false, error: lastError ?? "unknown" };
}
