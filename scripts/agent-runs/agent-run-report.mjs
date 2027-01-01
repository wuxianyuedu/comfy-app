/**
 * agent-run-report.mjs —— AI 开发过程日志的**聚合读数与摩擦点归并**（纯函数，不读盘也不写盘）。
 *
 * 输入是 `agent-run-core.mjs` 读出来的事件流，输出是「可按周看的那张账」：
 * 每任务耗时分布、门禁失败与重试、重复失败的命令、用户介入、首次通过率、等待、
 * 返工次数，以及 Top 摩擦点（每一条都指回原始 run 日志路径）。
 *
 * ## 三态纪律
 *
 * 「没跑到」与「绿」**必须分开**：门禁/测试事件按 `green` / `red` / `skip` / `unrun` 四态计，
 * 一条门禁事件都没有的 run 记进 `noGateRuns`，**不算通过**。报告只是派生视图 ——
 * 判定与执行者仍是 `scripts/gates/**` 那一批，这里一个判据也不发明。
 */
import path from "node:path";

/** 一次「慢步骤」的归因门槛（毫秒）：只进摩擦点候选，不改任何退出码。 */
export const SLOW_STEP_MS = 120_000;
/** 摩擦点榜单保留的条数上限（一屏读不完的表等于没人读）。 */
export const FRICTION_TOP_N = 10;

/**
 * 聚合窗口：`--last 7d` / `24h` / `2w` 或 `--since yyyy-mm-dd` 解析成起始日（UTC）。
 *
 * @param {string} window
 * @param {Date} [now]
 * @returns {{ok: true, sinceDay: string} | {ok: false, reason: string}}
 */
export function parseWindow(window, now = new Date()) {
  const raw = String(window).trim();
  const dayRe = /^(?<day>\d{4}-\d{2}-\d{2})$/;
  const day = dayRe.exec(raw);
  if (day?.groups?.["day"] !== undefined) {
    return { ok: true, sinceDay: day.groups["day"] };
  }
  const rel = /^(?<n>\d+)(?<unit>[dhw])$/.exec(raw);
  const relN = rel?.groups?.["n"];
  const relUnit = rel?.groups?.["unit"];
  if (relN !== undefined && relUnit !== undefined) {
    const n = Number(relN);
    const unit = relUnit;
    const days = unit === "d" ? n : unit === "w" ? n * 7 : n / 24;
    const ms = now.getTime() - days * 24 * 60 * 60 * 1000;
    return { ok: true, sinceDay: new Date(ms).toISOString().slice(0, 10) };
  }
  return { ok: false, reason: `认不出窗口「${raw}」—— 用 7d / 24h / 2w 或 yyyy-mm-dd` };
}

/** @param {unknown} value */
function asNumber(value) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** @param {unknown} value */
function asString(value) {
  return typeof value === "string" ? value : "";
}

/**
 * 单条事件是不是门禁/测试读数（决定四态统计面）。
 * @param {Record<string, unknown>} e
 */
function isGateEvent(e) {
  const phase = asString(e["phase"]);
  return phase === "gate" || phase === "test";
}

/**
 * 一份 run 的归并读数（`summarizeRun()` 的返回形状）。
 *
 * @typedef {{
 *   runId: string,
 *   file: string,
 *   displayPath: string,
 *   events: number,
 *   broken: number,
 *   status: string,
 *   startedAt: string,
 *   durationMs: number,
 *   phaseMs: Record<string, number>,
 *   results: {green: number, red: number, skip: number, unrun: number},
 *   gateSeen: boolean,
 *   firstGateResult: string,
 *   retries: number,
 *   failures: Record<string, number>,
 *   interventions: number,
 *   waitsMs: number,
 *   rework: number,
 *   files: string[],
 *   slow: Array<{name: string, ms: number}>,
 *   issue: string,
 *   branch: string,
 *   commit: string,
 *   pr: string,
 * }} RunSummary
 */

/**
 * 一条 Top 摩擦点（`aggregateRuns()` 的 `friction` 元素）。
 *
 * @typedef {{kind: string, label: string, count: number, runs: string[], logs: string[]}} FrictionRow
 */

/**
 * 跨 run 聚合读数（`aggregateRuns()` 的返回形状）。
 *
 * @typedef {{
 *   runs: number,
 *   statuses: Record<string, number>,
 *   durations: {totalMs: number, medianMs: number, p95Ms: number, maxMs: number},
 *   phaseMs: Record<string, number>,
 *   results: {green: number, red: number, skip: number, unrun: number},
 *   retries: number,
 *   interventions: number,
 *   waitsMs: number,
 *   rework: number,
 *   gateRuns: number,
 *   firstPassRate: number | null,
 *   noGateRuns: string[],
 *   friction: FrictionRow[],
 *   items: RunSummary[],
 * }} Aggregate
 */

/**
 * 把一份 run 的事件流归成一行读数。
 *
 * @param {{runId: string, file: string, events: Array<Record<string, unknown>>, broken?: number}} input
 * @returns {RunSummary}
 */
export function summarizeRun(input) {
  const events = input.events;
  const times = events.map((e) => Date.parse(asString(e["ts"]))).filter((t) => Number.isFinite(t));
  const startedAt = times.length > 0 ? Math.min(...times) : Number.NaN;
  const endedAt = times.length > 0 ? Math.max(...times) : Number.NaN;
  /** @type {Record<string, number>} */
  const phaseMs = {};
  /** @type {{green: number, red: number, skip: 0, unrun: number}} */
  const resultCount = { green: 0, red: 0, skip: 0, unrun: 0 };
  /** @type {Map<string, number>} */
  const failures = new Map();
  /** @type {Map<string, number>} */
  const redStreaks = new Map();
  /** @type {Set<string>} */
  const files = new Set();
  /** @type {Array<{name: string, ms: number}>} */
  const slow = [];
  let retries = 0;
  let interventions = 0;
  let waitsMs = 0;
  let rework = 0;
  let gateSeen = false;
  let firstGateResult = "";
  let sawRed = false;
  let status = asString(events.at(-1)?.["status"]) || "unknown";
  let issue = "";
  let branch = "";
  let commit = "";
  let pr = "";

  for (const e of events) {
    const phase = asString(e["phase"]);
    if (phase === "wrapup" && asString(e["status"]) !== "") {
      status = asString(e["status"]);
    }
    if (asString(e["issue"]) !== "") {
      issue = asString(e["issue"]);
    }
    if (asString(e["branch"]) !== "") {
      branch = asString(e["branch"]);
    }
    if (asString(e["commit"]) !== "") {
      commit = asString(e["commit"]);
    }
    if (asString(e["pr"]) !== "") {
      pr = asString(e["pr"]);
    }
    const ms = asNumber(e["durationMs"]);
    if (phase !== "") {
      phaseMs[phase] = (phaseMs[phase] ?? 0) + ms;
    }
    if (phase === "wait") {
      waitsMs += ms;
    }
    if (e["userIntervention"] === true) {
      interventions += 1;
    }
    const fileList = e["files"];
    if (Array.isArray(fileList)) {
      for (const f of fileList) {
        if (typeof f === "string") {
          files.add(f);
        }
      }
    }
    if (ms >= SLOW_STEP_MS && asString(e["name"]) !== "") {
      slow.push({ name: asString(e["name"]), ms });
    }
    if (phase === "edit" && sawRed) {
      /* 门禁红过之后又动代码 = 返工一次（「改一次就绿」与「红两个来回」的区别）。 */
      rework += 1;
    }
    if (!isGateEvent(e)) {
      continue;
    }
    gateSeen = true;
    const result = asString(e["result"]);
    const key = result === "green" || result === "red" || result === "skip" ? result : "unrun";
    if (key === "green") {
      resultCount.green += 1;
    } else if (key === "red") {
      resultCount.red += 1;
    } else if (key === "skip") {
      resultCount.skip += 1;
    } else {
      resultCount.unrun += 1;
    }
    if (firstGateResult === "") {
      firstGateResult = key;
    }
    const name = asString(e["name"]) || "(未命名门禁)";
    if (key === "red") {
      sawRed = true;
      failures.set(name, (failures.get(name) ?? 0) + 1);
      redStreaks.set(name, (redStreaks.get(name) ?? 0) + 1);
      if ((redStreaks.get(name) ?? 0) > 1 || asNumber(e["attempt"]) > 1) {
        retries += 1;
      }
    } else {
      redStreaks.set(name, 0);
      if (asNumber(e["attempt"]) > 1) {
        retries += 1;
      }
    }
  }
  return {
    runId: input.runId,
    file: input.file,
    displayPath: input.file.split(path.sep).slice(-2).join("/"),
    events: events.length,
    broken: input.broken ?? 0,
    status,
    startedAt: Number.isFinite(startedAt) ? new Date(startedAt).toISOString() : "",
    durationMs: Number.isFinite(startedAt) && Number.isFinite(endedAt) ? endedAt - startedAt : 0,
    phaseMs,
    results: resultCount,
    gateSeen,
    firstGateResult,
    retries,
    failures: Object.fromEntries([...failures.entries()].sort((a, b) => b[1] - a[1])),
    interventions,
    waitsMs,
    rework,
    files: [...files].sort(),
    slow,
    issue,
    branch,
    commit,
    pr,
  };
}

/**
 * 跨 run 聚合：耗时分布 / 四态计数 / Top 摩擦点（每条带 run 与原始日志路径）。
 *
 * @param {RunSummary[]} runs
 * @returns {Aggregate}
 */
export function aggregateRuns(runs) {
  const durations = runs.map((r) => r.durationMs).sort((a, b) => a - b);
  const totalMs = durations.reduce((a, b) => a + b, 0);
  const median = durations.length === 0 ? 0 : (durations[Math.floor(durations.length / 2)] ?? 0);
  const p95 =
    durations.length === 0
      ? 0
      : (durations[Math.min(durations.length - 1, Math.floor(durations.length * 0.95))] ?? 0);
  /** @type {Record<string, number>} */
  const phaseMs = {};
  /** @type {{green: number, red: number, skip: number, unrun: number}} */
  const results = { green: 0, red: 0, skip: 0, unrun: 0 };
  /** @type {Record<string, number>} */
  const statuses = {};
  /** @type {Map<string, {count: number, runs: string[]}>} */
  const failureNames = new Map();
  let retries = 0;
  let interventions = 0;
  let waitsMs = 0;
  let rework = 0;
  let gateRuns = 0;
  let firstPassRuns = 0;
  const noGateRuns = [];
  /** @type {Array<{name: string, ms: number, runId: string}>} */
  const slowSteps = [];

  for (const r of runs) {
    statuses[r.status] = asNumber(statuses[r.status]) + 1;
    for (const [k, v] of Object.entries(r.phaseMs)) {
      phaseMs[k] = (phaseMs[k] ?? 0) + v;
    }
    results.green += r.results.green;
    results.red += r.results.red;
    results.skip += r.results.skip;
    results.unrun += r.results.unrun;
    retries += r.retries;
    interventions += r.interventions;
    waitsMs += r.waitsMs;
    rework += r.rework;
    for (const [name, count] of Object.entries(r.failures)) {
      const row = failureNames.get(name) ?? { count: 0, runs: [] };
      row.count += count;
      row.runs.push(r.runId);
      failureNames.set(name, row);
    }
    if (r.gateSeen) {
      gateRuns += 1;
      if (r.firstGateResult === "green") {
        firstPassRuns += 1;
      }
    } else {
      noGateRuns.push(r.runId);
    }
    for (const s of r.slow) {
      slowSteps.push({ ...s, runId: r.runId });
    }
  }
  const byRunId = new Map(runs.map((r) => [r.runId, r.displayPath]));
  /** @type {Array<{kind: string, label: string, count: number, runs: string[], logs: string[]}>} */
  const friction = [];
  for (const [name, row] of failureNames) {
    const uniq = [...new Set(row.runs)];
    friction.push({
      kind: "gate-failure",
      label: `门禁/测试反复红：${name}`,
      count: row.count,
      runs: uniq,
      logs: uniq.map((id) => byRunId.get(id) ?? ""),
    });
  }
  slowSteps.sort((a, b) => b.ms - a.ms);
  for (const s of slowSteps.slice(0, FRICTION_TOP_N)) {
    friction.push({
      kind: "slow-step",
      label: `单步超 ${Math.round(SLOW_STEP_MS / 1000)}s：${s.name}`,
      count: Math.round(s.ms / 1000),
      runs: [s.runId],
      logs: [byRunId.get(s.runId) ?? ""],
    });
  }
  friction.sort((a, b) => b.count - a.count);
  return {
    runs: runs.length,
    statuses,
    durations: { totalMs, medianMs: median, p95Ms: p95, maxMs: durations.at(-1) ?? 0 },
    phaseMs,
    results,
    retries,
    interventions,
    waitsMs,
    rework,
    gateRuns,
    firstPassRate: gateRuns === 0 ? null : firstPassRuns / gateRuns,
    noGateRuns,
    friction: friction.slice(0, FRICTION_TOP_N),
    items: runs,
  };
}

/**
 * 人读一屏：指标段 + Top 摩擦点（每条指回 run 日志路径）。
 *
 * @param {Aggregate} agg
 * @param {{sinceDay: string, window?: string}} meta
 * @returns {string[]}
 */
export function renderReport(agg, meta) {
  const secs = (/** @type {number} */ ms) => `${(ms / 1000).toFixed(1)}s`;
  const rate =
    agg.firstPassRate === null
      ? "未测到（窗口内没有门禁事件）"
      : `${(agg.firstPassRate * 100).toFixed(0)}%`;
  const lines = [
    `[dev:report] AI 开发过程聚合（${meta.window ?? meta.sinceDay} · 自 ${meta.sinceDay} 起 · ${agg.runs} 个 run）`,
    `[dev:report] 耗时：合计 ${secs(agg.durations.totalMs)} · 中位 ${secs(agg.durations.medianMs)} · P95 ${secs(agg.durations.p95Ms)} · 最长 ${secs(agg.durations.maxMs)}`,
    `[dev:report] 最终状态：${
      Object.entries(agg.statuses)
        .map(([k, v]) => `${k} ${v}`)
        .join(" · ") || "（无 run）"
    }`,
    `[dev:report] 门禁/测试四态：绿 ${agg.results.green} · 红 ${agg.results.red} · 跳过 ${agg.results.skip} · 没跑到 ${agg.results.unrun}`,
    `[dev:report] 首次通过率：${rate}（有门禁事件的 run ${agg.gateRuns} 个）· 没跑到门禁的 run ${agg.noGateRuns.length} 个`,
    `[dev:report] 摩擦计数：失败重试 ${agg.retries} · 用户介入 ${agg.interventions} · 等待 ${secs(agg.waitsMs)} · 返工 ${agg.rework}`,
  ];
  if (agg.noGateRuns.length > 0) {
    lines.push(`[dev:report] 没跑到门禁的 run（不算通过）：${agg.noGateRuns.join("、")}`);
  }
  lines.push("[dev:report] ▍Top 摩擦点");
  if (agg.friction.length === 0) {
    lines.push("[dev:report]   （窗口内没有摩擦点记录）");
  }
  for (const f of agg.friction) {
    const logs = [...new Set(f.logs)].filter((p) => p !== "").join("、");
    lines.push(`[dev:report]   ${f.count} × ${f.label} —— run ${f.runs.join("、")}（${logs}）`);
  }
  lines.push("[dev:report] ▍逐 run");
  for (const r of agg.items) {
    const issueNote = r.issue ? ` · #${r.issue}` : " · 未关联工单";
    const branchNote = r.branch ? ` · ${r.branch}` : " · 未关联分支";
    const prNote = r.pr ? ` · PR #${r.pr}` : "";
    lines.push(
      `[dev:report]   ${r.runId} · ${r.status} · ${secs(r.durationMs)} · 门禁 ${r.results.green}/${r.results.red}（绿/红）` +
        `${issueNote}${branchNote}${prNote} · ${r.displayPath}`,
    );
  }
  return lines;
}

/**
 * 一份 run 的人读摘要（落盘成 `summary.md` 与本报告 `--run` 共用同一份渲染）。
 *
 * @param {RunSummary} run
 * @returns {string}
 */
export function renderRunSummary(run) {
  const secs = (/** @type {number} */ ms) => `${(ms / 1000).toFixed(1)}s`;
  const lines = [
    `# run ${run.runId}`,
    "",
    `- 最终状态：**${run.status}**`,
    `- 耗时：${secs(run.durationMs)}（事件 ${run.events} 条，坏行 ${run.broken}）`,
    `- 关联：工单 ${run.issue ? `#${run.issue}` : "未关联"} · 分支 ${run.branch || "未关联"} · commit ${run.commit || "未关联"} · PR ${run.pr ? `#${run.pr}` : "未关联"}`,
    `- 门禁/测试四态：绿 ${run.results.green} · 红 ${run.results.red} · 跳过 ${run.results.skip} · 没跑到 ${run.results.unrun}`,
    `- 摩擦：失败重试 ${run.retries} · 用户介入 ${run.interventions} · 等待 ${secs(run.waitsMs)} · 返工 ${run.rework}`,
    `- 改动文件：${run.files.length === 0 ? "（无）" : run.files.join("、")}`,
    `- 原始事件：\`${run.displayPath}\``,
  ];
  return `${lines.join("\n")}\n`;
}
