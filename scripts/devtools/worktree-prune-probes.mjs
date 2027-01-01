/**
 * worktree-prune-probes.mjs —— 盘点并收掉「没人认领」的 linked worktree 残留。
 *
 * 为什么要有入口：自动化探针（`tests/helpers/probe-worktree.ts` 的 `doc-probe-tree-*`、
 * `base-check.mjs` 的临时快照）在进程被强杀 / 超时截断时不走 exit hook，会在主仓上留下
 * 一条 detached 的 worktree 登记与系统临时目录里那棵树。既有的两条清理入口都盖不住它：
 * `worktree:remove` 只能单条手动点名、`ship:cleanup` 只认「已落地分支」。
 *
 * 三类可疑残留（判据只有这三条，别的一律不收）：
 *   ① `probe`          —— 路径里有一级目录以 `doc-probe-tree-` 开头（探针专用前缀，目录已不在时收法换成 prune）；
 *   ② `missing`        —— 登记在案但目录已经不在（`git worktree prune` 收得掉）；
 *   ③ `stale-detached` —— detached（没有分支）且目录 mtime 超过 `--max-age-days`。
 *
 * 默认只列计划；`--yes` 才逐条调既有执行者：`missing` 走 `git worktree prune`，其余走
 * `worktree-remove.mjs`（**不直接 prune 了事** —— 目录还在时 prune 不清，而裸删会穿链接
 * 删进主检出的依赖树，先摘链那一步只有那一份实现）。收完**回读** `git worktree list`
 * 才算数：回执不是结论。
 *
 * 被操作的仓库取 `process.cwd()`（与 `worktree:remove` 同一条口径：在主检出里跑）；
 * 收尾执行者取本脚本所在检出的那一份，两边各认一处才不会收错树。
 *
 * 用法：`pnpm worktree:prune-probes [--dry-run] [--yes] [--max-age-days N]`
 * 退出码：0 = 无残留或已收干净；1 = 有事实是红的（收不掉 / 回读仍在）；2 = 用法或前置不成立。
 */
import fs from "node:fs";
import path from "node:path";

import { EXIT, getArgValue, hasFlag, isMainModule, scriptArgs } from "../lib/cli.mjs";
import { runGateStep } from "../lib/proc.mjs";

const TAG = "[worktree:prune-probes]";

/** 探针临时树的目录名前缀（`tests/helpers/probe-worktree.ts` 的 `mkdtempSync` 用它）。 */
export const PROBE_DIR_PREFIX = "doc-probe-tree-";

/** detached 多久没动才进计划：一天以内的可能是正在跑的探针。 */
export const DEFAULT_MAX_AGE_DAYS = 7;

/** 单个 worktree 的收尾预算：真 `node_modules` 目录的递归删除可能远超 2 分钟。 */
const REMOVE_TIMEOUT_MS = 900_000;

/**
 * 解析 `git worktree list --porcelain`：空行分块，每条取路径 / 分支 / 是否 detached。
 *
 * @param {string} stdout
 * @returns {Array<{path: string, branch: string, detached: boolean, prunable: boolean}>}
 */
export function parseWorktreeList(stdout) {
  /** @type {Array<{path: string, branch: string, detached: boolean, prunable: boolean}>} */
  const entries = [];
  /** @type {{path: string, branch: string, detached: boolean, prunable: boolean} | null} */
  let current = null;
  for (const line of (stdout || "").split(/\r?\n/)) {
    if (line.startsWith("worktree ")) {
      current = {
        path: line.slice("worktree ".length).trim(),
        branch: "",
        detached: false,
        prunable: false,
      };
      entries.push(current);
    } else if (current && line.startsWith("branch ")) {
      current.branch = line.slice("branch ".length).trim();
    } else if (current && line === "detached") {
      current.detached = true;
    } else if (current && line.startsWith("prunable")) {
      current.prunable = true;
    }
  }
  return entries;
}

/**
 * 这份 worktree 是不是探针落下的那一种：路径里有一级目录带探针前缀。
 *
 * @param {string} target
 * @returns {boolean}
 */
export function isProbePath(target) {
  return path
    .resolve(target)
    .split(/[\\/]/)
    .some((seg) => seg.startsWith(PROBE_DIR_PREFIX));
}

/**
 * 出清理计划：只收三类可疑残留，主 worktree 与「有分支 / 未超龄」的一律不收。
 *
 * @param {Array<{path: string, branch: string, detached: boolean, prunable: boolean}>} entries
 * @param {{mainPath?: string | undefined, now?: number | undefined, maxAgeDays?: number | undefined}} [options]
 * @returns {Array<{path: string, kind: "probe" | "missing" | "stale-detached", action: "remove" | "prune", ageDays: number | null}>}
 */
export function classifyWorktrees(entries, options = {}) {
  const now = options.now ?? Date.now();
  const maxAgeDays = options.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  /** @type {Array<{path: string, kind: "probe" | "missing" | "stale-detached", action: "remove" | "prune", ageDays: number | null}>} */
  const rows = [];
  for (const entry of entries) {
    if (options.mainPath && path.resolve(entry.path) === path.resolve(options.mainPath)) {
      continue;
    }
    const exists = fs.existsSync(entry.path);
    const ageDays = exists
      ? Math.floor((now - fs.statSync(entry.path).mtimeMs) / 86_400_000)
      : null;
    /* 探针前缀那一判排在「目录已不在」前面：目录没了的探针树同样要收，只是收法换 prune。 */
    if (isProbePath(entry.path)) {
      rows.push({
        path: entry.path,
        kind: "probe",
        action: exists ? "remove" : "prune",
        ageDays,
      });
      continue;
    }
    if (!exists) {
      rows.push({ path: entry.path, kind: "missing", action: "prune", ageDays: null });
      continue;
    }
    if (entry.detached && ageDays !== null && ageDays > maxAgeDays) {
      rows.push({ path: entry.path, kind: "stale-detached", action: "remove", ageDays });
    }
  }
  return rows;
}

/**
 * 读一次 worktree 清单（不回显：清单按行解析）。
 *
 * @param {string} root
 */
function readWorktrees(root) {
  return runGateStep("git", ["-c", "core.quotePath=false", "worktree", "list", "--porcelain"], {
    cwd: root,
    timeoutMs: 30_000,
    echo: false,
  });
}

/**
 * @param {string} message
 */
function defaultLog(message) {
  console.log(`${TAG} ${message}`);
}

/**
 * 逐条收掉计划里的残留；回读仍在的当场点名（回执不是结论）。
 *
 * @param {{confirmed: boolean, maxAgeDays?: number | undefined, root?: string | undefined, log?: (s: string) => void}} ctx
 * @returns {number}
 */
export function runPruneProbes({ confirmed, maxAgeDays, root, log = defaultLog }) {
  const cwd = root ?? process.cwd();
  const listed = readWorktrees(cwd);
  if (listed.status !== 0) {
    log(
      `取不到 worktree 清单（\`git worktree list\` 退 ${listed.status ?? "未知"}）⇒ 这一格没有结论`,
    );
    return EXIT.UNRUN;
  }
  const entries = parseWorktreeList(listed.stdout);
  const rows = classifyWorktrees(entries, { mainPath: entries[0]?.path, maxAgeDays });
  if (rows.length === 0) {
    log(`没有可疑残留：${Math.max(entries.length - 1, 0)} 棵 linked worktree 都有人认领`);
    return EXIT.OK;
  }
  for (const row of rows) {
    const age = row.ageDays === null ? "" : ` · ${row.ageDays} 天没动`;
    log(
      `  待收 ${row.kind.padEnd(14)} ${row.path}${age} ⇒ ${row.action === "remove" ? "worktree:remove" : "git worktree prune"}`,
    );
  }
  if (!confirmed) {
    log("只读计划（dry-run）：一棵也没收；加 --yes 才逐条调用既有执行者");
    return EXIT.OK;
  }
  /** @type {number} */
  let code = EXIT.OK;
  /* 收尾执行者取**本脚本所在检出**的那一份：被测件可能跑在别的夹具仓库里（`cwd` 是夹具），
   * 而 `worktree-remove.mjs` 自己按 `process.cwd()` 认主仓 —— 两边各认一处才不会收错树。 */
  const remover = path.join(import.meta.dirname, "worktree-remove.mjs");
  for (const row of rows.filter((r) => r.action === "remove")) {
    const res = runGateStep(process.execPath, [remover, row.path], {
      cwd,
      timeoutMs: REMOVE_TIMEOUT_MS,
      echo: true,
    });
    if (res.status !== 0) {
      log(
        `收不掉：${row.path}（worktree:remove 退 ${res.status ?? "未知"}）⇒ 手工出口：pnpm worktree:remove "${row.path}"`,
      );
      code = EXIT.FAIL;
    }
  }
  if (rows.some((r) => r.action === "prune")) {
    const pruned = runGateStep("git", ["worktree", "prune"], {
      cwd,
      timeoutMs: 30_000,
      echo: false,
    });
    if (pruned.status !== 0) {
      log(`目录已不在的那几条 prune 失败（git worktree prune 退 ${pruned.status ?? "未知"}）`);
      code = EXIT.FAIL;
    }
  }
  const after = readWorktrees(cwd);
  if (after.status !== 0) {
    log("收完回读 worktree 清单失败 ⇒ 这一格没有结论");
    return EXIT.UNRUN;
  }
  const afterEntries = parseWorktreeList(after.stdout);
  const left = classifyWorktrees(afterEntries, { mainPath: afterEntries[0]?.path, maxAgeDays });
  if (left.length > 0) {
    log(`回读仍在（${left.length} 条）：${left.map((r) => r.path).join("、")}`);
    return EXIT.FAIL;
  }
  log(`已收干净：${rows.length} 条可疑残留全没了`);
  return code;
}

/**
 * 解析旗标；拼错一律退 2（不静默回落到只读档）。
 *
 * @param {string[]} argv
 * @returns {{confirmed: boolean, maxAgeDays: number | undefined, bad: string[]}}
 */
export function parseFlags(argv) {
  /** @type {string[]} */
  const bad = [];
  const raw = getArgValue(argv, "--max-age-days");
  let maxAgeDays;
  if (raw !== undefined) {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 0) {
      bad.push(`--max-age-days 只认非负数字，收到「${raw}」`);
    } else {
      maxAgeDays = n;
    }
  }
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--max-age-days") {
      i += 1;
      continue;
    }
    if (a !== "--yes" && a !== "--dry-run" && !a.startsWith("--max-age-days=")) {
      bad.push(`不认识的参数「${a}」`);
    }
  }
  return { confirmed: hasFlag(argv, "--yes"), maxAgeDays, bad };
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  const { confirmed, maxAgeDays, bad } = parseFlags(argv);
  if (bad.length > 0) {
    process.stderr.write(
      `${TAG} ✗ ${bad.join("；")}\n用法：pnpm worktree:prune-probes [--dry-run] [--yes] [--max-age-days N]\n`,
    );
    return EXIT.UNRUN;
  }
  return runPruneProbes({ confirmed, maxAgeDays, root: process.cwd() });
}

if (isMainModule(import.meta.url)) {
  process.exitCode = main(scriptArgs());
}
