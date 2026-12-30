import {
  stepsOf,
  groupsOf,
  median,
  secs,
  LEDGER_NAME,
  DEFAULT_LAST,
} from "./precommit-timing-parts.mjs";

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
