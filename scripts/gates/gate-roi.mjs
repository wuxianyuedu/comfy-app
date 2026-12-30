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
 *   · **耗时**：本机 pre-commit 账本（`precommit-timing.mjs` 的 `readRuns()`，落
 *     `.tmp/timing/`、不入库）。**没有账本就念「没有读数」**，不拿 0 冒充（0ms 与
 *     「没跑过」在排序里长得一样，会让最贵的那条排到最后）。每条步骤取最近 N 次
 *     读数的**中位数**（同 `median()` 的理由：单次受负载影响几倍，平均会被离群值拉走）。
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
 *   pnpm gates:roi                 # 全表（按「低收益候选」优先排）
 *   pnpm gates:roi --json          # 机器读
 *   pnpm gates:roi --top 15        # 只看排序后的前 N 条
 *   pnpm gates:roi --last 30       # 耗时取最近 N 次提交的账（缺省 10；账本为空则无读数）
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";

import { localTierLabels, readHookSteps } from "../base-check/hook-steps.mjs";
import { readRuns } from "./precommit-timing.mjs";
import { median, stepsOf } from "./precommit-timing-parts.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const TAG = "[gates:roi]";
/** 近 N 天的维护热度窗口。与 changelog 碎片那一栏的说明一起写在输出里。 */
const WINDOW_DAYS = 90;
const DEFAULT_LAST = 10;

/**
 * 解析参数：只认 `--json` / `--top N` / `--last N`。拼错的参数**退 2**，
 * 不静默回落到「全表」—— 那会让人以为读的是自己要的那一档。
 *
 * @param {string[]} argv
 * @returns {{json: boolean, top: number | null, last: number | null, unknown: string[]}}
 */
export function parseArgs(argv) {
  /** @type {{json: boolean, top: number | null, last: number | null, unknown: string[]}} */
  const out = { json: false, top: null, last: null, unknown: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] ?? "";
    if (a === "--json") {
      out.json = true;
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
 * 从一条步骤命令里取它跑的脚本（`scripts/**` 下那份 `.cjs` / `.mjs`）。
 * 取不到 ⇒ `null`（`tsc` / `pnpm run lint` 这类不是脚本判据，本表不给它们编一行）。
 *
 * @param {string[]} argv
 * @returns {string | null} 仓库相对路径（`scripts/gates/x.cjs`）
 */
export function scriptOf(argv) {
  for (const raw of argv) {
    const token = String(raw).replaceAll("\\", "/");
    const m = /(?:^|\/)(?<rel>scripts\/[A-Za-z0-9._/-]+\.(?:cjs|mjs))$/.exec(token);
    if (m?.groups?.["rel"]) {
      return m.groups["rel"];
    }
  }
  return null;
}

/**
 * 一份脚本的「拖着多少用例」：`tests/**` 与 `src/**` 的 `.test.ts(x)` 里点名它
 * （basename 或去扩展名后的 stem）的文件数与总行数。
 *
 * 为什么不按 import 图算：这些用例大多**子进程起**那份脚本（`execFileSync`），
 * import 图追不到 —— 追不到就把成本读成 0，那正是这一栏最会骗人的形态。
 *
 * ⚠️ **入参是「读好的文本」不是路径**：本表对每条步骤都查一次（80 次 × 约 1,900 份用例），
 * 每次现读盘会是 15 万次 `readFileSync`，实测整张表从秒级涨到 9 秒 —— 而这一栏是读数，
 * 不该比它量的那些判据还贵。所以读盘只在 `collectTests()` 发生一次。
 *
 * @param {Map<string, {loc: number, text: string}>} tests 用例文件 → 行数与正文
 * @param {string} rel 脚本仓库相对路径
 * @returns {{files: number, lines: number}}
 */
export function testWeight(tests, rel) {
  const base = path.basename(rel);
  const stem = base.replace(/\.(?:cjs|mjs)$/, "");
  let files = 0;
  let lines = 0;
  for (const t of tests.values()) {
    if (t.text.includes(base) || t.text.includes(stem)) {
      files += 1;
      lines += t.loc;
    }
  }
  return { files, lines };
}

/**
 * 收集用例文件 → 行数 + 正文。只扫 `tests/**` 与 `src/**` 的 `.test.ts(x)`（与 vitest 的
 * `include` 同口径的粗略面：这一栏是读数，不承担判据职责）。
 *
 * @returns {Map<string, {loc: number, text: string}>}
 */
function collectTests() {
  /** @type {Map<string, {loc: number, text: string}>} */
  const out = new Map();
  /** @param {string} dir */
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "node_modules" || e.name.startsWith(".")) {
          continue;
        }
        walk(abs);
        continue;
      }
      if (!/\.test\.tsx?$/.test(e.name)) {
        continue;
      }
      const rel = path.relative(ROOT, abs).split(path.sep).join("/");
      try {
        const text = fs.readFileSync(abs, "utf8");
        out.set(rel, { loc: text.split("\n").length, text });
      } catch {
        /* 并发探针可能在枚举与读取之间消失 —— 这一栏是读数，少一份不撒谎。 */
      }
    }
  };
  walk(path.join(ROOT, "tests"));
  walk(path.join(ROOT, "src"));
  return out;
}

/**
 * 近 N 天每条路径被改的提交数 —— **一次 `git log` 全取**，不按路径逐条起进程。
 *
 * 为什么不是「每条步骤一次 `git log -- <path>`」：80 步就是 80 次 git 冷启（实测整张表
 * 从 0.6s 涨到 7.5s）—— 而这一栏是读数，不该比它量的那些判据还贵。
 *
 * `git` 不可用 / 不是检出 ⇒ `null`（**不折成 0**：「没动过」与「量不到」在排序里是两回事，
 * 折成 0 会让那些脚本在排序里冒充「最没人管的那一批」）。
 *
 * @param {number} days
 * @returns {Map<string, number> | null}
 */
export function churnMap(days = WINDOW_DAYS) {
  let out;
  try {
    out = execFileSync(
      "git",
      [
        "-c",
        "core.quotePath=false",
        "log",
        `--since=${days} days ago`,
        "--name-only",
        "--format=%x1e",
      ],
      {
        cwd: ROOT,
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        maxBuffer: 64 * 1024 * 1024,
      },
    );
  } catch {
    return null;
  }
  /** @type {Map<string, number>} */
  const counts = new Map();
  for (const record of out.split("\u001e")) {
    /* 同一次提交里同一路径只算一次：`--name-only` 一次提交一个路径最多一行，但
     * 重命名会给出旧新两行 —— 用 Set 去重，避免把一次改名数成两次改动。 */
    const paths = new Set(
      record
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean),
    );
    for (const p of paths) {
      counts.set(p, (counts.get(p) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * 近 N 天有几份**未并入**的 changelog 碎片点过它的名。
 *
 * 记忆点：碎片只留「尚未并入」的那一批（并入后进 `CHANGELOG.md`），所以这一栏对老门禁
 * 天然偏低 —— 读数里明说，不能拿它单独当「没人管」的证据。
 *
 * @param {Map<string, string>} fragments 碎片文件名 → 正文
 * @param {string} rel
 * @returns {number}
 */
export function fragmentMentions(fragments, rel) {
  const base = path.basename(rel);
  const stem = base.replace(/\.(?:cjs|mjs)$/, "");
  let n = 0;
  for (const text of fragments.values()) {
    if (text.includes(base) || text.includes(stem)) {
      n += 1;
    }
  }
  return n;
}

/**
 * 每条步骤的耗时读数：从 pre-commit 账本的 `steps` 数组按**标签**取最近 N 次的中位数。
 *
 * `steps` 里的名字就是钩子打印的那串标签（`.githooks/pre-commit` 的 `--step "$label=$ms"`）
 * —— 所以这里按标签精确配对，不按 basename 猜。
 *
 * @param {Record<string, unknown>[]} runs
 * @param {number} last
 * @returns {Map<string, {medianMs: number, samples: number}>}
 */
export function stepTimings(runs, last = DEFAULT_LAST) {
  const recent = runs.slice(-last);
  /** @type {Map<string, number[]>} */
  const byLabel = new Map();
  for (const run of recent) {
    for (const s of stepsOf(run)) {
      const prev = byLabel.get(s.name) ?? [];
      byLabel.set(s.name, [...prev, s.ms]);
    }
  }
  /** @type {Map<string, {medianMs: number, samples: number}>} */
  const out = new Map();
  for (const [name, list] of byLabel) {
    out.set(name, { medianMs: median(list), samples: list.length });
  }
  return out;
}

/**
 * 攒一张全表。纯函数式的装配（IO 由调用方给），用例可以喂假门禁表验排序与缺读数的形态。
 *
 * @param {{steps: Array<{label: string, argv: string[]}>, d0: Set<string>,
 *   timings: Map<string, {medianMs: number, samples: number}>,
 *   tests: Map<string, {loc: number, text: string}>, fragments: Map<string, string>,
 *   churn: Map<string, number> | null}} input
 * @returns {Array<Record<string, unknown>>}
 */
export function buildRows({ steps, d0, timings, tests, fragments, churn }) {
  /** @type {Array<Record<string, unknown>>} */
  const rows = [];
  for (const step of steps) {
    const rel = scriptOf(step.argv);
    if (rel === null) {
      continue;
    }
    const abs = path.join(ROOT, rel);
    let loc;
    try {
      loc = fs.readFileSync(abs, "utf8").split("\n").length;
    } catch {
      /* 步骤点名的脚本读不到（改名 / 删了但钩子行还没跟上）—— 这一栏记 0 而不是让整张表崩。 */
      loc = 0;
    }
    const t = timings.get(step.label);
    const weight = testWeight(tests, rel);
    rows.push({
      label: step.label,
      script: rel,
      tier: d0.has(step.label) ? "D0" : "D",
      ms: t ? t.medianMs : null,
      samples: t ? t.samples : 0,
      loc,
      testFiles: weight.files,
      testLines: weight.lines,
      churn: churn === null ? null : (churn.get(rel) ?? 0),
      fragments: fragmentMentions(fragments, rel),
    });
  }
  return rows;
}

/**
 * 排序：**维护热度低 + 自己重**的排前面 —— 那是「该被逐条读一遍」的候选，不是判决。
 *
 * 维护热度 = `churn`（拿不到按 0 参与排序）+ 碎片点名数；同热度按 LOC 降序。
 * 为什么热度低排前：这一栏要回答的是「这条还活着吗」，逐条读代码的成本有限 ⇒
 * 先读最可能已经没人管的那几条。
 *
 * @param {Array<Record<string, unknown>>} rows
 * @returns {Array<Record<string, unknown>>}
 */
export function sortForReview(rows) {
  const heat = (/** @type {Record<string, unknown>} */ r) =>
    (typeof r["churn"] === "number" ? r["churn"] : 0) + Number(r["fragments"] ?? 0);
  return [...rows].sort((a, b) => heat(a) - heat(b) || Number(b["loc"]) - Number(a["loc"]));
}

/**
 * 读出「没有读数」的形态：账本在不在、读了几次、每条的样本数。
 * 这一行必须打出来 —— 缺它时「耗时全是 0」会被读成「这条判据很便宜」。
 *
 * @param {Record<string, unknown>[]} runs
 * @param {number} last
 * @returns {string}
 */
export function timingNote(runs, last) {
  if (runs.length === 0) {
    return (
      "本机没有 pre-commit 耗时账本（.tmp/timing/，不入库）⇒ **耗时那一栏是空的**。" +
      "提交一次之后自动有账（钩子每次记一行），也可以先看「行数 / 用例行数 / 维护热度」那三栏。"
    );
  }
  const used = Math.min(runs.length, last);
  return `耗时取最近 ${used} 次提交读数的中位数（共 ${runs.length} 次在账）。`;
}

/**
 * 把一张表渲染成人读的几行。
 *
 * @param {Array<Record<string, unknown>>} rows
 * @param {{runs: Record<string, unknown>[], last: number, top: number | null}} opts
 * @returns {string[]}
 */
export function render(rows, { runs, last, top }) {
  const shown = top === null ? rows : rows.slice(0, top);
  const lines = [
    `${TAG} 门禁 ROI 盘点（只读读数，**不判该留该删**；排序是候选不是判决）`,
    `  · 门禁 ${rows.length} 步（D0 形态前置档 ${rows.filter((r) => r["tier"] === "D0").length} / 重档 ${
      rows.filter((r) => r["tier"] === "D").length
    }）；判据脚本合计 ${rows.reduce((a, r) => a + Number(r["loc"] ?? 0), 0)} 行、` +
      `拖着用例 ${rows.reduce((a, r) => a + Number(r["testLines"] ?? 0), 0)} 行`,
    `  · ${timingNote(runs, last)}`,
    `  · 维护热度三栏：近 ${WINDOW_DAYS} 天该脚本的提交数 / 近 ${WINDOW_DAYS} 天点名它的**未并入**片段数；` +
      "碎片并入 CHANGELOG 就不再计数 ⇒ 老门禁这一栏天然偏低，别单独拿它当证据",
    "",
    "  档  中位ms 样 脚本行 用例行 提交 碎片  脚本",
  ];
  for (const r of shown) {
    lines.push(
      `  ${String(r["tier"]).padEnd(3)} ${String(r["ms"] ?? "—").padStart(6)} ${String(
        r["samples"] ?? 0,
      ).padStart(2)} ${String(r["loc"]).padStart(6)} ${String(r["testLines"]).padStart(6)} ${String(
        r["churn"] ?? "—",
      ).padStart(4)} ${String(r["fragments"]).padStart(4)}  ${r["script"]}`,
    );
  }
  if (top !== null && shown.length < rows.length) {
    lines.push(`  … 只打了前 ${shown.length} 条（--top 定的），全表 ${rows.length} 条`);
  }
  lines.push("");
  lines.push(
    "  边界：① 「在册 ≠ 出勤，出勤 ≠ 有收益」—— 本表量不出「拦过几次真问题」（那件读数不在仓里）；" +
      "② 耗时是本机读数，跨机比绝对值没有意义；③ 低分是**逐条读代码**的候选，不是砍单。",
  );
  return lines;
}

/**
 * @param {string[]} argv
 * @returns {number} 0 = 打了读数；2 = 取不到门禁清单（没有结论）
 */
export function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  if (args.unknown.length > 0) {
    process.stderr.write(
      `${TAG} 不认识的参数：${args.unknown.join(" ")}\n用法：pnpm gates:roi [--json] [--top N] [--last N]\n`,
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
  const last = args.last ?? DEFAULT_LAST;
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
  const rows = sortForReview(
    buildRows({
      steps,
      d0: localTierLabels(),
      timings: stepTimings(runs, last),
      tests: collectTests(),
      fragments,
      churn: churnMap(),
    }),
  );
  if (args.json) {
    process.stdout.write(
      `${JSON.stringify({ runs: runs.length, windowDays: WINDOW_DAYS, rows }, null, 2)}\n`,
    );
    return 0;
  }
  process.stdout.write(`${render(rows, { runs, last, top: args.top }).join("\n")}\n`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exit(main());
}
