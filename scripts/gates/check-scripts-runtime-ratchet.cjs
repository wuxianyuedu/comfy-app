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
 *   node scripts/gates/check-scripts-runtime-ratchet.cjs --report        # 只出读数（进度 / 分批剩余 / 按域）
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
const batches = require("../lib/runtime-migration-batches.mjs");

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
 *
 * `previous` 记**收紧之前**的三条形态份数：它让 `--report` 能回答「较上批降了多少」，
 * 而那个数不能由 `counts` 自己算（收紧之后 `counts` 就是现值，与现值比永远是 0）。
 * 只增不收的读数字段，**不参与** `growthProblems` / `driftProblems` 的判决。
 *
 * @param {{files: number, counts: Record<string, number>, hits: Record<string, string[]>}} measured
 * @param {Record<string, number>} [previousCounts] 收紧前的份数；缺省沿用现有基线的 `previous`
 * @returns {{files: number, counts: Record<string, number>, hits: Record<string, string[]>, previous: Record<string, number>}}
 */
function buildBaseline(measured, previousCounts = {}) {
  /** @type {Record<string, string[]>} */
  const hits = {};
  for (const p of metrics.PATTERNS) {
    hits[p.id] = [...(measured.hits[p.id] ?? [])].sort();
  }
  /** @type {Record<string, number>} */
  const previous = {};
  for (const p of metrics.PATTERNS) {
    previous[p.id] = Number(previousCounts[p.id] ?? measured.counts[p.id] ?? 0);
  }
  return { files: measured.files, counts: measured.counts, hits, previous };
}

/**
 * 「上一批」的份数：取基线记的 `previous`，缺（老台账 / 刚 --init）就退回 `counts`。
 * 退回是**有意的**：没有上一批时「较上批」只能是 0，而不是拿现值跟现值比出一个假的下降。
 *
 * @param {{counts: Record<string, number>, previous?: Record<string, number>}} baseline
 * @returns {Record<string, number>}
 */
function previousCountsOf(baseline) {
  const previous = baseline.previous;
  if (previous === undefined) {
    return baseline.counts;
  }
  return previous;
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
  return /** @type {{files: number, counts: Record<string, number>, hits: Record<string, string[]>, previous?: Record<string, number>}} */ (
    raw
  );
}

/**
 * 迁移清单（markdown）：**进度 + 分批计划 + 按域逐文件**。
 * **由现算读数生成**，不是手写的表：手写的表下一次有人迁移完就对不上，
 * 而「对不上」不会有任何东西报出来。
 *
 * 为什么正文里要有分批与验收：只有按域的逐文件名单时，读得出「谁还没迁」，
 * 读不出「先迁谁、每批降多少、什么时候算这一批做完」—— 那样的名单会长期躺在
 * 那里一动不动。批次与政策在 `scripts/lib/runtime-migration-batches.mjs`，份数
 * 一律现算，这里不抄第二份。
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
  const migrated = metrics.migratedScripts(root);
  const baseline = readBaselineOrEmpty(root);
  const progress = metrics.progressOf(measured, migrated, previousCountsOf(baseline));
  const planned = batches.planBatches(domains);
  const lines = [
    "# scripts 公共运行时迁移清单（进度 + 分批 + 按域逐文件）",
    "",
    "> 这份文件由 `node scripts/gates/check-scripts-runtime-ratchet.cjs --write-plan` 生成，",
    "> 判据 `check-scripts-runtime-ratchet.cjs` 的用例核它与现算读数一致 —— **别手改**。",
    "> 每迁完一批就重跑 `--update` 与 `--write-plan`（两份读数必须是同一份事实）。",
    "> 批次划分与验收口径是政策，住在 `scripts/lib/runtime-migration-batches.mjs`；",
    "> 份数一律现算，别在政策里抄一份会过期的数。",
    "",
    `待迁移面：\`scripts/\` 下 ${measured.files} 份 \`.mjs\` / \`.cjs\`（不含 \`scripts/lib/**\`）。`,
    "",
    "## 进度",
    "",
    `- 已 import 公共层的脚本：**${progress.migrated} / ${progress.face} 份**`,
    `- 仍命中至少一条形态（真正还要迁的）：**${progress.pendingFiles} 份**`,
    `- 一条形态都不占：${progress.cleanFiles} 份（= ${progress.face} − ${progress.pendingFiles}；与上一行口径不同，别互相减）`,
    `- 三条形态命中合计：**${progress.pendingTotal} 份次**（较上一批 ${signed(progress.deltaTotal)}）`,
    "",
  ];
  for (const f of progress.forms) {
    lines.push(
      `- \`${f.id}\`（${f.label}）：剩余 **${f.remaining} 份** · 上一批 ${f.previous} 份 · 较上批 ${signed(f.delta)} → \`${f.runtime}\``,
    );
  }
  lines.push(
    "",
    "「上一批」= 上一次 `--update` **收紧前**记的读数（基线的 `previous` 字段）；`--update` 是「一批做完」唯一的落账动作，`previous` 只在真降了的时候才换。",
    "",
    "## 分批计划（5 批）",
    "",
    "按域切（同一域共用一套调用约定与依赖），风险低的先做、判据本体与壳入口最后做。",
    "每批的份数是现算的：迁完一批 → `--update` → 批次会自然缩到 0 份。",
    "",
  );
  for (const b of planned.batches) {
    const forms = Object.entries(b.forms)
      .map(([id, n]) => `${id} ${n}`)
      .join(" / ");
    lines.push(
      `### ${b.id} · ${b.title}（风险 ${b.risk} · 目标第 ${b.week} 周）`,
      "",
      `- 剩余：**${b.files} 份**${forms === "" ? "" : `（${forms}）`}`,
      `- 域：${b.domains.map((d) => `\`${d.domain}\` ${d.files} 份`).join(" · ")}`,
      `- 为什么这一批：${b.why}`,
      "",
    );
  }
  if (planned.uncovered.length > 0) {
    lines.push(
      `- ⚠️ 未归批的域（计划里没有它，必须补进 \`MIGRATION_BATCHES\`）：${planned.uncovered
        .map((d) => `\`${d}\``)
        .join("、")}`,
      "",
    );
  }
  lines.push(
    "## 验收口径（每批的「完成定义」）",
    "",
    "一批**做完了**只认下面四条，少一条都不算：",
    "",
    "1. 该批域的剩余份数归零（`--report` 里那一批的份数为 0），三条形态的命中份数都降下来；",
    "2. 跑 `--update` 收紧基线（拒涨方向的唯一落账动作）+ `--write-plan` 刷新本清单；",
    "3. 该批域里被改的脚本仍过各自的用例与门禁（`pnpm exec vitest run --no-file-parallelism` 点名跑）；",
    "4. 收尾的 `changelog.d/<单号>-*.md` 写清「迁了哪些域、三条形态各降多少份」。",
    "",
    "**净收益判据**（对应迁移账里 `after.totalLines` 高于 `before` 那一格）：",
    "",
    "- 迁移允许**脚本侧行数上升**：公共层把三态退出码、`--json` 协议、整树回收收成一份实现，",
    "  代价是调用方要写 import 与参数对象；净收益**不看总行数**，看 `duplicateHelpers` 那六格",
    "  （`argv` / `repoRootLiteral` / `mainGuardLiteral` / `spawnSync` / 两份 `launcherShellImport`）",
    "  是否持续下降 —— 那六格才是「同一段逻辑被抄了几遍」的计数。",
    "- 判据在 `tests/scripts-lib-runtime.test.ts`：`totalLines` 只与现算比对（不做收敛判据），",
    "  `duplicateHelpers` 逐格要求比迁移前下降。",
    "",
    "## 三条形态的读数",
    "",
  );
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

/**
 * 带符号的增减：`0` / `+3` / `−3`。
 *
 * @param {number} n
 * @returns {string}
 */
function signed(n) {
  if (n === 0) {
    return "0";
  }
  return n > 0 ? `+${n}` : `−${Math.abs(n)}`;
}

/**
 * 读基线；读不到 / 坏形状回一份空账（`counts: {}`）—— 只给**渲染与读数**用：
 * 判决路径（`main` 的判定档）仍然严格要求基线可读，读不到退 2。
 *
 * @param {string} root
 * @returns {{counts: Record<string, number>}}
 */
function readBaselineOrEmpty(root) {
  try {
    return readBaseline(root);
  } catch {
    return { counts: {} };
  }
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
    const seeded = buildBaseline(measured, measured.counts);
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
    /* `previous` 只在**真降了**的时候换成旧的现值：没降就跑 `--update` 不该把
     * 「较上批降了多少」这个读数抹成 0 —— 那一格记的是「上一批收尾之后的下降」。 */
    const decreased = metrics.PATTERNS.some(
      (p) => Number(measured.counts[p.id] ?? 0) < Number(baseline.counts[p.id] ?? 0),
    );
    const next = buildBaseline(measured, decreased ? baseline.counts : previousCountsOf(baseline));
    fs.writeFileSync(path.join(root, BASELINE_REL), `${JSON.stringify(next, null, 2)}\n`, "utf8");
    if (!flags.json) {
      const drop = metrics.PATTERNS.map((p) => {
        const before = Number(previousCountsOf(baseline)[p.id] ?? next.counts[p.id] ?? 0);
        const now = Number(next.counts[p.id] ?? 0);
        return `${p.id} ${before} → ${now}`;
      }).join("、");
      console.log(`${TAG} 基线已收紧：${JSON.stringify(next.counts)}（待迁移面 ${next.files} 份）`);
      console.log(`${TAG} 较上批收尾：${drop}`);
    }
    return 0;
  }
  if (flags.report) {
    const domains = metrics.pendingByDomain(root);
    const progress = metrics.progressOf(
      measured,
      metrics.migratedScripts(root),
      previousCountsOf(baseline),
    );
    if (flags.json) {
      console.log(
        formatGateJson(
          gateResult({
            code: 0,
            details: {
              files: measured.files,
              counts: measured.counts,
              baseline: baseline.counts,
              progress,
              batches: batches.planBatches(domains).batches.map((b) => ({
                id: b.id,
                title: b.title,
                risk: b.risk,
                week: b.week,
                files: b.files,
              })),
            },
          }),
        ),
      );
      return 0;
    }
    console.log(`${TAG} 待迁移面 ${measured.files} 份脚本：`);
    for (const f of progress.forms) {
      console.log(
        `  ${f.id.padEnd(12)} ${String(f.remaining).padStart(4)} 份（${f.label}）· 较上批 ${signed(f.delta)} → ${f.runtime}`,
      );
    }
    console.log(
      `${TAG} 进度：已迁 ${progress.migrated} / ${progress.face} 份 · 仍待迁 ${progress.pendingFiles} 份` +
        ` · 干净 ${progress.cleanFiles} 份 · 三条形态合计 ${progress.pendingTotal} 份次（较上批 ${signed(progress.deltaTotal)}）`,
    );
    const planned = batches.planBatches(domains);
    console.log(`${TAG} 分批剩余（${planned.batches.length} 批）：`);
    for (const b of planned.batches) {
      console.log(`  ${b.id} ${b.title} · 风险 ${b.risk} · 第 ${b.week} 周 · ${b.files} 份`);
    }
    if (planned.uncovered.length > 0) {
      console.log(`${TAG} ⚠️ 未归批的域：${planned.uncovered.join("、")}`);
    }
    console.log(`${TAG} 按域（待迁移份数降序）：`);
    for (const d of domains) {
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
