/**
 * worktree-remove.mjs —— 收掉一棵 linked worktree：**先摘 `node_modules` 链接、确认真目录
 * 先移出目标树，再让 git 注销登记**。
 *
 * 为什么要有入口，而不是手敲两条命令：临时 worktree（`.git/wt-*` 那类）的 `node_modules`
 * 有两种链接形态 —— `mklink /J` / Node `symlink(...,"junction")` 的 junction，与 MSYS `ln -s`
 * / Node `symlink(...,"dir")` 的 symlink。**同一条外部命令对两者的结果不同**：一次
 * `cmd /c rmdir` 摘得掉 junction，对 MSYS symlink 退 145 且链接仍在；而收尾那串命令常把
 * 退出码丢掉。留下的链接随后会被 `git worktree remove --force` 顺着走进**主检出**，
 * 把依赖树删空 —— 症状是 `ls -A node_modules` 为 0，要重跑 `pnpm install` 才恢复。
 * 本入口用 Node 的 lstat / rmdir / unlink 走同一条路径，**两形结果一致**。
 *
 * 三件事，每一步的结论都来自原值：
 *   ① 按形态处理依赖（{@link unlinkDependencies} 只摘链接本体，不穿透目标；
 *      真目录先同盘 rename 到隔离区，避免 git 在 Windows/ReFS 上递归删大依赖树超时）；
 *   ② 用 **lstat** 确认链接本体真的没了（`existsSync` 对断链为假，不能当结论）；
 *   ③ 才调 `git worktree remove --force`；超时与非零退出分开报，git 半途失败时
 *      继续用 Node 删目录 + `git worktree prune` 收尾，不留「登记失效、目录还在」的
 *      prunable 半状态；成功后再删隔离区并回读链接目标仍在。
 * 摘不掉就**不摘 worktree**并退 1：宁可在临时区留一棵目录，也不拿主检出的依赖换整洁。
 *
 * 用法：`pnpm worktree:remove <worktree 路径>`（在主检出里跑；目标不能是主 worktree 自己）。
 * 退出码：0 = 收尾完成；1 = 有事实是红的（链接没摘掉 / git 注销失败且兜底未收净 /
 * 目标被删穿）；2 = 用法或前置不成立（没给路径 / 目标不在 `git worktree list` 里 / 目标就是主 worktree）。
 */
import fs from "node:fs";
import path from "node:path";

import { runGateStep } from "../launcher-core/shell.mjs";

import { unlinkDependencies } from "../gates/base-check.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = process.cwd();
const GIT_REMOVE_TIMEOUT_MS = 300_000;
const PRUNE_TIMEOUT_MS = 30_000;

/**
 * 把路径归一成正斜杠绝对路径（git 输出是正斜杠；Windows 路径比较不分大小写）。
 *
 * @param {string} p
 * @returns {string}
 */
function normalizePath(p) {
  return path.resolve(p).replaceAll("\\", "/");
}

/**
 * 比较两个路径是否指同一处。
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function samePath(a, b) {
  const left = normalizePath(a);
  const right = normalizePath(b);
  return process.platform === "win32" ? left.toLowerCase() === right.toLowerCase() : left === right;
}

/** `git worktree list --porcelain` 里登记在案的路径；第一条是主 worktree。 */
function listWorktrees() {
  const res = runGateStep(
    "git",
    ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"],
    {
      cwd: ROOT,
      timeoutMs: 30_000,
      echo: false, // 清单按行解析，回显不得掺进 stdout
    },
  );
  if (res.status !== 0) {
    return null;
  }
  const entries = [];
  for (const line of res.stdout.split("\n")) {
    if (line.startsWith("worktree ")) {
      entries.push(line.slice("worktree ".length).trim());
    }
  }
  return entries;
}

/**
 * 链接本体还在不在：`existsSync` 对断链为假，所以只认 lstat。
 *
 * @param {string} link
 * @returns {boolean}
 */
function linkStillThere(link) {
  try {
    fs.lstatSync(link);
    return true;
  } catch {
    return false;
  }
}

/**
 * 统一前缀的输出；所有正常读数都走这一处，避免散落多份 same-format 拼串。
 *
 * @param {string} message
 */
function log(message) {
  writeStdout(`[worktree-remove] ${message}\n`);
}

/**
 * 0/1/2 三种退码，原文写出去；不吞退出码。
 *
 * @param {number} code
 * @param {string} message
 * @returns {number}
 */
function fail(code, message) {
  process.stderr.write(`[worktree-remove] ✗ ${message}\n`);
  return code;
}

/**
 * 把 git worktree remove 的失败形态分开说：超时 / 没跑起来 / 非零退出 / 无退出码。
 * 超时是 `spawnSync` 的 ETIMEDOUT（`status` 为 null），不许再落成「退 未知」。
 *
 * @param {{ timedOut?: boolean, timeoutMs?: number, outcome?: string, status?: number | null,
 *           errorCode?: string | null, signal?: string | null, stderr?: string }} result
 * @returns {string}
 */
export function describeGitRemoveFailure(result) {
  if (result.timedOut === true) {
    const seconds = Math.round((result.timeoutMs ?? GIT_REMOVE_TIMEOUT_MS) / 1000);
    return `git worktree remove --force 超时（${seconds}s 预算，子进程已回收）`;
  }
  if (result.outcome === "aborted") {
    return `git worktree remove --force 没跑起来（${result.errorCode ?? result.signal ?? "未知原因"}）`;
  }
  if (typeof result.status === "number") {
    const detail = (result.stderr ?? "").trim();
    return `git worktree remove --force 退 ${result.status}${detail ? `：${detail}` : ""}`;
  }
  return "git worktree remove --force 没拿到退出码（既不是超时，也不是非零退出）";
}

/**
 * 递归删目录并回读：`lstat` 还在就是失败，异常文本不当作「已删净」。
 *
 * @param {string} dir
 * @returns {boolean}
 */
function removeDirectory(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* 下面按 lstat 回读结论。 */
  }
  return !linkStillThere(dir);
}

/**
 * 把真实 `node_modules` 目录同盘挪到隔离区：rename 不走递归删除，秒级完成，
 * 随后 git 注销 worktree 不再需要吞掉整棵大依赖树。
 *
 * @param {string} target
 * @param {string} link
 * @returns {{ ok: true, path: string } | { ok: false, error: string }}
 */
function quarantineDependencies(target, link) {
  const base = `${target}.node_modules-trash-${process.pid}-${Date.now()}`;
  for (let i = 0; i < 20; i += 1) {
    const candidate = i === 0 ? base : `${base}-${i}`;
    if (linkStillThere(candidate)) {
      continue;
    }
    try {
      fs.renameSync(link, candidate);
      return { ok: true, path: candidate };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
  return { ok: false, error: `隔离目录连续重名：${base}` };
}

/**
 * 兜底失败且目标目录还在时，把隔离的依赖放回原处，保持原 worktree 可用。
 *
 * @param {string | null} quarantine
 * @param {string} target
 * @returns {boolean}
 */
function restoreQuarantine(quarantine, target) {
  if (!quarantine) {
    return true;
  }
  const link = path.join(target, "node_modules");
  if (!linkStillThere(target) || linkStillThere(link)) {
    return false;
  }
  try {
    fs.renameSync(quarantine, link);
    return true;
  } catch {
    return false;
  }
}

/**
 * 本机命令形态的删除出口（可直接复制执行）。
 *
 * @param {string} dir
 * @returns {string}
 */
function removeCommand(dir) {
  return process.platform === "win32"
    ? `Remove-Item -LiteralPath "${dir}" -Recurse -Force`
    : `rm -rf -- "${dir}"`;
}

/**
 * 失败时给一条可执行的后续清理出口。
 *
 * @param {string} target
 * @param {string | null} quarantine
 * @returns {string}
 */
function manualCleanupHint(target, quarantine) {
  const commands = [removeCommand(target)];
  if (quarantine) {
    commands.push(removeCommand(quarantine));
  }
  return `手工清理出口：先 \`git worktree prune\` 注销失效登记，再 ${commands.join("；")}`;
}

/**
 * @param {string | null} target
 * @returns {boolean | null} null = 取不到清单（没结论）
 */
function targetRegistered(target) {
  if (!target) {
    return false;
  }
  const worktrees = listWorktrees();
  if (!worktrees) {
    return null;
  }
  return worktrees.some((p) => samePath(p, target));
}

/** 目标目录已删后，把失效的 worktree 登记 prune 掉；回执不算结论，下面还要独立回读。 */
function pruneWorktrees() {
  return runGateStep("git", ["worktree", "prune"], {
    cwd: ROOT,
    timeoutMs: PRUNE_TIMEOUT_MS,
    echo: false,
  });
}

/**
 * @param {Array<string>} argv 不含 node 与脚本名
 * @returns {number} 退出码
 */
function main(argv) {
  const raw = argv[0];
  if (!raw || raw.startsWith("-")) {
    process.stderr.write(
      "用法：pnpm worktree:remove <worktree 路径>\n" +
        "  先摘 `<路径>/node_modules` 链接（真目录先隔离），再 `git worktree remove --force`。\n",
    );
    return 2;
  }
  const target = path.resolve(raw);
  const worktrees = listWorktrees();
  if (!worktrees) {
    return fail(1, `取不到 worktree 清单（在 ${ROOT} 跑 \`git worktree list\` 失败了）`);
  }
  const registered = worktrees.find((p) => samePath(p, target));
  if (!registered) {
    return fail(
      2,
      `目标 ${target} 不在 \`git worktree list\` 里 —— 已注销就用 \`git worktree prune\`，` +
        "别直接删目录",
    );
  }
  const mainWorktree = worktrees[0];
  if (mainWorktree && samePath(mainWorktree, target)) {
    return fail(2, `目标是主 worktree 本身（${target}）：这里只收 linked worktree`);
  }
  if (!fs.existsSync(target)) {
    return fail(2, `目标目录不存在（${target}）：登记还在就用 \`git worktree prune\``);
  }

  const link = path.join(target, "node_modules");
  let stat = null;
  try {
    stat = fs.lstatSync(link);
  } catch {
    /* 没有 node_modules：下面按「无需摘链」继续。 */
  }
  let linkTarget = null;
  let quarantine = null;
  let linkMode = "无";
  if (stat?.isSymbolicLink()) {
    linkTarget = path.resolve(path.dirname(link), fs.readlinkSync(link));
    log(`摘链接（只摘链接本体）：${link}`);
    const removed = unlinkDependencies(link);
    if (!removed || linkStillThere(link)) {
      /* 摘不掉就不摘 worktree：`git worktree remove --force` 会穿链接删进目标。 */
      return fail(1, `链接没摘掉（${link}）⇒ **跳过 worktree 清理**，请手工处理这个链接后重跑`);
    }
    linkMode = "已摘";
  } else if (stat) {
    log(`${link} 是真目录，不是链接 ⇒ 先移出同盘隔离区（随后由 Node 按需递归删除）`);
    const moved = quarantineDependencies(target, link);
    if (!moved.ok) {
      return fail(
        1,
        `隔离 node_modules 真目录失败（${link}）：${moved.error} ⇒ **跳过 worktree 清理**，未调用 git`,
      );
    }
    quarantine = moved.path;
    log(`已隔离 node_modules：${quarantine}`);
    linkMode = "真目录已隔离";
  }

  const removed = runGateStep("git", ["worktree", "remove", "--force", target], {
    cwd: ROOT,
    timeoutMs: GIT_REMOVE_TIMEOUT_MS,
    echo: false, // 结果按退出码与 stderr 转述，回显不得掺进 stdout
  });
  if (removed.status === 0) {
    /* git 报成功但目录还在时兜底 —— 此时链接已摘、真目录已隔离，递归删不会穿进任何目标。 */
    if (!removeDirectory(target)) {
      return fail(1, `worktree 目录没收干净：${target}。${manualCleanupHint(target, quarantine)}`);
    }
  } else {
    const originalFailure = describeGitRemoveFailure(removed);
    log(`注意：${originalFailure} ⇒ 依赖已安全处理，改由 Node 删除目录并 prune 登记收尾`);
    if (!removeDirectory(target)) {
      const restored = restoreQuarantine(quarantine, target);
      const quarantineLeft = restored ? null : quarantine;
      return fail(
        1,
        `${originalFailure}；目标目录删不掉（${target}）${restored ? "，node_modules 已放回" : ""}。${manualCleanupHint(target, quarantineLeft)}`,
      );
    }
    const pruned = pruneWorktrees();
    const stillRegistered = targetRegistered(target);
    if (pruned.status !== 0 || stillRegistered !== false) {
      return fail(
        1,
        `${originalFailure}；目标目录已删但 worktree 登记未注销（prune 退 ${pruned.status ?? "未知"}）。${manualCleanupHint(target, quarantine)}`,
      );
    }
    log("git 收尾失败已兜底：目标目录已删、`git worktree prune` 已注销登记");
  }

  if (quarantine && !removeDirectory(quarantine)) {
    return fail(
      1,
      `worktree 已注销，但隔离的 node_modules 未删净：${quarantine}。执行：${removeCommand(quarantine)}`,
    );
  }
  if (linkStillThere(target)) {
    return fail(1, `worktree 目录没收干净：${target}。${manualCleanupHint(target, null)}`);
  }
  if (linkTarget && !fs.existsSync(linkTarget)) {
    return fail(1, `链接目标被删穿了：${linkTarget}（这条链接不该被穿透）`);
  }
  const linkSuffix = linkTarget ? ` | 目标仍在=${linkTarget}` : "";
  const quarantineSuffix = quarantine ? " | node_modules=已删" : "";
  log(`✓ 收尾完成 | worktree=${target} | 链接=${linkMode}${linkSuffix}${quarantineSuffix}`);
  return 0;
}

// `process.exitCode` 而不是 `process.exit`：后者会截断尚未 flush 的 stdout（`no-process-exit`）。
if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = main(scriptArgs());
}
