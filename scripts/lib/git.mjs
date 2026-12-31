/**
 * scripts/lib/git.mjs — git 查询与仓库根定位的脚本侧公共层（＃7918）。
 *
 * `.git` 目录 / 链接工作树的解析仍走 `git-dir.mjs` 那唯一实现；本模块只在其上提供
 * 「仓库根」与「一次 git 读取」的统一入口，避免各脚本再各写一份 `runGateStep("git", …)`。
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { hasGitMarker, hasInProgressMerge, resolveGitDir } from "./git-dir.mjs";
import { runGateStep } from "./proc.mjs";

export { hasInProgressMerge, resolveGitDir };

/**
 * 从 `start` 向上找带 `.git` 标记的目录；找不到回 `null`。
 * 只用于定位仓库根（轻量、不起 git 进程），不用于解析 git 目录本身。
 *
 * @param {string} [start]
 * @returns {string | null}
 */
export function findRepoRoot(start = import.meta.dirname) {
  let dir = path.resolve(start);
  try {
    if (fs.statSync(dir).isFile()) {
      dir = path.dirname(dir);
    }
  } catch {
    /* 目录不存在时仍按路径向上找 */
  }
  while (true) {
    if (hasGitMarker(dir)) {
      return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) {
      return null;
    }
    dir = parent;
  }
}

/**
 * 仓库根（`scripts/**` 下调用时向上找到 `.git`；找不到时退回 `scripts/**` 的 `../..`）。
 *
 * @param {string} [start]
 * @returns {string}
 */
export function repoRoot(start = import.meta.dirname) {
  return findRepoRoot(start) ?? path.resolve(start, "..", "..");
}

/**
 * 同步跑一次 git，返回 `runGateStep` 的三态结果（默认不回显，适合机器解析）。
 *
 * @param {string[]} args
 * @param {{cwd?: string, timeoutMs?: number, echo?: boolean, stdio?: import("node:child_process").StdioOptions, input?: string, maxBuffer?: number}} [options]
 * @returns {ReturnType<typeof runGateStep>}
 */
export function runGit(args, options = {}) {
  const {
    cwd = process.cwd(),
    timeoutMs = 30_000,
    echo = false,
    stdio = "pipe",
    input,
    maxBuffer,
  } = options;
  return runGateStep("git", args, {
    cwd,
    timeoutMs,
    echo,
    stdio,
    ...(input === undefined ? {} : { input }),
    ...(maxBuffer === undefined ? {} : { maxBuffer }),
  });
}

/**
 * git 文本读取：成功回 `{ ok: true, out }`，起不来 / 非零回 `{ ok: false, out: "" }`。
 * 与 `check-deps-freshness.mjs` 原先那份局部 helper 同形，供调用方无痛替换。
 *
 * @param {string[]} args
 * @param {{cwd?: string, timeoutMs?: number}} [options]
 * @returns {{ok: boolean, out: string}}
 */
export function gitText(args, options = {}) {
  const cwd = options.cwd;
  if (typeof cwd !== "string" || cwd === "") {
    return { ok: false, out: "" };
  }
  const res = runGit(args, {
    cwd,
    timeoutMs: options.timeoutMs ?? 30_000,
    echo: false,
    stdio: ["ignore", "pipe", "ignore"],
  });
  if (res.error || res.status !== 0) {
    return { ok: false, out: "" };
  }
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  return { ok: true, out: res.stdout ?? "" };
}
