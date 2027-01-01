#!/usr/bin/env node
/**
 * work-status.mjs —— 开发状态的**一张屏只读总览**（`pnpm work:status`）。
 *
 * ## 它答的那一问
 *
 * 「我手头有什么 / 平台上现在什么在飞 / 什么红了 / 什么能收」此前要跑五条命令才拼得出来：
 * `pnpm ship --claims`（我领取中的单）、`pnpm dev:next`（开放工单）、`pnpm ship --status <PR>`
 * （某条 PR 的 CI 与合并态）、`pnpm ship --branches`（本地分支落没落地）、
 * `pnpm inspect:runtime`（本检出实例）。每一条都能跑，但没有一屏把它们摆到一起 ——
 * 「今天先看哪一条」靠人去翻。
 *
 * ## 它是读数，不是判据，也不发明任何判定
 *
 * 四格的结论**全部来自既有执行者的原值**：
 *
 *   · 领取中的单 —— `issues list-issues --labels 处理人:<短名>`（与 `ship --claims` 同一取法）；
 *   · 待处理高优 —— `issues list-issues --priority P0,P1`（与 `dev:next` 的开放工单同一取法）；
 *   · 开放 PR 及 CI —— `pulls list-pulls --state open` 的 `mergeable_state` +
 *     `pulls list-pull-commit-statuses` 的 `state` / `statuses[].state` 原值；
 *   · 可清理分支 —— `branchLandingRows`（与 `--branches` 同一份判据：只认 PR 的 `is_merged`）；
 *     本检出实例 —— `runningAppInstances()`（硬规则 9 的唯一判据）。
 *
 * 本文件**不判红、不排序、不写平台**，恒退 0（未知旗标 / 用法错退 2）—— 与 `dev:next` /
 * `doctor:env` / `gates:which` 同族，登记在 `.gate-executor-ledger.json` 的 `notGates`。
 *
 * ## 三态纪律：「没读到」≠「没有」
 *
 * 每一格带一个状态。平台取不到（`cnb` 不在 / 非 JSON / 权限不足）时点名「没读到」并给原因，
 * **绝不折成「0 条」** —— 把「没量到」读成「没有待办」正是这台读数器要杜绝的静默。
 * `--offline` 是显式跳过（`state: "offline"`），与「读不到」在屏幕上长得不一样。
 *
 * ## 用法
 *
 *   pnpm work:status              人读一屏（领取中 / 高优待办 / 开放 PR / 可收分支 / 本检出实例）
 *   pnpm --silent work:status --json   机器读（stdout 只有 JSON）
 *   pnpm work:status --offline    不联网：只读本地（分支清单 / 本检出实例）
 *   pnpm work:status --limit N    每格最多列 N 条（默认 20，0 = 不限；也认 --limit=N）
 *   pnpm work:status --help
 *
 * 退码：正常读数恒 0；未知旗标 / 用法错退 2（退 2 表示这一格什么都没读，不是「没有待办」）。
 */
import path from "node:path";
import process from "node:process";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

import {
  BRANCH_PULL_PAGES,
  DEFAULT_LIMIT,
  ISSUE_PAGES,
  buildOverview,
  branchesCell,
  ciRedCell,
  claimsCell,
  commitStatusOf,
  highPriorityCell,
  issueRows,
  openIssues,
  openPullRows,
  parseSlug,
  pullsCell,
} from "./work-status-core.mjs";

/**
 * 从 `work-status-core.mjs` 取类型定义（只是类型，不是运行期 import）。
 * @typedef {import("./work-status-core.mjs").Cell} Cell
 * @typedef {import("./work-status-core.mjs").Overview} Overview
 */

const TAG = "[work:status]";

/* 取数与归并在 `work-status-core.mjs`；这里只做渲染、参数与退码。纯函数原样转出，
 * 用例与既有调用点的 `import … from "work-status.mjs"` 一字不变。 */
export {
  BRANCH_PULL_PAGES,
  DEFAULT_LIMIT,
  ISSUE_PAGES,
  branchesCell,
  buildOverview,
  ciRedCell,
  claimsCell,
  commitStatusOf,
  highPriorityCell,
  issueRows,
  openIssues,
  openPullRows,
  parseSlug,
  pullsCell,
};

/** 一格 → 若干行。 */
/**
 * 截断已由 `work-status-core.mjs` 在建格时按 `--limit` 做完，这里只渲染拿到的条目。
 *
 * @param {string} title
 * @param {Cell} cell
 * @param {{ line: (it:any)=>string }} opts
 * @returns {string[]}
 */
function renderCell(title, cell, opts) {
  const lines = [`${TAG} ▍${title}`];
  if (cell.state === "unreadable") {
    lines.push(`${TAG}   （没读到${cell.reason ? `：${cell.reason}` : ""}）—— 不是「没有条目」`);
    return lines;
  }
  if (cell.state === "offline") {
    lines.push(`${TAG}   （本次 --offline：未联网取数）`);
    return lines;
  }
  if (cell.items.length === 0) {
    lines.push(`${TAG}   （该格无条目）`);
    return lines;
  }
  for (const it of cell.items) {
    lines.push(`${TAG}   ${opts.line(it)}`);
  }
  if (cell.note) {
    lines.push(`${TAG}   注意：${cell.note}`);
  }
  return lines;
}

/**
 * 人读渲染。
 *
 * @param {Overview} o
 * @returns {string[]}
 */
export function renderHuman(o) {
  const lines = [
    `${TAG} 开发状态只读总览（${o.handle} · ${o.slug ?? "取不到仓库 slug"}）—— 只转述既有出处原值，不判红、不排先`,
  ];
  lines.push(
    ...renderCell(`我领取中的单（处理人:${o.handle} · state=open）`, o.claims, {
      line: (it) => `#${it.number} · ${it.priority} · ${it.title}`,
    }),
  );
  lines.push(
    ...renderCell("待处理高优（state=open · P0 / P1）", o.highPriority, {
      line: (it) => `#${it.number} · ${it.priority} · ${it.title}`,
    }),
  );
  lines.push(
    ...renderCell("CI 红单（机器自起且仍 open：提单人:ci-*）", o.ciRed, {
      line: (it) => `#${it.number} · ${it.priority} · ${it.title}`,
    }),
  );
  lines.push(
    ...renderCell("开放 PR 及 CI 原值（pulls list-pull-commit-statuses）", o.pulls, {
      line: (it) =>
        `#${it.number} · ${it.branch || "(无分支)"} · mergeable=${it.mergeable} · CI=${it.ci ?? "没取到"}（${it.cells} 格）· ${it.title.slice(0, 60)}`,
    }),
  );
  const branchLines = renderCell("可清理分支（判据只有 PR 的 is_merged）", o.branches, {
    line: (it) =>
      `${it.verdict} · ${it.name}${it.pr ? ` · PR #${it.pr}` : " · 无 PR"} · 远端=${it.remote ? "在" : "无"}${it.current ? " · ← 当前分支" : ""}`,
  });
  lines.push(...branchLines);
  const inst = o.instances;
  if (inst.state === "unreadable") {
    lines.push(`${TAG} ▍本检出实例`, `${TAG}   （没量到：${inst.reason}）—— 不是「没有实例」`);
  } else {
    lines.push(
      `${TAG} ▍本检出实例`,
      `${TAG}   ${inst.running ? `在跑（${inst.via} · PID ${inst.pids.join(",")}）` : "未发现"}`,
    );
  }
  if (o.anyUnreadable) {
    lines.push(`${TAG} 注意：有格没读到（上面标了「没读到」）—— 那是没量到，不是「没有待办」。`);
  }
  return lines;
}

/**
 * 主流程（可由用例注入 io）。
 *
 * @param {string[]} [argv]
 * @param {object} [io]
 * @returns {Promise<number>} 退出码
 */
export async function main(argv = scriptArgs(), io = {}) {
  const known = new Set(["--json", "--offline", "--limit", "--help", "-h"]);
  const bad = argv.filter((a) => a.startsWith("-") && !known.has(a) && !a.startsWith("--limit="));
  if (bad.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${bad.join(" / ")} —— 本入口只认 --json / --offline / --limit N（或 --limit=N） / --help；` +
        "拼错的旗标不会生效，退 2 表示这一格什么都没读（不是「没有待办」）\n",
    );
    return 2;
  }
  if (argv.includes("--help") || argv.includes("-h")) {
    writeStdout(
      "用法：\n" +
        "  pnpm work:status              人读一屏（领取中 / 高优待办 / 开放 PR / 可收分支 / 本检出实例）\n" +
        "  pnpm --silent work:status --json   机器读（claims / highPriority / pulls / branches / instances）\n" +
        "  pnpm work:status --offline    不联网：只读本地（分支清单 / 本检出实例）\n" +
        "  pnpm work:status --limit N    每格最多列 N 条（默认 20，0 = 不限；也认 --limit=N）\n" +
        "  pnpm work:status --help\n" +
        "退码：正常读数恒 0；未知旗标 / 用法错退 2。\n",
    );
    return 0;
  }
  let limit = DEFAULT_LIMIT;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    let raw;
    if (arg === "--limit") {
      raw = String(argv[i + 1]);
      i += 1;
    } else if (arg.startsWith("--limit=")) {
      raw = arg.slice("--limit=".length);
    } else {
      continue;
    }
    const n = raw.trim() === "" ? Number.NaN : Number(raw);
    if (!Number.isInteger(n) || n < 0) {
      process.stderr.write(`${TAG} --limit 要一个 ≥0 的整数（0 = 不限），收到「${raw}」\n`);
      return 2;
    }
    limit = n;
  }
  const json = argv.includes("--json");
  if (json) {
    process.env["COMFYAPP_ECHO_COMMANDS"] = "0";
  }
  const overview = await buildOverview({ ...io, limit, offline: argv.includes("--offline") });
  if (json) {
    writeStdout(`${JSON.stringify({ code: 0, ...overview }, null, 2)}\n`);
    return 0;
  }
  for (const line of renderHuman(overview)) {
    writeStdout(`${line}\n`);
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main();
}
