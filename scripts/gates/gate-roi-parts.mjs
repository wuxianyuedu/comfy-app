/**
 * gate-roi-parts.mjs —— `pnpm gates:roi` 的读数装配：步骤 → 脚本、用例权重、
 * 维护热度、耗时样本、排序与表格渲染。从 `gate-roi.mjs` 拆出，主入口保留参数解析、
 * 三份来源汇编与 CLI 输出。
 */
import fs from "node:fs";
import path from "node:path";

import { mayDecideOnCleanSnapshot } from "../base-check/hook-steps.mjs";
import { runGateStep } from "../lib/proc.mjs";
import { precommitSamples, samplesToTimings, secs, timingNote } from "./precommit-timing-parts.mjs";
import { summarizeD0Budget } from "./precommit-timing-parts-2.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const TAG = "[gates:roi]";
/** 近 N 天的维护热度窗口。与 changelog 碎片那一栏的说明一起写在输出里。 */
export const WINDOW_DAYS = 90;
export const DEFAULT_LAST = 10;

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
export function collectTests() {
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
  const res = runGateStep(
    "git",
    [
      "-c",
      "core.quotePath=false",
      "log",
      `--since=${days} days ago`,
      "--name-only",
      "--format=%x1e",
    ],
    { cwd: ROOT, echo: false, maxBuffer: 64 * 1024 * 1024 },
  );
  if (!res.ok) {
    return null;
  }
  const out = res.stdout;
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
  return samplesToTimings(precommitSamples(runs, last));
}

/**
 * 攒一张全表。纯函数式的装配（IO 由调用方给），用例可以喂假门禁表验排序与缺读数的形态。
 *
 * @param {{steps: Array<{label: string, argv: string[]}>, d0: Set<string>,
 *   timings: Map<string, {medianMs: number, samples: number}>,
 *   tests: Map<string, {loc: number, text: string}>, fragments: Map<string, string>,
 *   churn: Map<string, number> | null,
 *   timingSources?: {precommit: number, premerge: number, platform: number}}} input
 * @returns {Array<Record<string, unknown>>}
 */
export function buildRows({ steps, d0, timings, tests, fragments, churn, timingSources }) {
  /** @type {Array<Record<string, unknown>>} */
  const rows = [];
  /* 「这条有没有任何来源能给出样本」—— 缺它的按**未测量**念（没人量过），
   * 有来源但这条标签从没出现过的按**无样本**念（量过但这轮没跑它）。两者不许合并。
   * 判据用现成那份口径（`mayDecideOnCleanSnapshot`）：premerge / 平台那两份跑的是
   * 「干净快照上判得动」的那一批，带 `--staged` 的步骤（`CHANGED_SCOPED` 那一族）
   * 在那两份面里永不出现 ⇒ 它们的样本只可能来自 pre-commit 账本。 */
  const precommitSource = Boolean(timingSources?.precommit);
  const snapshotSource = Boolean(timingSources?.premerge || timingSources?.platform);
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
      /* 参数面：同一份脚本在钩子里可以出现两次（`--staged` 增量 + 全量各一行），
       * 不标出来就会被读成「重复登记」—— 它们判的是不同的面。 */
      args: argsOf(step.argv),
      tier: d0.has(step.label) ? "D0" : "D",
      ms: t ? t.medianMs : null,
      samples: t ? t.samples : 0,
      /* 「没有样本」与「未测量」是两件事，不许压成同一个 `—`（口径见 `timingNote`）。 */
      timing: t
        ? "measured"
        : precommitSource || (snapshotSource && mayDecideOnCleanSnapshot(step.argv))
          ? "no-sample"
          : "unmeasured",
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
 * 步骤命令里**脚本之后**那几个 token（旗标面）—— 报告用它标出「同一执行者的两个参数面」。
 * 取不到脚本 ⇒ `null`；脚本后面没有旗标 ⇒ 空串（与「取不到」不同形）。
 *
 * @param {string[]} argv
 * @returns {string | null}
 */
export function argsOf(argv) {
  const at = argv.findIndex((a) =>
    /(?:^|\/)scripts\/[A-Za-z0-9._/-]+\.(?:cjs|mjs)$/.test(String(a).replaceAll("\\", "/")),
  );
  if (at === -1) {
    return null;
  }
  return argv
    .slice(at + 1)
    .map((a) => String(a))
    .join(" ");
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
 * 排序：**实测耗时降序**（`--sort ms`）—— 重档候选按真实成本排，是本表另一个问句。
 *
 * 没有样本的排最后（不是排最前）：`ms === null` 是「没量到」，不是「0ms」；
 * 同耗时按 LOC 降序、再按 label 保证次序稳定（同一份读数两次跑结果一样）。
 *
 * @param {Array<Record<string, unknown>>} rows
 * @returns {Array<Record<string, unknown>>}
 */
export function sortByCost(rows) {
  /** @type {(r: Record<string, unknown>) => number} */
  const ms = (r) => (typeof r["ms"] === "number" ? r["ms"] : -1);
  return [...rows].sort(
    (a, b) =>
      ms(b) - ms(a) ||
      Number(b["loc"]) - Number(a["loc"]) ||
      String(a["label"]).localeCompare(String(b["label"])),
  );
}

/**
 * 把一张表渲染成人读的几行。
 *
 * @param {Array<Record<string, unknown>>} rows
 * @param {{runs: Record<string, unknown>[], last: number, top: number | null,
 *   sources?: {precommit: number, premerge: number, platform: number},
 *   platformHint?: string | null | undefined}} opts
 * @returns {string[]}
 */
export function render(rows, { runs, last, top, sources, platformHint = null }) {
  const shown = top === null ? rows : rows.slice(0, top);
  const src = sources ?? { precommit: runs.length, premerge: 0, platform: 0 };
  const d0Budget = summarizeD0Budget(runs, { last });
  const d0Line =
    d0Budget.count > 0
      ? `  · D0 总时长（最近 ${d0Budget.count} 次）：中位 ${secs(d0Budget.medianMs)} / p90 ${secs(
          d0Budget.p90Ms,
        )} / 最高 ${secs(d0Budget.maxMs)}；预算 ≤ ${secs(d0Budget.budgetMs)} 中位、≤ ${secs(
          d0Budget.maxBudgetMs,
        )} 最高 ⇒ ${d0Budget.ok ? "✓ 在预算内" : "✗ 超出预算"}（逐项：node scripts/gates/precommit-timing.mjs --d0-budget）`
      : null;
  const lines = [
    `${TAG} 门禁 ROI 盘点（只读读数，**不判该留该删**；排序是候选不是判决）`,
    `  · 门禁 ${rows.length} 步（D0 形态前置档 ${rows.filter((r) => r["tier"] === "D0").length} / 重档 ${
      rows.filter((r) => r["tier"] === "D").length
    }）；判据脚本合计 ${rows.reduce((a, r) => a + Number(r["loc"] ?? 0), 0)} 行、` +
      `拖着用例 ${rows.reduce((a, r) => a + Number(r["testLines"] ?? 0), 0)} 行`,
    `  · ${timingNote(src.precommit, last, src)}`,
    ...(d0Line ? [d0Line] : []),
    ...(platformHint ? [platformHint] : []),
    `  · 维护热度三栏：近 ${WINDOW_DAYS} 天该脚本的提交数 / 近 ${WINDOW_DAYS} 天点名它的**未并入**片段数；` +
      "碎片并入 CHANGELOG 就不再计数 ⇒ 老门禁这一栏天然偏低，别单独拿它当证据",
    "",
    "  档  中位ms 样 态     脚本行 用例行 提交 碎片  参数面            脚本",
  ];
  for (const r of shown) {
    /* 没有样本的那一格念**为什么**没有：`未测量` = 三份来源里一条都没有这一档；
     * `无样本` = 有来源、但这条标签从没出现（这两件事折成同一个 `—` 就分不开了）。 */
    const state =
      r["timing"] === "measured" ? "已测" : r["timing"] === "no-sample" ? "无样本" : "未测量";
    lines.push(
      `  ${String(r["tier"]).padEnd(3)} ${String(r["ms"] ?? "—").padStart(6)} ${String(
        r["samples"] ?? 0,
      ).padStart(2)} ${state.padEnd(6)} ${String(r["loc"]).padStart(6)} ${String(
        r["testLines"],
      ).padStart(6)} ${String(r["churn"] ?? "—").padStart(4)} ${String(r["fragments"]).padStart(
        4,
      )}  ${String(r["args"] ?? "").padEnd(18)} ${r["script"]}`,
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
