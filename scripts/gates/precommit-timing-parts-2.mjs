import {
  stepsOf,
  groupsOf,
  median,
  secs,
  LEDGER_NAME,
  DEFAULT_LAST,
} from "./precommit-timing-parts.mjs";

/**
 * D0 总时长预算（规范 §13.5.8.3）：最近窗口内中位与单次最高都不得超过这两条线。
 * 阈值本身入 `.gate-thresholds.json` 的账；改数字要走阈值账（或同批改签字）。
 */
export const D0_BUDGET_MEDIAN_MS = 60_000;
export const D0_BUDGET_MAX_MS = 120_000;
/** 取最近多少次带 D0 组的提交记录来核算预算。 */
export const D0_BUDGET_WINDOW = 10;

/**
 * 读目录时用到的那两个 fs 动作（薄壳，不是 `typeof fs`）。
 *
 * 为什么本模块**没有**因为多了一个 import 就突然要补这几处类型：`noUncheckedIndexedAccess`
 * 开着，而下标取值的 `| undefined` 在「只被 node 直接执行」的文件里从不进 tsc 的图 ——
 * 现在 `run-affected-tests.mjs` import 了本模块（布局常量只许有一份），它就跟其余
 * 提交门槛脚本一样进了判决面，那几处**一直存在**的空位当场显形。修法按语义补，
 * 不是 `@ts-nocheck` 蒙过去。
 *
 * @typedef {{
 *   readdirSync: (dir: string) => string[],
 *   readFileSync: (file: string, encoding?: string) => string,
 * }} FsView
 */

/**
 * 账本 → 人读的文本。**渲染与数据分开**（`--json` 走上面那几个函数，不走这里），
 * 免得「给机器看的形状」被排版改动牵着走。
 *
 * @param {Record<string, unknown>[]} runs
 * @param {{last?: number}} [opts]
 * @returns {string}
 */
export function formatReport(runs, opts = {}) {
  const last = opts.last ?? DEFAULT_LAST;
  if (runs.length === 0) {
    return "[precommit-timing] 还没有记录 —— 提交一次就会有一条（账本在 .tmp/timing/，本机、不入库）。\n";
  }
  const shown = runs.slice(-last);
  const lines = [
    `[precommit-timing] 最近 ${shown.length} 次（共 ${runs.length} 条；账本 .tmp/timing/${LEDGER_NAME}，本机、不入库）`,
    "",
  ];

  const totals = shown.map((r) => Number(r["totalMs"]) || 0);
  lines.push(
    `  总时长：中位数 ${secs(median(totals))}　最快 ${secs(Math.min(...totals))}　最慢 ${secs(Math.max(...totals))}`,
  );
  const d0Budget = summarizeD0Budget(shown, { last: D0_BUDGET_WINDOW });
  if (d0Budget.count > 0) {
    const budgetTail = d0Budget.ok ? "✓ 在预算内" : "✗ 超出预算（用 --d0-budget 看逐项）";
    lines.push(
      `  D0 总时长：中位 ${secs(d0Budget.medianMs)}　最高 ${secs(d0Budget.maxMs)}　预算中位 ≤ ${secs(d0Budget.budgetMs)} / 最高 ≤ ${secs(d0Budget.maxBudgetMs)}　${budgetTail}`,
    );
  }
  lines.push("");
  lines.push("  逐次（新 → 旧）：");
  for (const run of [...shown].reverse()) {
    const at = String(run["at"] ?? "?")
      .replace("T", " ")
      .slice(0, 19);
    const staged = Number(run["stagedFiles"]) || 0;
    const code = Number(run["exitCode"]) || 0;
    const groups = groupsOf(run)
      .map((g) => `${g.name} ${secs(g.ms)}`)
      .join(" · ");
    lines.push(
      `    ${at}  ${secs(Number(run["totalMs"]) || 0).padStart(7)}  ` +
        `${code === 0 ? "绿" : `红(${code})`}  ${staged} 个文件  ${groups}`,
    );
  }

  /* 各步中位数：把「每次都不便宜」与「偶尔抽一下」分开。只打有记录的步骤，
   * 而**不打全部 51 步** —— 一屏读不完的表等于没人读。 */
  /** @type {Map<string, number[]>} */
  const byStep = new Map();
  /** @type {Map<string, number[]>} */
  const byGroup = new Map();
  for (const run of shown) {
    for (const s of stepsOf(run)) {
      byStep.set(s.name, [...(byStep.get(s.name) ?? []), s.ms]);
    }
    for (const g of groupsOf(run)) {
      byGroup.set(g.name, [...(byGroup.get(g.name) ?? []), g.ms]);
    }
  }
  if (byGroup.size > 0) {
    lines.push("");
    lines.push("  各组（中位数）：");
    for (const [name, values] of [...byGroup.entries()].sort(
      (a, b) => median(b[1]) - median(a[1]),
    )) {
      lines.push(`    组 ${name}  ${secs(median(values)).padStart(7)}`);
    }
  }
  if (byStep.size > 0) {
    const ranked = [...byStep.entries()]
      .map(([name, values]) => ({ name, ms: median(values), n: values.length }))
      .sort((a, b) => b.ms - a.ms);
    lines.push("");
    lines.push(`  D 组各步（中位数，前 ${Math.min(10, ranked.length)} 名）：`);
    for (const step of ranked.slice(0, 10)) {
      lines.push(
        `    ${secs(step.ms).padStart(7)}  ${step.name}${step.n < shown.length ? `（${step.n}/${shown.length} 次有记录）` : ""}`,
      );
    }
  }
  /* ── 组 C 的分文件读数 ────────────────────────────────────────────────
   * 这张表是**砍线的依据**，所以它必须自带分母与对账，否则它就是另一个「看起来有数
   * 其实没法比」的中位数表（§13.5.8.2.1 那句「记账自己的开销也要量，它会冒充判据的
   * 成本」是同一条纪律的另一半）。 */
  /** @type {Map<string, number[]>} */
  const byFile = new Map();
  let filesSeen = 0;
  for (const run of shown) {
    const arr = Array.isArray(run["files"]) ? run["files"] : [];
    filesSeen = Math.max(filesSeen, arr.length);
    for (const f of arr) {
      if (!f || typeof f.name !== "string") {
        continue;
      }
      byFile.set(f.name, [...(byFile.get(f.name) ?? []), Number(f.ms) || 0]);
    }
  }
  if (byFile.size > 0) {
    const ranked = [...byFile.entries()]
      .map(([name, values]) => ({ name, ms: median(values), n: values.length }))
      .sort((a, b) => b.ms - a.ms);
    const lastRun = shown.at(-1) ?? {};
    const expected = Number(lastRun["filesExpected"]) || 0;
    const missing = Number(lastRun["filesMissing"]) || 0;
    const cGroup = groupsOf(lastRun).find((g) => g.name === "C");
    const sumMs = ranked.reduce((s, r) => s + median(byFile.get(r.name) ?? []), 0);
    lines.push("");
    lines.push(
      `  组 C 各文件（中位数，前 ${Math.min(10, ranked.length)} 名；` +
        `共 ${ranked.length} 份有读数${expected > 0 ? ` / 清单 ${expected} 份` : ""}${
          missing > 0 ? `，缺 ${missing} 份**没有读数 —— 不是 0 秒**` : ""
        }）：`,
    );
    for (const f of ranked.slice(0, 10)) {
      lines.push(
        `    ${secs(f.ms).padStart(7)}  ${f.name}${f.n < shown.length ? `（${f.n}/${shown.length} 次有记录）` : ""}`,
      );
    }
    if (cGroup) {
      lines.push(
        `    对账（最近一次）：分文件之和 ${secs(sumMs)} ⇄ 组 C 墙钟 ${secs(cGroup.ms)} —— ` +
          `差 ${secs(Math.max(0, cGroup.ms - sumMs))} 是 vitest 启动 + 收集/transform + ` +
          "worker 拉起（junit 的 time 只算测试阶段），所以这张表用来**排序**，不能当墙钟",
      );
    }
  }
  /* ── 子进程 / 快照复用读数 ───────────────────────────────────────────── */
  /** @type {Map<string, {ms: number[], spawns: number[], reused: number[]}>} */
  const procScripts = new Map();
  let procSeen = 0;
  /** @type {Record<string, unknown> | null} */
  let procLast = null;
  for (const run of shown) {
    const proc = run["proc"];
    if (!proc || typeof proc !== "object") {
      continue;
    }
    const p = /** @type {Record<string, unknown>} */ (proc);
    const scripts = Array.isArray(p["scripts"]) ? p["scripts"] : [];
    if (scripts.length > 0) {
      procSeen += 1;
      procLast = p;
    }
    for (const raw of scripts) {
      if (!raw || typeof raw !== "object") {
        continue;
      }
      const s = /** @type {Record<string, unknown>} */ (raw);
      const name = typeof s["script"] === "string" ? s["script"] : "";
      if (!name) {
        continue;
      }
      const bucket = procScripts.get(name) ?? { ms: [], spawns: [], reused: [] };
      bucket.ms.push(Number(s["ms"]) || 0);
      bucket.spawns.push(Number(s["spawns"]) || 0);
      bucket.reused.push(Number(s["reused"]) || 0);
      procScripts.set(name, bucket);
    }
  }
  if (procSeen > 0 && procLast) {
    const ranked = [...procScripts.entries()]
      .map(([name, values]) => ({
        name,
        ms: median(values.ms),
        spawns: Math.round(median(values.spawns)),
        reused: Math.round(median(values.reused)),
        n: values.ms.length,
      }))
      .sort((a, b) => b.ms - a.ms || b.spawns - a.spawns);
    lines.push("");
    lines.push(
      `  子进程与快照复用（最近一次有读数：${procSeen} 次；记录 ${Number(procLast["records"]) || 0} 个进程 · ` +
        `子进程 ${Number(procLast["spawns"]) || 0} 个（git ${Number(procLast["gitSpawns"]) || 0}）· ` +
        `快照复用 ${Number(procLast["reused"]) || 0} 次）：`,
    );
    lines.push(`  Top 慢脚本（中位数，前 ${Math.min(8, ranked.length)} 名）：`);
    for (const s of ranked.slice(0, 8)) {
      lines.push(
        `    ${secs(s.ms).padStart(7)}  ${s.name}  子进程 ${s.spawns}  复用 ${s.reused}${s.n < procSeen ? `（${s.n}/${procSeen} 次有读数）` : ""}`,
      );
    }
    for (const slowest of ranked.slice(0, 1)) {
      const history = procScripts.get(slowest.name)?.ms ?? [];
      const prev = history.length > 1 ? history.at(-2) : undefined;
      const cur = history.at(-1) ?? slowest.ms;
      const trend =
        prev === undefined
          ? "暂无上一次可比读数"
          : prev === 0
            ? "上一次为 0ms"
            : `${secs(prev)} → ${secs(cur)}（${cur <= prev ? "↓" : "↑"}${Math.abs(
                Math.round(((cur - prev) / prev) * 100),
              )}%）`;
      lines.push(`  只降不增观察（最慢脚本 ${slowest.name}）：${trend}`);
    }
  }
  lines.push("");
  return `${lines.join("\n")}\n`;
}

/**
 * 「**这一次**的逐份耗时」—— `--files` 那一档的排版。
 *
 * `formatReport` 的组 C 段是**跨多次的中位数、封顶前 10**（一屏读不完的表等于没人读），
 * 而「我刚跑的这一次，哪几份最贵、各多久」是另一个问句 —— 这一格补的就是它的出口：
 * 打**指定的某一次**的**全量**逐份排名，自带分母与对账。三条边界与既有形态同源：
 *
 *   · **不新增判定**：取数仍走 `collectFileTimings` 落下的 `files[]`，排序就是降序，
 *     不另算一份；
 *   · **读不到就说读不到**：账本里那一次没有 `files[]`（钩子没递 `--junit-dir`、
 *     组 C 没跑、或账本被 `--clear` 过）⇒ 明写「没有逐份读数」，**不打一张空表
 *     冒充「每份都很快」**（§13.6.4.1 的口径）；
 *   · **不许被读成墙钟**：合计那句必须是「各份相加」（并发下它们在同时跑），
 *     与 §13.5.8.3 第九笔账那条口径一致。
 *
 * `--top N` 封顶时**必须念出省了多少行** —— 这一格的默认是全量，砍线是显式动作，
 * 与 `formatReport` 那种「默认封顶」方向相反。
 *
 * @param {Record<string, unknown>[]} runs 账本原文（新 → 旧以数组序为准，末条最新）
 * @param {{last?: number, top?: number}} [opts] `last` = 从末尾数的第几次（1 起，
 *   默认 1 = 最近一次）；`top` = 只打最贵前 N 名（0 / 缺省 = 全量）
 * @returns {string}
 */
export function formatFileTimings(runs, opts = {}) {
  const nth = Math.max(1, Math.round(Number(opts.last) || 1));
  const top = Math.max(0, Math.round(Number(opts.top) || 0));
  const run = runs.slice(-nth)[0];
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 控制流/类型把值收窄成恒假，保留运行期防御判据
  if (!run) {
    return (
      `[precommit-timing] 账本里没有第 ${nth} 次记录（共 ${runs.length} 条）—— ` +
      "先提交一次就会有。\n"
    );
  }
  const at = String(run["at"] ?? "?")
    .replace("T", " ")
    .slice(0, 19);
  const files = Array.isArray(run["files"]) ? run["files"] : [];
  if (files.length === 0) {
    return (
      `[precommit-timing] 这一次（${at}）**没有逐份读数** —— 钩子没递 \`--junit-dir\`` +
      "（组 C 没跑 / junit 没落盘）、组 C 清单为空，或账本被 `--clear` 过。\n" +
      "  这**不是**「每份都很快」，是「这一次没有分文件的账」。\n"
    );
  }
  const ranked = files
    .filter((f) => f && typeof f.name === "string")
    .map((f) => ({ name: String(f.name), ms: Number(f.ms) || 0 }))
    .sort((a, b) => b.ms - a.ms);
  const expected = Number(run["filesExpected"]) || 0;
  const missing = Number(run["filesMissing"]) || 0;
  const deduped = Number(run["filesDeduped"]) || 0;
  const cGroup = groupsOf(run).find((g) => g.name === "C");
  const sumMs = ranked.reduce((s, r) => s + r.ms, 0);
  const shown = top > 0 ? ranked.slice(0, top) : ranked;
  const lines = [
    `[precommit-timing] 组 C 逐份耗时 —— 最近第 ${nth} 次（${at}；账本 .tmp/timing/${LEDGER_NAME}，本机、不入库）`,
    `  共 ${ranked.length} 份有读数${
      expected > 0 ? ` / 清单 ${expected} 份` : ""
    }${missing > 0 ? `，缺 ${missing} 份**没有读数 —— 不是 0 秒**` : ""}${
      deduped > 0 ? `；同名读数后写覆盖先写，去重 ${deduped} 份（复跑那遍赢，更隔离）` : ""
    }`,
    "",
  ];
  for (const f of shown) {
    lines.push(`  ${secs(f.ms).padStart(7)}  ${f.name}`);
  }
  if (top > 0 && ranked.length > shown.length) {
    lines.push(`  ……（--top ${top}：只打最贵 ${top} 名，省了 ${ranked.length - shown.length} 行）`);
  }
  if (cGroup) {
    lines.push(
      `  对账：各份相加 ${secs(sumMs)} ⇄ 组 C 墙钟 ${secs(cGroup.ms)} —— ` +
        `差 ${secs(Math.max(0, cGroup.ms - sumMs))} 是 vitest 启动 + 收集/transform + ` +
        "worker 拉起（junit 的 time 只算测试阶段，且并发下各份在同时跑）—— " +
        "所以这一列用来**排序**，相加**不是**墙钟",
    );
  } else {
    lines.push(
      `  各份相加 ${secs(sumMs)}（那一次的记录里没有组 C 的墙钟可对账 —— ` +
        "并发下各份在同时跑，相加**不是**墙钟）",
    );
  }
  return `${lines.join("\n")}\n`;
}

/**
 * 从账本记录里取 D0 组墙钟（最近 `last` 条带 D0 组的记录）。
 * 缺 D0 组的记录不折成 0ms，直接不计数；一条都没有时由调用方按「没读数」处理。
 *
 * @param {ReadonlyArray<Record<string, unknown> | null | undefined>} runs
 * @param {number} [last]
 * @returns {number[]}
 */
export function d0Durations(runs, last = D0_BUDGET_WINDOW) {
  /** @type {number[]} */
  const all = [];
  for (const raw of Array.isArray(runs) ? runs : []) {
    if (!raw || typeof raw !== "object") {
      continue;
    }
    const d0 = groupsOf(raw).find((group) => group.name === "D0");
    if (d0) {
      all.push(d0.ms);
    }
  }
  const window = Math.max(1, Math.round(Number(last) || D0_BUDGET_WINDOW));
  return all.slice(-window);
}

/**
 * @param {number[]} values
 * @param {number} p 0~100
 * @returns {number}
 */
export function percentile(values, p) {
  if (values.length === 0) {
    return 0;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((Math.min(100, Math.max(0, p)) / 100) * sorted.length) - 1),
  );
  return sorted[rank] ?? 0;
}

/**
 * D0 总时长预算的纯函数核算：最近 `last` 次里中位 ≤ 中位线、单次最高 ≤ 最高线。
 *
 * @param {ReadonlyArray<Record<string, unknown> | null | undefined>} runs
 * @param {{budgetMs?: number, maxBudgetMs?: number, last?: number}} [opts]
 * @returns {{count: number, window: number, budgetMs: number, maxBudgetMs: number,
 *   minMs: number, medianMs: number, p90Ms: number, maxMs: number,
 *   overBudgetCount: number, overMedian: boolean, overMax: boolean, ok: boolean}}
 */
export function summarizeD0Budget(runs, opts = {}) {
  const budgetMs = Number(opts.budgetMs) || D0_BUDGET_MEDIAN_MS;
  const maxBudgetMs = Number(opts.maxBudgetMs) || D0_BUDGET_MAX_MS;
  const window = Math.max(1, Math.round(Number(opts.last) || D0_BUDGET_WINDOW));
  const samples = d0Durations(runs, window);
  const count = samples.length;
  const medianMs = median(samples);
  const maxMs = count > 0 ? Math.max(...samples) : 0;
  const minMs = count > 0 ? Math.min(...samples) : 0;
  const p90Ms = percentile(samples, 90);
  const overMedian = count > 0 && medianMs > budgetMs;
  const overMax = count > 0 && maxMs > maxBudgetMs;
  return {
    count,
    window,
    budgetMs,
    maxBudgetMs,
    minMs,
    medianMs,
    p90Ms,
    maxMs,
    overBudgetCount: samples.filter((ms) => ms > budgetMs).length,
    overMedian,
    overMax,
    ok: count > 0 && !overMedian && !overMax,
  };
}

/**
 * @param {ReturnType<typeof summarizeD0Budget>} summary
 * @returns {string}
 */
export function formatD0Budget(summary) {
  const lines = [
    `[precommit-timing] D0 总时长预算：中位 ≤ ${secs(summary.budgetMs)}、单次最高 ≤ ${secs(
      summary.maxBudgetMs,
    )}（窗口：最近 ${summary.window} 次带 D0 组的记录）`,
  ];
  if (summary.count === 0) {
    lines.push(
      "  没有 D0 读数 —— 不是 0 秒，也不构成「在预算内」。先提交一次让钩子记账，再重跑 `--d0-budget`。",
    );
    return `${lines.join("\n")}\n`;
  }
  lines.push(
    `  D0 读数（${summary.count} 次有 D0 组）：中位 ${secs(summary.medianMs)}　p90 ${secs(
      summary.p90Ms,
    )}　最快 ${secs(summary.minMs)}　最慢 ${secs(summary.maxMs)}`,
  );
  if (summary.ok) {
    lines.push("  ✓ 在预算内");
    return `${lines.join("\n")}\n`;
  }
  /** @type {string[]} */
  const reasons = [];
  if (summary.overMedian) {
    reasons.push(`中位 ${secs(summary.medianMs)} > ${secs(summary.budgetMs)}`);
  }
  if (summary.overMax) {
    reasons.push(`最高 ${secs(summary.maxMs)} > ${secs(summary.maxBudgetMs)}`);
  }
  lines.push(
    `  ✗ 超出预算：${reasons.join("；")}（窗口内 ${summary.overBudgetCount}/${summary.count} 次超过中位线）`,
  );
  return `${lines.join("\n")}\n`;
}

/**
 * `--d0-budget` 的三态退出码：2 = 没有读数（没结论），1 = 超预算，0 = 在预算内。
 *
 * @param {ReturnType<typeof summarizeD0Budget>} summary
 * @returns {number}
 */
export function d0BudgetExit(summary) {
  if (summary.count === 0) {
    return 2;
  }
  return summary.ok ? 0 : 1;
}
