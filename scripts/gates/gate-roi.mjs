#!/usr/bin/env node
/**
 * gate-roi.mjs —— 门禁 ROI 盘点（**只读读数，不是判据**）。
 *
 * ── 它回答什么，不回答什么 ────────────────────────────────────────────
 *
 * 一条常驻门禁的账有三栏：**判什么**（它拦得住什么）、**多贵**（一次跑多久 + 自己多少行
 * + 拖着多少行用例）、**有人动它吗**（近 90 天被改过几次、被几份 changelog 碎片点过名）。
 * 三栏凑齐才谈得上「值不值得常驻」—— 缺任何一栏，讨论都会退回「这条看起来没用」这种
 * 说不清的感觉。本入口把三栏一次性摆出来，**不判任何一条该留该删**：
 * 收益是人的判断，机器只把读数摆齐（口径同 `design:audit` 的「候选不是判决」）。
 *
 * ── 读数从哪来（不抄第二份清单，全部现算）─────────────────────────────
 *
 *   · **门禁清单**：`readHookSteps()`（`.githooks/pre-commit` 的 `run "标签" …` 步骤行）
 *     与 `localTierLabels()`（D0 形态前置档成员）—— 与 `gates:which` / `base-check`
 *     同一份解析器，本文件不另写正则（§12.12）。
 *   · **耗时**：三份来源按标签并成一份（中位数 + 样本数，取最近 N 次）：
 *       ① 本机 pre-commit 账本（`.tmp/timing/comfy-precommit-timing.jsonl` 的 `steps[]`）
 *          —— D0 每笔提交都有样本，重档只有 `COMFY_HEAVY_GATES=1` 那一跑才有；
 *       ② 本机 premerge 逐格账（`comfy-premerge-timing.jsonl` 的 `entries[]`，只取
 *          `本检出:` 那一侧）—— 重档在 `pnpm check:premerge` 里被判过就有样本；
 *       ③ 平台重档那一格（GA `heavy-gates` job 的 `--json-out`，`ms[]` 形状）——
 *          默认读 `.tmp/timing/comfy-platform-heavy-timing.json`；**缺缓存时自动调
 *          `refreshHeavyTiming()` 拉最近一次未过期 GA 产物并落盘**（`--no-auto-refresh`
 *          或 `COMFY_ROI_NO_AUTO_REFRESH=1` 可关掉，`--heavy-json <文件>` 直接指定；
 *          失败仍按缺样本处理并给提示，不伪造 0）；
 *          本机没跑过的重档步，可以从平台跑批的读数里取。
 *     **三条都没有的档念「未测量」，有来源但这条标签没出现过的念「无样本」** —— 两者
 *     不许压成同一个 `—`：前者是「没人量过」，后者是「量过但这条没跑」（折成 0 会把
 *     最贵的那条排到最后）。每条步骤取**中位数**（同 `median()` 的理由：单次受负载影响
 *     几倍，平均会被离群值拉走）。
 *   · **参数面**：同一条脚本可能在钩子里出现两次（`--staged` 增量和全量各一行），
 *     报告带一栏 `参数面`（步骤命令里脚本之后的那些旗标），免得被读成重复登记。
 *   · **判据自己的行数**：读盘（步骤命令里那份 `scripts/**` 文件）。
 *   · **拖着多少行用例**：`tests/**`、`src/**` 里点名该脚本 basename 的 `.test.ts(x)`
 *     总行数 —— 「这条判据值不值」的一半成本在它的自测与契约用例上。
 *   · **近 90 天被改过几次**：`git log --since` 对该脚本路径的提交数（`git` 不可用 ⇒
 *     记 `null` 并说明，不折成 0）。
 *   · **近 90 天被几份 changelog 碎片点过名**：`changelog.d/**`（未并入）里提到它的份数。
 *     碎片只留「尚未并入」的，所以这一栏对老门禁天然偏低 —— 读数里明说，不当作结论。
 *
 * ── 三条边界（读它的人必须先看见）─────────────────────────────────────
 *
 *   1. **在册 ≠ 出勤，出勤 ≠ 有收益**。本入口只量成本与维护热度，量不出「拦过几次真问题」
 *      —— 那件事的机器读数在本仓不存在（判红只在当时的终端上，没入库）。所以排序是
 *      **候选**，不是砍单：低分那几条要人逐条读代码确认。
 *   2. **耗时是本机读数**：不同机器差几倍是常态（§13.5.8.1），跨机比绝对值没有意义。
 *   3. **本入口不进钩子、不判退出码的第三态**：`0` = 打印了读数；`2` = 取不到门禁清单
 *      （没有结论，不是「没有门禁」）。它自己登记在 `.gate-executor-ledger.json` 的
 *      `notGates`（读数器不是判据）。
 *
 * 用法：
 *   pnpm gates:roi                     # 全表（按「低收益候选」优先排；缺缓存自动拉平台样本）
 *   pnpm gates:roi --json              # 机器读
 *   pnpm gates:roi --top 15            # 只看排序后的前 N 条
 *   pnpm gates:roi --last 30           # 耗时取最近 N 次跑的账（缺省 10；账本为空则无读数）
 *   pnpm gates:roi --sort ms           # 按实测耗时降序排（重档候选按真实成本排）
 *   pnpm gates:roi --no-auto-refresh   # 缺平台缓存时不自动拉取（离线 / 确定性测试）
 *   pnpm gates:roi --heavy-json f.json # 平台重档那一格的 `--json` 输出（补重档样本）
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { localTierLabels, readHookSteps } from "../base-check/hook-steps.mjs";
import {
  DEFAULT_LAST,
  ROOT,
  TAG,
  WINDOW_DAYS,
  buildRows,
  churnMap,
  collectTests,
  render,
  sortByCost,
  sortForReview,
} from "./gate-roi-parts.mjs";
import { loadPlatformTiming, platformTimingHint } from "./heavy-timing-cache.mjs";
import { readRuns } from "./precommit-timing.mjs";
import { readTimingRuns } from "./premerge-timing.mjs";
import {
  mergeSamples,
  precommitSamples,
  premergeSamples,
  samplesToTimings,
  timingNote,
} from "./precommit-timing-parts.mjs";
import { refreshHeavyTiming } from "./refresh-heavy-timing.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

/* 这一条住在取样那份里（它读的是三份来源的份数，不是本入口的编排）。 */
export { timingNote };
export {
  argsOf,
  buildRows,
  churnMap,
  fragmentMentions,
  scriptOf,
  sortByCost,
  sortForReview,
  stepTimings,
  testWeight,
} from "./gate-roi-parts.mjs";

/** 排序口径：`review` = 维护热度低 + 自己重（默认）；`ms` = 实测耗时降序（重档候选按真实成本排）。 */
export const SORTS = ["review", "ms"];

/** 关掉缺缓存自动拉取的环境变量（设成 `1` 即关；等价于 `--no-auto-refresh`）。 */
export const ROI_NO_AUTO_REFRESH_ENV = "COMFY_ROI_NO_AUTO_REFRESH";

/**
 * 解析参数：只认 `--json` / `--top N` / `--last N` / `--sort <review|ms>` /
 * `--no-auto-refresh` / `--heavy-json <文件>`。拼错的参数**退 2**，不静默回落到「全表」——
 * 那会让人以为读的是自己要的那一档。
 *
 * @param {string[]} argv
 * @returns {{json: boolean, top: number | null, last: number | null, sort: string, heavyJson: string | null, autoRefresh: boolean, unknown: string[]}}
 */
export function parseArgs(argv) {
  /** @type {{json: boolean, top: number | null, last: number | null, sort: string, heavyJson: string | null, autoRefresh: boolean, unknown: string[]}} */
  const out = {
    json: false,
    top: null,
    last: null,
    sort: "review",
    heavyJson: null,
    autoRefresh: true,
    unknown: [],
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--json") {
      out.json = true;
      continue;
    }
    if (a === "--no-auto-refresh") {
      out.autoRefresh = false;
      continue;
    }
    if (a === "--sort") {
      const raw = argv[i + 1] ?? "";
      if (SORTS.includes(raw)) {
        out.sort = raw;
      } else {
        out.unknown.push(`--sort 只认 ${SORTS.join(" / ")}`);
      }
      i += 1;
      continue;
    }
    if (a === "--heavy-json") {
      const raw = argv[i + 1] ?? "";
      if (!raw || raw.startsWith("--")) {
        out.unknown.push("--heavy-json 缺一个文件路径");
      } else {
        out.heavyJson = raw;
      }
      i += 1;
      continue;
    }
    if (a === "--top" || a === "--last") {
      const raw = argv[i + 1];
      const n = Number(raw);
      if (!raw || !Number.isFinite(n) || n <= 0) {
        out.unknown.push(`${a} 缺一个正数`);
        if (raw) {
          i += 1;
        }
        continue;
      }
      if (a === "--top") {
        out.top = n;
      } else {
        out.last = n;
      }
      i += 1;
      continue;
    }
    out.unknown.push(a);
  }
  return out;
}

/**
 * 平台样本解析：显式 `--heavy-json` 或缓存已有 ⇒ 直接用；默认缓存缺失且允许自动刷新时，
 * 调一次 `refreshHeavyTiming()` 从最近一次未过期的 GA 产物拉回并落盘，再重读缓存。
 *
 * 刷新失败不抛：保留 `missing` 状态与失败原因，由调用方照常输出缺样本与刷新提示，
 * 绝不把「没拉到」折成 0ms 样本。
 *
 * @param {{
 *   repoRoot?: string,
 *   explicitPath?: string | null,
 *   env?: Record<string, string | undefined>,
 *   autoRefresh?: boolean,
 *   refresh?: typeof refreshHeavyTiming,
 *   log?: (line: string) => void,
 * }} [options]
 * @returns {Promise<{source: ReturnType<typeof loadPlatformTiming>, autoRefreshAttempted: boolean, autoRefreshFailure: string | null}>}
 */
export async function resolvePlatformTiming(options = {}) {
  const repoRoot = options.repoRoot ?? ROOT;
  const explicitPath = options.explicitPath ?? null;
  const env = options.env ?? process.env;
  const autoRefresh = options.autoRefresh !== false;
  const refresh = options.refresh ?? refreshHeavyTiming;
  const log = options.log ?? (() => undefined);
  const source = loadPlatformTiming({ repoRoot, explicitPath, env });
  if (source.status !== "missing" || source.explicit || !autoRefresh) {
    return { source, autoRefreshAttempted: false, autoRefreshFailure: null };
  }
  if ((env[ROI_NO_AUTO_REFRESH_ENV] ?? "").trim() === "1") {
    return { source, autoRefreshAttempted: false, autoRefreshFailure: null };
  }
  /** @type {string[]} */
  const lines = [];
  const refreshLog = (/** @type {string} */ line) => {
    lines.push(line);
    log(line);
  };
  let result;
  try {
    result = await refresh({ env, root: repoRoot, log: refreshLog });
  } catch (error) {
    return {
      source,
      autoRefreshAttempted: true,
      autoRefreshFailure: `自动刷新没跑起来：${String(error)}`,
    };
  }
  if (result.code === 0) {
    const reloaded = loadPlatformTiming({ repoRoot, explicitPath: null, env });
    if (reloaded.status === "loaded") {
      return { source: reloaded, autoRefreshAttempted: true, autoRefreshFailure: null };
    }
    return {
      source: reloaded,
      autoRefreshAttempted: true,
      autoRefreshFailure: `自动刷新后仍读不出缓存（${reloaded.display}）`,
    };
  }
  return {
    source,
    autoRefreshAttempted: true,
    autoRefreshFailure: lines.at(-1) ?? `自动刷新退 ${String(result.code)}`,
  };
}

/**
 * @param {string[]} [argv]
 * @param {{
 *   env?: Record<string, string | undefined>,
 *   log?: (line: string) => void,
 *   writeOut?: (text: string) => void,
 *   refreshHeavyTiming?: typeof refreshHeavyTiming,
 * }} [io]
 * @returns {Promise<number>} 0 = 打了读数；2 = 取不到门禁清单（没有结论）
 */
export async function main(argv = scriptArgs(), io = {}) {
  const args = parseArgs(argv);
  if (args.unknown.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${args.unknown.join(" ")}\n` +
        "用法：pnpm gates:roi [--json] [--top N] [--last N] [--sort review|ms] [--no-auto-refresh] [--heavy-json <文件>]\n",
    );
    return 2;
  }
  const steps = readHookSteps();
  if (steps.length === 0) {
    process.stderr.write(
      `${TAG} 读不到 .githooks/pre-commit 的步骤行 —— 没有结论（不是「没有门禁」）\n`,
    );
    return 2;
  }
  const runs = readRuns(ROOT);
  const premergeRuns = readTimingRuns(ROOT);
  const last = args.last ?? DEFAULT_LAST;
  const env = io.env ?? process.env;
  const writeOut =
    io.writeOut ??
    ((text) => {
      writeStdout(text);
    });
  const refreshLog =
    io.log ??
    ((line) => {
      process.stderr.write(`${line}\n`);
    });

  /* 平台样本：显式 `--heavy-json` 优先；没给就读 `.tmp/timing/` 的自动缓存；
   * 默认缓存缺时自动拉一次最近 GA 重档产物（`--no-auto-refresh` 可关）。自动刷新的
   * 过程日志走 stderr，`--json` 的 stdout 仍是一份可直接 JSON.parse 的读数。
   * 析取或刷新失败 ⇒ 仍按缺样本处理并在输出里给刷新出口，不静默当 0ms。 */
  const resolved = await resolvePlatformTiming({
    repoRoot: ROOT,
    explicitPath: args.heavyJson,
    env,
    autoRefresh: args.autoRefresh,
    refresh: io.refreshHeavyTiming ?? refreshHeavyTiming,
    log: refreshLog,
  });
  const platformSource = resolved.source;
  if (platformSource.error) {
    process.stderr.write(`${TAG} ${platformSource.error}\n`);
  }
  const platform = platformSource.samples;

  const samples = mergeSamples(
    precommitSamples(runs, last),
    premergeSamples(premergeRuns, last),
    platform,
  );
  const sources = {
    precommit: runs.length,
    premerge: premergeRuns.length,
    platform: platform.size,
  };
  const fragments = (() => {
    /** @type {Map<string, string>} */
    const out = new Map();
    let names;
    try {
      names = fs.readdirSync(path.join(ROOT, "changelog.d"));
    } catch {
      return out;
    }
    for (const n of names) {
      if (!n.endsWith(".md") || n === "README.md") {
        continue;
      }
      try {
        out.set(n, fs.readFileSync(path.join(ROOT, "changelog.d", n), "utf8"));
      } catch {
        /* 并发写入的碎片读不到就跳过 —— 这一栏是读数。 */
      }
    }
    return out;
  })();
  const rows = buildRows({
    steps,
    d0: localTierLabels(),
    timings: samplesToTimings(samples),
    tests: collectTests(),
    fragments,
    churn: churnMap(),
    timingSources: sources,
  });
  const sorted = args.sort === "ms" ? sortByCost(rows) : sortForReview(rows);
  if (args.json) {
    writeOut(
      `${JSON.stringify(
        { runs: runs.length, sources, windowDays: WINDOW_DAYS, sort: args.sort, rows: sorted },
        null,
        2,
      )}\n`,
    );
    return 0;
  }
  const baseHint = platformTimingHint(platformSource);
  const platformHint =
    baseHint && resolved.autoRefreshFailure
      ? `${baseHint}\n  · 平台样本自动刷新没成功：${resolved.autoRefreshFailure}`
      : baseHint;
  writeOut(
    `${render(sorted, {
      runs,
      last,
      top: args.top,
      sources,
      platformHint,
    }).join("\n")}\n`,
  );
  return 0;
}

async function runCli() {
  try {
    process.exitCode = await main();
  } catch (error) {
    process.stderr.write(`${TAG} 没跑起来：${String(error)}\n`);
    process.exitCode = 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  void runCli();
}
