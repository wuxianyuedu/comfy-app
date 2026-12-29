#!/usr/bin/env node
// 运行时性能采集的汇总入口（`pnpm perf:report`，#5195）。
//
// 数据从哪来：应用里的 `src/lib/perf/runtime-collector.ts` 在真实使用中自动
// 采集（longtask / LoAF 长动画帧 / 慢交互 / 慢资源 / 堆），按批 POST 到
// `/api/perf/collect`，逐行追加到 `log/current/perf/runtime.jsonl`（每次启动的
// 运行目录随整包归档进 `log/runs/<日期>/perf/`，所以 `--all` 能看历史运行）。
//
// 这个脚本只做一件事：把这些原始行**排序成「哪里慢」**——LoAF 按时长降序
// （带 script / style+layout 拆分与来源 URL 归因），慢交互、慢资源、长任务、
// 堆趋势各一张表。目的不是判红绿，而是给后续优化排期一份可引用的读数。
//
// 用法：
//   pnpm perf:report            # 只看本次运行（log/current/perf）
//   pnpm perf:report --all      # 连同历史运行（log/runs/*/perf）
//   pnpm perf:report --json     # 机器可读
//   pnpm perf:report --clear    # 清掉本次运行的采集文件（不动历史归档）
//
// 退出码：0 有读数 / 3 没找到采集文件（= 采集器没跑过，不是「没有慢点」）。
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const CURRENT_DIR = path.join(ROOT, "log", "current", "perf");
const RUNS_DIR = path.join(ROOT, "log", "runs");
/** 读 JSONL 文件为记录数组（坏行跳过，行内不含换行保证）。@param {string} file */
/** @param {string} file @returns {Array<Record<string, unknown>>} */
function readJsonl(file) {
  const text = fs.readFileSync(file, "utf8");
  const out = [];
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && typeof parsed.kind === "string") {
        out.push(parsed);
      }
    } catch {
      /* 坏行跳过 */
    }
  }
  return out;
}
/** 收集采集文件（本次运行 + 可选历史）。
 *  @param {boolean} all
 *  @returns {Array<string>} */
function collectFiles(all) {
  /** @type {Array<string>} */
  const files = [];
  /** @param {string} dir */
  const listJsonl = (dir) => {
    if (!fs.existsSync(dir)) {
      return;
    }
    for (const name of fs.readdirSync(dir)) {
      if (name.endsWith(".jsonl")) {
        files.push(path.join(dir, name));
      }
    }
  };
  listJsonl(CURRENT_DIR);
  if (all && fs.existsSync(RUNS_DIR)) {
    for (const run of fs.readdirSync(RUNS_DIR)) {
      listJsonl(path.join(RUNS_DIR, run, "perf"));
    }
  }
  return files;
}

/**
 * 把记录汇总成可读结论（纯函数，单测直接喂记录）。
 * @param {Array<Record<string, unknown>>} records
 * @returns {{
 *   total: number,
 *   slowQueries: Array<{ at: number, durationMs: number, sql: string, caller: string }>,
 *   loafTop: Array<{ at: number, durationMs: number, blockingMs: number, scriptMs: number, styleLayoutMs: number, view: string, sourceUrls: Array<string> }>,
 *   slowEvents: Array<{ name: string, durationMs: number, view: string }>,
 *   slowResources: Array<{ name: string, durationMs: number }>,
 *   longtasksByView: Array<{ view: string, count: number, sumMs: number }>,
 *   inp: { valueMs: number, interactions: number, top: Array<{ durationMs: number, name: string, view: string }> } | null,
 *   loafPercentiles: { p50: number, p95: number } | null,
 *   heap: { firstUsedMb: number, lastUsedMb: number } | null,
 * }}
 */
export function summarizeRecords(records) {
  /** @param {unknown} value @returns {number} */
  const num = (value) => (typeof value === "number" && Number.isFinite(value) ? value : 0);
  /** @param {unknown} value @returns {string} */
  const str = (value) => (typeof value === "string" ? value : "");

  const loafTop = records
    .filter((record) => record["kind"] === "loaf")
    .sort((a, b) => num(b["durationMs"]) - num(a["durationMs"]))
    .slice(0, 10)
    .map((record) => ({
      at: num(record["at"]),
      durationMs: num(record["durationMs"]),
      blockingMs: num(record["blockingMs"]),
      scriptMs: num(record["scriptMs"]),
      styleLayoutMs: num(record["styleLayoutMs"]),
      view: str(record["view"]),
      sourceUrls: Array.isArray(record["sourceUrls"])
        ? record["sourceUrls"].slice(0, 5).map(String)
        : [],
    }));

  const slowEvents = records
    .filter((record) => record["kind"] === "slow-event")
    .sort((a, b) => num(b["durationMs"]) - num(a["durationMs"]))
    .slice(0, 10)
    .map((record) => ({
      name: str(record["name"]),
      durationMs: num(record["durationMs"]),
      view: str(record["view"]),
    }));

  const slowResources = records
    .filter((record) => record["kind"] === "slow-resource")
    .sort((a, b) => num(b["durationMs"]) - num(a["durationMs"]))
    .slice(0, 10)
    .map((record) => ({ name: str(record["name"]), durationMs: num(record["durationMs"]) }));

  /** @type {Map<string, { view: string, count: number, sumMs: number }>} */
  const byView = new Map();
  for (const record of records) {
    if (record["kind"] !== "longtask") {
      continue;
    }
    const view = str(record["view"]) || "unknown";
    const entry = byView.get(view) ?? { view, count: 0, sumMs: 0 };
    entry.count += 1;
    entry.sumMs += num(record["durationMs"]);
    byView.set(view, entry);
  }
  const longtasksByView = [...byView.values()].sort((a, b) => b.sumMs - a.sumMs);

  /* INP（Interaction to Next Paint 的口径）：每次交互按 interactionId 取最大
   * 事件时长，再对这些「每次交互的最长时长」取 P98（web-vitals 的近似算法）。
   * 浏览器没给 interactionId（0）时按「1s 窗口 + 事件名」兜底分组。 */
  const interactionGroups = new Map();
  for (const record of records) {
    if (record["kind"] !== "interaction") {
      continue;
    }
    const duration = num(record["durationMs"]);
    const rawId = num(record["interactionId"]);
    const key =
      rawId > 0
        ? `id:${rawId}`
        : `fallback:${str(record["name"])}:${Math.floor(num(record["at"]) / 1000)}`;
    const current = interactionGroups.get(key);
    if (current === undefined || duration > current.durationMs) {
      interactionGroups.set(key, {
        durationMs: duration,
        name: str(record["name"]),
        view: str(record["view"]),
      });
    }
  }
  const perInteraction = [...interactionGroups.values()].sort(
    (a, b) => b.durationMs - a.durationMs,
  );
  const p98Index = Math.max(0, Math.ceil(perInteraction.length * 0.02) - 1);
  const inp =
    perInteraction.length > 0
      ? {
          valueMs: perInteraction[p98Index].durationMs,
          interactions: perInteraction.length,
          top: perInteraction.slice(0, 5),
        }
      : null;

  /* 慢查询 Top（#5389）：按耗时降序取前 10，SQL 已在采集侧截断。 */
  const slowQueries = records
    .filter((record) => record["kind"] === "db-slow-query")
    .sort((a, b) => num(b["durationMs"]) - num(a["durationMs"]))
    .slice(0, 10)
    .map((record) => ({
      at: num(record["at"]),
      durationMs: num(record["durationMs"]),
      sql: str(record["sql"]),
      caller: str(record["caller"]),
    }));

  const loafDurations = records
    .filter((record) => record["kind"] === "loaf")
    .map((record) => num(record["durationMs"]))
    .sort((a, b) => a - b);
  /** @param {number} fraction @returns {number} */
  const pick = (fraction) => {
    if (loafDurations.length === 0) {
      return 0;
    }
    const value =
      loafDurations[
        Math.min(loafDurations.length - 1, Math.floor(loafDurations.length * fraction))
      ];
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 索引访问/可选属性在 TS 类型下可能缺值，保留 ?? 兜底
    return value ?? 0;
  };
  const loafPercentiles = loafDurations.length > 0 ? { p50: pick(0.5), p95: pick(0.95) } : null;

  const heaps = records.filter((record) => record["kind"] === "heap");
  const firstHeap = heaps.at(0);
  const lastHeap = heaps.at(-1);
  const heap =
    firstHeap !== undefined && lastHeap !== undefined
      ? {
          firstUsedMb: num(firstHeap["usedMb"]),
          lastUsedMb: num(lastHeap["usedMb"]),
        }
      : null;

  return {
    total: records.length,
    slowQueries,
    loafTop,
    loafPercentiles,
    slowEvents,
    slowResources,
    longtasksByView,
    inp,
    heap,
  };
}

/** @param {ReturnType<typeof summarizeRecords>} summary */
function printHuman(summary) {
  /** @param {string} text */
  const line = (text) => {
    process.stdout.write(`${text}\n`);
  };
  line(`[perf:report] 采集记录 ${summary.total} 条`);
  if (summary.total === 0) {
    line("（采集器没有产出记录：应用没在采集开启的状态下用过）");
    return;
  }
  if (summary.slowQueries.length > 0) {
    line("\n── 慢查询 Top（SQLite query > 阈值）──");
    for (const item of summary.slowQueries) {
      line(`  ${String(item.durationMs).padStart(5)}ms · ${item.sql} · ${item.caller}`);
    }
  }
  if (summary.loafPercentiles !== null) {
    line(
      `\n── LoAF 分位：p50 ${summary.loafPercentiles.p50}ms · p95 ${summary.loafPercentiles.p95}ms ──`,
    );
  }
  if (summary.loafTop.length > 0) {
    line("\n── 长动画帧 Top（LoAF：duration = script + style/layout + 渲染）──");
    for (const item of summary.loafTop) {
      line(
        `  ${String(item.durationMs).padStart(5)}ms（blocking ${item.blockingMs}ms · script ${item.scriptMs}ms · style+layout ${item.styleLayoutMs}ms）· ${item.view} · ${item.sourceUrls[0] ?? "(无脚本归因)"}`,
      );
    }
  }
  if (summary.inp !== null) {
    line(
      `\n── INP（每交互取最大事件时长 → P98）：${summary.inp.valueMs}ms（${summary.inp.interactions} 次交互）──`,
    );
    for (const item of summary.inp.top) {
      line(`  ${String(item.durationMs).padStart(5)}ms · ${item.name} · ${item.view}`);
    }
  }
  if (summary.slowEvents.length > 0) {
    line("\n── 慢交互 Top（event timing > 100ms）──");
    for (const item of summary.slowEvents) {
      line(`  ${String(item.durationMs).padStart(5)}ms · ${item.name} · ${item.view}`);
    }
  }
  if (summary.slowResources.length > 0) {
    line("\n── 慢资源 Top（> 500ms）──");
    for (const item of summary.slowResources) {
      line(`  ${String(item.durationMs).padStart(5)}ms · ${item.name}`);
    }
  }
  if (summary.longtasksByView.length > 0) {
    line("\n── 长任务按视图 ──");
    for (const item of summary.longtasksByView) {
      line(`  ${item.view}: ${item.count} 条 / 合计 ${item.sumMs}ms`);
    }
  }
  if (summary.heap) {
    line(
      `\n── 堆：${summary.heap.firstUsedMb}MB → ${summary.heap.lastUsedMb}MB（首末采样，涨=可能泄漏）──`,
    );
  }
}

/** 是否作为脚本直接运行（被测试 import 时不执行 CLI —— 汇总器要能被单测喂数据）。 */
function isMainModule() {
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
  if (process.argv[1] === undefined) {
    return false;
  }
  try {
    return path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
  } catch {
    return false;
  }
}

/** CLI 入口（只在直接运行时执行）。 */
function main() {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(
      "用法：pnpm perf:report [--all] [--json] [--clear]\n" +
        "  采集数据来自 log/current/perf/runtime.jsonl（历史运行在 log/runs/*/perf/）\n",
    );
    process.exit(0);
  }
  if (args.includes("--clear")) {
    const cleared = collectFiles(false);
    for (const file of cleared) {
      fs.rmSync(file);
    }
    process.stdout.write(
      cleared.length > 0
        ? `[perf:report] 已清掉本次运行 ${cleared.length} 份采集文件\n`
        : "[perf:report] 本次运行还没有采集文件（无需清理）\n",
    );
    process.exit(0);
  }
  const files = collectFiles(args.includes("--all"));
  if (files.length === 0) {
    process.stderr.write(
      "[perf:report] 没有找到采集文件 —— 采集器没跑过，不等于「没有慢点」。\n" +
        "  先按常规用一会儿应用（dev 默认采集），再跑本命令。\n",
    );
    process.exit(3);
  }
  const records = files.flatMap((file) => readJsonl(file));
  const summary = summarizeRecords(records);
  if (args.includes("--json")) {
    process.stdout.write(
      `${JSON.stringify({ files: files.map((file) => path.relative(ROOT, file)), summary }, null, 1)}\n`,
    );
  } else {
    printHuman(summary);
  }
  process.exit(0);
}

if (isMainModule()) {
  main();
}
