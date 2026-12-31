#!/usr/bin/env node
/**
 * check-scripts-runtime-ratchet.cjs —— `scripts/lib` 公共运行时的迁移棘轮与新增脚本约束。
 *
 * ## 立案现场
 *
 * `scripts/lib/` 抽出 8 个公共模块（`cli` / `fs` / `gate` / `git` / `json` / `platform` /
 * `proc` / `retry`）之后，首轮只迁了 12 份脚本。**迁移是一次性样板**：没有后续计划，
 * 也没有任何东西拦「新脚本再自己写一遍 spawn / stdout / argv 读取」——
 * 于是「收敛」只发生在提交那一天，第二天新写的每一份又把重复长回来。
 *
 * ## 它判什么（两块，方向相反）
 *
 *   ① **棘轮（只降不增）**：三条形态的**命中文件数**不许涨；基线
 *      （`scripts/gates/.scripts-runtime-ratchet-baseline.json`）同时记「已知带这三条形态的
 *      文件名单」，`--update` 只许收紧、拒涨。
 *   ② **新脚本零容忍**：名单之外的脚本再出现这三条形态 ⇒ 红。棘轮只答「总量没涨」，
 *      它挡不住「删两份旧的、添两份新的」这种对穿；这一块认**具体文件**，对穿当场红。
 *
 * ## 口径只有一份
 *
 * 三条形态的正则与「哪些文件进面」（`scripts/` 下的 `.mjs`/`.cjs`，排除 `scripts/lib/**`）
 * 都在 `scripts/lib/runtime-metrics.mjs`（`PATTERNS` 是唯一出处）。本脚本只做
 * 「读数 ⇄ 基线比较」与「逐文件判决」—— 抄一份正则到这里，两把尺子迟早各说各话（§12.12）。
 *
 * ## 三态退码
 *
 *   `0` = 三条形态都没涨、名单外没有新命中；
 *   `1` = 涨了 / 名单外命中（逐条点名文件与形态）；
 *   `2` = 没跑成（基线读不到 / 取不到跟踪清单 / 旗标写错）—— 不许当成「都干净」。
 *
 * 用法：
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs                 # 判定档
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs --report        # 只出读数与按域待迁移清单
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs --update        # 收紧基线（拒涨）
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan    # 刷新按域待迁移清单
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs --init          # 首次落地：基线不存在时才写
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs --json          # 机读
 */
const fs = require("node:fs");
const path = require("node:path");

const { scriptArgs } = require("../lib/cli.mjs");
const { gateResult, formatGateJson } = require("../lib/gate.mjs");
const metrics = require("../lib/runtime-metrics.mjs");

const ROOT = path.resolve(__dirname, "../..");
const BASELINE_REL = "scripts/gates/.scripts-runtime-ratchet-baseline.json";
const PLAN_REL = "scripts/lib/runtime-migration-plan.md";
const TAG = "[scripts-runtime]";

/**
 * 解析旗标；**拼错就退 2**，不静默回落到判定档 —— 一份会写盘的入口上，
 * 「以为在验其实在写」是最贵的那一种误读。
 *
 * @param {string[]} argv
 * @returns {{report: boolean, update: boolean, json: boolean, writePlan: boolean, init: boolean, bad: string[]}}
 */
function parseFlags(argv) {
  /** @type {{report: boolean, update: boolean, json: boolean, writePlan: boolean, init: boolean, bad: string[]}} */
  const out = { report: false, update: false, json: false, writePlan: false, init: false, bad: [] };
  for (const arg of argv) {
    if (arg === "--report") {
      out.report = true;
    } else if (arg === "--update") {
      out.update = true;
    } else if (arg === "--json") {
      out.json = true;
    } else if (arg === "--write-plan") {
      out.writePlan = true;
    } else if (arg === "--init") {
      out.init = true;
    } else {
      out.bad.push(arg);
    }
  }
  return out;
}

/**
 * 纯判断：读数 ⇄ 基线（棘轮那一半）。
 *
 * @param {Record<string, number>} counts 现算的三条形态命中文件数
 * @param {Record<string, number>} baselineCounts 基线记的值
 * @returns {string[]} 逐条「涨了」的话；空数组 = 没有涨
 */
function growthProblems(counts, baselineCounts) {
  /** @type {string[]} */
  const problems = [];
  for (const p of metrics.PATTERNS) {
    const before = Number(baselineCounts[p.id] ?? 0);
    const now = Number(counts[p.id] ?? 0);
    if (now > before) {
      problems.push(
        `${p.id}（${p.label}）涨了：基线 ${before} 份 → 现在 ${now} 份。` +
          `新脚本请走 ${p.runtime}；确要收紧就把旧脚本一起迁掉再 --update。`,
      );
    }
  }
  return problems;
}

/**
 * 纯判断：名单之外的新命中（新脚本零容忍那一半）。
 *
 * @param {Record<string, string[]>} hits 现算的逐形态文件清单
 * @param {Record<string, string[]>} baselineHits 基线记的名单
 * @returns {string[]}
 */
function newHitProblems(hits, baselineHits) {
  /** @type {string[]} */
  const problems = [];
  for (const p of metrics.PATTERNS) {
    const known = new Set(baselineHits[p.id] ?? []);
    for (const rel of hits[p.id] ?? []) {
      if (known.has(rel)) {
        continue;
      }
      problems.push(
        `${rel} 自己写了「${p.label}」，而它不在迁移账上 —— 新脚本不许再自建这一层，` +
          `改走 ${p.runtime}（口径见 scripts/README.md 的「公共运行时」一节）。`,
      );
    }
  }
  return problems;
}

/**
 * 基线 ⇄ 现算的对账（两份读数必须是同一份事实）。`--update` 只许收紧，所以基线
 * 记下的名单**必须**与现算逐条相等 —— 不等就说明有人改了脚本却没刷账（或反过来）。
 *
 * @param {{counts: Record<string, number>, hits: Record<string, string[]>}} measured
 * @param {{counts: Record<string, number>, hits: Record<string, string[]>}} baseline
 * @returns {string[]}
 */
function driftProblems(measured, baseline) {
  /** @type {string[]} */
  const problems = [];
  for (const p of metrics.PATTERNS) {
    const recorded = [...(baseline.hits[p.id] ?? [])].sort();
    const actual = [...(measured.hits[p.id] ?? [])].sort();
    if (recorded.length !== actual.length || recorded.some((rel, i) => actual[i] !== rel)) {
      problems.push(
        `${p.id} 的名单与现算不符（账上 ${recorded.length} 份 / 现算 ${actual.length} 份）——` +
          "脚本改了却没刷账；收紧跑 --update，扩张则说明本文不该被改（先迁旧脚本）。",
      );
    }
  }
  return problems;
}

/**
 * 现在该写回的那份基线（逐形态名单按文件名排序，保证 diff 稳定）。
 * @param {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}} measured
 * @returns {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}}
 */
function buildBaseline(measured) {
  /** @type {Record<string, string[]>} */
  const hits = {};
  for (const p of metrics.PATTERNS) {
    hits[p.id] = [...(measured.hits[p.id] ?? [])].sort();
  }
  return { files: measured.files, counts: measured.counts, hits };
}

/**
 * 读基线；读不到 / 形状不对 ⇒ 抛（调用方按退 2 处理，不许退成「都干净」）。
 * @param {string} root 仓库根
 * @returns {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}}
 */
function readBaseline(root) {
  const raw = JSON.parse(fs.readFileSync(path.join(root, BASELINE_REL), "utf8"));
  if (
    typeof raw !== "object" ||
    raw === null ||
    typeof raw.counts !== "object" ||
    raw.counts === null ||
    typeof raw.hits !== "object" ||
    raw.hits === null
  ) {
    throw new Error(`${BASELINE_REL} 形状不对（要有 counts 与 hits）`);
  }
  return /** @type {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}} */ (
    raw
  );
}

/**
 * 按域分组的待迁移清单（markdown）。**由现算读数生成**，不是手写的表：
 * 手写的表下一次有人迁移完就对不上，而「对不上」不会有任何东西报出来。
 *
 * 不用 markdown 表格：表格会被 oxfmt 对齐成补齐空格的形态，而生成器写的是紧凑形态
 * ⇒ 「生成 ⇄ 落盘」的逐字比对当场红。列表在两种形态下逐字相同，没有这个问题。
 *
 * @param {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}} measured
 * @param {string} [root] 仓库根；缺省取本模块算出来的 ROOT
 * @returns {string}
 */
function renderPlan(measured, root = ROOT) {
  const domains = metrics.pendingByDomain(root);
  const lines = [
    "# scripts 公共运行时迁移清单（按域分组）",
    "",
    "> 这份文件由 `node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan` 生成，",
    "> 判据 `check-scripts-runtime-ratchet.cjs` 的用例核它与现算读数一致 —— **别手改**。",
    "> 每迁完一批就重跑 `--update` 与 `--write-plan`（两份读数必须是同一份事实）。",
    "",
    `待迁移面：\`scripts/\` 下 ${measured.files} 份 \`.mjs\` / \`.cjs\`（不含 \`scripts/lib/**\`）。`,
    "",
    "## 三条形态的读数",
    "",
  ];
  for (const p of metrics.PATTERNS) {
    lines.push(
      `- \`${p.id}\` — ${p.label}：**${measured.counts[p.id] ?? 0} 份** → \`${p.runtime}\``,
    );
  }
  lines.push("", "## 按域待迁移份数", "");
  for (const d of domains) {
    lines.push(`- \`${d.domain}\`（${d.label}）：${d.files} 份`);
  }
  lines.push("", "## 逐文件（按域）", "");
  for (const d of domains) {
    lines.push(`### ${d.domain}（${d.label}）— ${d.files} 份`, "");
    for (const item of d.pending) {
      lines.push(`- \`${item.path}\` — ${item.lines.join(" / ")}`);
    }
    lines.push("");
  }
  return `${lines.join("\n").trimEnd()}\n`;
}

module.exports = {
  buildBaseline,
  driftProblems,
  growthProblems,
  main,
  newHitProblems,
  parseFlags,
  renderPlan,
};

/**
 * @param {string[]} argv
 * @param {{root?: string}} [deps] 用例注入另一棵树时传
 * @returns {number}
 */
function main(argv, deps = {}) {
  const root = deps.root ?? ROOT;
  const flags = parseFlags(argv);
  if (flags.bad.length > 0) {
    console.error(`${TAG} 不认识的参数：${flags.bad.join("、")}`);
    console.error(`${TAG} 只认 --report / --update / --init / --write-plan / --json`);
    return 2;
  }
  let measured;
  try {
    measured = metrics.measureRuntimeMigration(root);
  } catch (error) {
    console.error(`${TAG} 取不到读数：${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  if (flags.writePlan) {
    fs.writeFileSync(path.join(root, PLAN_REL), renderPlan(measured, root), "utf8");
    if (!flags.json) {
      console.log(`${TAG} 按域待迁移清单已刷新：${PLAN_REL}`);
    }
  }
  if (flags.init) {
    /* `--init` 只在基线**不存在**时可写：删掉基线再 `--init` 是一条放宽通道，而那条
     * 通道必须由人显式点名（`git diff` 里看得见），不能混进 `--update`。 */
    if (fs.existsSync(path.join(root, BASELINE_REL))) {
      console.error(
        `${TAG} 基线已经存在（${BASELINE_REL}）—— --init 只用于首次落地；收紧请用 --update（拒涨）。`,
      );
      return 2;
    }
    const seeded = buildBaseline(measured);
    fs.writeFileSync(path.join(root, BASELINE_REL), `${JSON.stringify(seeded, null, 2)}\n`, "utf8");
    if (!flags.json) {
      console.log(
        `${TAG} 基线已落地：${JSON.stringify(seeded.counts)}（待迁移面 ${seeded.files} 份）`,
      );
    }
    return 0;
  }
  let baseline;
  try {
    baseline = readBaseline(root);
  } catch (error) {
    console.error(`${TAG} 基线读不到：${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const growth = growthProblems(measured.counts, baseline.counts);
  if (flags.update) {
    if (growth.length > 0) {
      console.error(`${TAG} 拒绝把基线往上涨 —— ${growth.join("；")}`);
      console.error(
        `${TAG} 要收紧：先按 scripts/README.md 的「公共运行时」一节迁掉等量的旧脚本，` +
          "再跑 node scripts/gates/check-scripts-runtime-ratchet.cjs --update（只收不放）。",
      );
      return 1;
    }
    const next = buildBaseline(measured);
    fs.writeFileSync(path.join(root, BASELINE_REL), `${JSON.stringify(next, null, 2)}\n`, "utf8");
    if (!flags.json) {
      console.log(`${TAG} 基线已收紧：${JSON.stringify(next.counts)}（待迁移面 ${next.files} 份）`);
    }
    return 0;
  }
  if (flags.report) {
    console.log(`${TAG} 待迁移面 ${measured.files} 份脚本：`);
    for (const p of metrics.PATTERNS) {
      console.log(
        `  ${p.id.padEnd(12)} ${String(measured.counts[p.id] ?? 0).padStart(4)} 份（${p.label}）→ ${p.runtime}`,
      );
    }
    console.log(`${TAG} 已 import 公共层的脚本 ${metrics.migratedScripts(root).length} 份`);
    console.log(`${TAG} 按域（待迁移份数降序）：`);
    for (const d of metrics.pendingByDomain(root)) {
      console.log(`  ${d.domain.padEnd(16)} ${String(d.files).padStart(4)} 份 · ${d.label}`);
    }
    return 0;
  }
  const problems = [
    ...growth,
    ...newHitProblems(measured.hits, baseline.hits),
    ...driftProblems(measured, baseline),
  ];
  if (flags.json) {
    console.log(
      formatGateJson(
        gateResult({
          code: problems.length > 0 ? 1 : 0,
          problems,
          details: { files: measured.files, counts: measured.counts, baseline: baseline.counts },
        }),
      ),
    );
    return problems.length > 0 ? 1 : 0;
  }
  if (problems.length > 0) {
    console.error(`${TAG} ✗ ${problems.length} 条：`);
    for (const problem of problems) {
      console.error(`  ${problem}`);
    }
    return 1;
  }
  console.log(`${TAG} ✓ 三条形态都没涨（${JSON.stringify(measured.counts)}），名单与现算一致`);
  return 0;
}

if (require.main === module) {
  process.exit(main(scriptArgs()));
}
