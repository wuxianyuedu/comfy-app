/**
 * affected-fanout.mjs —— 「受影响面扇出（fanout）」的读数、热点预算与触发账（规范 §11.31）。
 *
 * ## 它回答什么
 *
 * 「受影响用例」这一层的唯一判据是**传递反向 import 闭包 + 若干字面量命中**
 * （`affected-tests.mjs`）。对一个被广泛 import 的公共小工具来说，改一行就等价于
 * 跑半个库 —— 而「为什么这次要跑上千份」此前没有任何出口：
 *
 *   · `--attribute` 只在收尾建议里念一句，翻不到历史；
 *   · `test:budget` 盘的是用例文件规模与慢用例，**不盘文件扇出**；
 *   · 于是「改 `is-record.ts` 要跑 1072 份」这件事只存在于某次讨论里。
 *
 * 这一份把扇出变成**可读账**：① 全库热点清单（单文件单独改会拉动多少份用例）；
 * ② 本次改动的逐文件归因；③ `mode=all/wide` 的触发记录（本机账本）。
 *
 * ## 两条线，一个数
 *
 *   · **热点线** `FANOUT_HOT_RATIO = 1/3`：单文件单独改会拉动全量用例的 1/3 以上；
 *   · **近全量线** `FANOUT_NEAR_ALL_RATIO = 1/2`：拉动一半以上 —— 那一档「跑这一格」
 *     与「跑全量」的代价已经同阶，按近全量对待（本地只点名跑自己要的几份用例）。
 *
 * 阈值取 1/3 不是拍的：本机实测（全量 1984 份用例）下 ≥ 25% 有 167 个文件、≥ 30% 有 44 个、
 * ≥ 33% 只剩 13 个、≥ 50% 只有 1 个 —— 1/3 落在「治理得动的一小张名单」这一档上。
 *
 * ## 为什么先做「闭包下界预筛」
 *
 * 逐文件走完整判决链（`attributeAffected`）在 3.3k 份源码上要 20 秒量级，而这份读数
 * 要挂到 `pnpm test:affected --report`（人随手敲）与守卫用例上。反向 import 闭包
 * （`reachFrom`）在 5k 节点上 0.3 秒，且它**恒 ≤** 完整判决链的数（完整数 = 闭包 +
 * 兄弟测试 / 脚本同名 / 按路径引用 / 显式源依赖 / 快照宿主那几档）。所以：
 *
 *   · 先用闭包数按 `floor × FANOUT_PREFILTER_RATIO` 粗筛候选；
 *   · 候选再逐份走同一条判决链（`attributeAffected`）得**精确数**，判定只看精确数。
 *
 * 预筛只影响**快慢**，不影响**谁算热点**：留 10% 的余量（实测 3.3k 份里闭合差最大的一对
 * 是 +20 份），所以「闭包刚好比阈值低一点、但完整数过阈值」那类也进候选。
 */
import fs from "node:fs";
import path from "node:path";

import { gitText } from "../lib/git.mjs";
import { KNOWN_FAILED_FILES } from "../gates/quality-gate-shared.mjs";
import { graphForFace } from "./affected-graph-cache.mjs";
import { reachFrom } from "./affected-graph.mjs";
import { launcherClosureIfNeeded } from "./affected-launcher-hygiene.mjs";
import { attributeAffected, isSourcePath, resolveAffectedTests } from "./affected-tests.mjs";
import { isTestPath } from "./affected-tests-parts.mjs";
import { trackedPaths } from "./affected-tracked-paths.mjs";

/** 本模块所在目录 —— 定位仓库根（不靠 cwd）。 */
const HERE = import.meta.dirname;
const ROOT = path.resolve(HERE, "../..");

/** 热点线：单文件单独改会拉动的受影响份数占**全量用例文件数**的比例。 */
export const FANOUT_HOT_RATIO = 1 / 3;
/** 近全量线：再往上一档，「跑这一格」与「跑全量」同阶。 */
export const FANOUT_NEAR_ALL_RATIO = 1 / 2;
/** 闭包下界预筛的余量（见文件头；只影响快慢）。 */
export const FANOUT_PREFILTER_RATIO = 0.9;
/** 报告里念几个热点。 */
export const FANOUT_TOP = 10;
/** 登记表（热点 ⇄ 理由；双向对账由 `tests/affected-fanout-budget.test.ts` 判）。 */
export const FANOUT_HOTSPOT_LEDGER_REL = "scripts/affected-tests/.affected-fanout-hotspots.json";
/** 触发账（本机 `.tmp/`，不入库；记 `mode=all/wide` 那几次）。 */
export const FANOUT_MODE_LEDGER_REL = ".tmp/affected-tests/fanout-ledger.jsonl";
/** 登记理由的最短字数（同「豁免理由不少于 12 个字」那条口径）。 */
export const FANOUT_MIN_REASON_CHARS = 12;

/**
 * 热点份数阈值（随全量用例数现算，不写死会过期的绝对数）。
 * @param {number} totalTests
 * @returns {number}
 */
export function hotspotFloor(totalTests) {
  return Math.max(1, Math.ceil(totalTests * FANOUT_HOT_RATIO));
}

/**
 * 近全量份数阈值。
 * @param {number} totalTests
 * @returns {number}
 */
export function nearAllFloor(totalTests) {
  return Math.max(1, Math.ceil(totalTests * FANOUT_NEAR_ALL_RATIO));
}

/**
 * 一个文件的扇出档位。
 * @param {number} affected 单文件受影响份数（不含固定清单）
 * @param {number} totalTests 全量用例文件数
 * @returns {"near-all" | "hot" | "ok"}
 */
export function fanoutLevel(affected, totalTests) {
  if (affected >= nearAllFloor(totalTests)) {
    return "near-all";
  }
  return affected >= hotspotFloor(totalTests) ? "hot" : "ok";
}

/**
 * @param {string} level
 * @returns {string}
 */
export function fanoutLabel(level) {
  if (level === "near-all") {
    return "近全量";
  }
  return level === "hot" ? "热点" : "";
}

/** @param {number} ratio @returns {string} */
export function pctOf(ratio) {
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * 闭包下界：每份源码文件的反向 import 闭包里有几份用例（恒 ≤ 完整判决链的数）。
 * @param {string[]} sourceFiles
 * @param {{importedBy: Map<string, Set<string>>}} graph
 * @returns {Map<string, number>}
 */
export function closureTestCounts(sourceFiles, graph) {
  const counts = new Map();
  for (const file of sourceFiles) {
    let n = 0;
    for (const [hit, hop] of reachFrom([file], graph.importedBy)) {
      if (hop > 0 && isTestPath(hit)) {
        n += 1;
      }
    }
    counts.set(file, n);
  }
  return counts;
}

/**
 * 全库扇出热点：闭包下界预筛 → 逐份走同一条判决链得精确数 → 过阈值的就是热点。
 *
 * `rows` 按精确份数降序（`attributeAffected` 已排），`top` 只是前 N 条；
 * 「谁算热点」只由 `rows` 回答 —— 守卫用例读的也是它。
 *
 * @param {{testFiles: string[], sourceFiles: string[], graph: {importedBy: Map<string, Set<string>>, codeTexts: Map<string, string>, declaredBy: Map<string, Set<string>>}, tracked?: string[] | null, top?: number}} input
 * @returns {{totalTests: number, floor: number, nearAllFloor: number, prefilter: number, candidates: number, rows: Array<{file: string, affected: number, total: number, ratio: number}>, top: Array<{file: string, affected: number, total: number, ratio: number}>}}
 */
export function fanoutHotspots({
  testFiles,
  sourceFiles,
  graph,
  tracked = null,
  top = FANOUT_TOP,
}) {
  const totalTests = testFiles.length;
  const floor = hotspotFloor(totalTests);
  const prefilter = Math.ceil(floor * FANOUT_PREFILTER_RATIO);
  const closure = closureTestCounts(sourceFiles, graph);
  const candidates = sourceFiles.filter((file) => (closure.get(file) ?? 0) >= prefilter);
  const rows = attributeAffected(candidates, graph, testFiles, sourceFiles, tracked)
    .filter((row) => row.affected >= floor)
    .map((row) => ({
      ...row,
      ratio: totalTests === 0 ? 0 : row.affected / totalTests,
    }));
  return {
    totalTests,
    floor,
    nearAllFloor: nearAllFloor(totalTests),
    prefilter,
    candidates: candidates.length,
    rows,
    top: rows.slice(0, top),
  };
}

/**
 * 热点现算 ⇄ 登记表的**双向**对账（规范 §11.31）。
 *
 * 三个方向各拦一种形态，缺任一条都会让这张表变成摆设：
 *   ① 现算上了热点线却没登记 ⇒ 红灯（新增热点必须有人签字「为什么躲不开」）；
 *   ② 登记了却没在热点上 ⇒ 也红灯（表是**现在的**热点，不是历史账 —— 收窄了不摘表，
 *      下一次谁看这张表都会以为它还那么大）；
 *   ③ 理由短到说不出处置 ⇒ 红灯（同「豁免理由不少于 12 个字」那条口径）。
 *
 * @param {{rows: Array<{file: string, affected: number, ratio: number}>, ledger: {hotspots?: Array<{file?: unknown, reason?: unknown}>} | null, totalTests: number}} input
 * @returns {string[]} 问题清单；空数组 = 对得上
 */
export function fanoutProblems({ rows, ledger, totalTests }) {
  const floor = hotspotFloor(totalTests);
  const problems = [];
  /** @type {Map<string, {file?: unknown, reason?: unknown}>} */
  const registered = new Map();
  for (const entry of ledger?.hotspots ?? []) {
    const file = entry.file;
    if (typeof file === "string" && file !== "") {
      registered.set(file, entry);
    }
  }
  const live = new Set(rows.map((row) => row.file));
  for (const row of rows) {
    const entry = registered.get(row.file);
    if (!entry) {
      problems.push(
        `${row.file} 上了扇出热点线（单独改它要跑 ${row.affected} 份，占全量 ${pctOf(row.ratio)}，` +
          `阈值 ${floor}）却没登记 —— 在 ${FANOUT_HOTSPOT_LEDGER_REL} 写清「为什么躲不开 / 下一步怎么收」，` +
          "或者先把扇出收下来（规范 §11.31）",
      );
      continue;
    }
    const reason = typeof entry.reason === "string" ? entry.reason.trim() : "";
    if (reason.length < FANOUT_MIN_REASON_CHARS) {
      problems.push(
        `${row.file} 的登记理由只有 ${reason.length} 个字（要 ≥ ${FANOUT_MIN_REASON_CHARS}）—— ` +
          "登记的是「为什么躲不开 / 下一步怎么收」，不是占位符",
      );
    }
  }
  for (const file of registered.keys()) {
    if (!live.has(file)) {
      problems.push(
        `${file} 还在 ${FANOUT_HOTSPOT_LEDGER_REL} 里当热点登记，但现算已不到阈值 ${floor} 份 —— ` +
          "收窄了就把它从表里摘掉（表记的是现在的热点，不是历史）",
      );
    }
  }
  return problems;
}

/**
 * 读热点登记表；文件不在 / 读坏 ⇒ 回 null（调用方按「没有登记」判，不冒充干净）。
 * @param {string} [root]
 * @returns {{hotspots?: Array<{file?: unknown, reason?: unknown}>} | null}
 */
export function readHotspotLedger(root = ROOT) {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(root, FANOUT_HOTSPOT_LEDGER_REL), "utf8"));
    return typeof raw === "object" && raw !== null ? raw : null;
  } catch {
    // catch-ignore: 登记表还没写 / 被删 —— 失败由调用方（现算热点未登记）报出来
    return null;
  }
}

/**
 * 触发账的落点（本机 `.tmp/`，随检出清理）。
 * @param {string} root
 * @returns {string}
 */
export function modeLedgerPath(root = ROOT) {
  return path.join(root, ...FANOUT_MODE_LEDGER_REL.split("/"));
}

/**
 * 追加一条 `mode=all/wide` 触发记录。写不进去只回 false（记账不是判据）。
 * @param {string} root
 * @param {{at: string, mode: string, wide?: string | null, changed: number, affected: number, totalTests: number, biggest?: {file: string, affected: number} | null}} record
 * @returns {boolean}
 */
export function appendModeRecord(root, record) {
  try {
    const file = modeLedgerPath(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(record)}\n`, "utf8");
    return true;
  } catch {
    // catch-ignore: 本机触发账写不进去（只读检出 / 磁盘满）只是没有历史，不影响本次读数
    return false;
  }
}

/**
 * 读最近的触发记录（末尾 N 条）；账本不在 ⇒ 空数组。
 * @param {string} [root]
 * @param {number} [limit]
 * @returns {Array<{at?: unknown, mode?: unknown, wide?: unknown, changed?: unknown, affected?: unknown, totalTests?: unknown, biggest?: unknown}>}
 */
export function readModeRecords(root = ROOT, limit = 5) {
  let raw;
  try {
    raw = fs.readFileSync(modeLedgerPath(root), "utf8");
  } catch {
    // catch-ignore: 从未记过触发就是没有账本，它不是错误（首次运行）
    return [];
  }
  /** @type {Array<Record<string, unknown>>} */
  const rows = [];
  for (const line of raw.split(/\r?\n/)) {
    const text = line.trim();
    if (text === "") {
      continue;
    }
    try {
      const parsed = JSON.parse(text);
      if (typeof parsed === "object" && parsed !== null) {
        rows.push(/** @type {Record<string, unknown>} */ (parsed));
      }
    } catch {
      // catch-ignore: 单行被写坏只丢这一条，其余行照常读
    }
  }
  return rows.slice(-limit);
}

/**
 * 触发账按人读顺序排成几行。
 * @param {ReturnType<typeof readModeRecords>} records
 * @returns {string[]}
 */
export function formatModeRecords(records) {
  if (records.length === 0) {
    return [
      `  （本机还没有记录 —— 每次 \`pnpm test:affected --report\` 会往 ${FANOUT_MODE_LEDGER_REL} 追加一条）`,
    ];
  }
  return records.map((row) => {
    const mode = typeof row["mode"] === "string" ? row["mode"] : "?";
    const at = typeof row["at"] === "string" ? row["at"] : "?";
    const changed = typeof row["changed"] === "number" ? row["changed"] : 0;
    const affected = typeof row["affected"] === "number" ? row["affected"] : 0;
    const total = typeof row["totalTests"] === "number" ? row["totalTests"] : 0;
    const wide =
      typeof row["wide"] === "string" && row["wide"] !== "" ? `；放弃收窄：${row["wide"]}` : "";
    return `  ${at} mode=${mode} 改动面 ${changed} 个 → 受影响 ${affected} / 全量 ${total}${wide}`;
  });
}

/**
 * 取一份仓库扇出读数：跟踪清单 → 反向 import 图 → 全库热点 + 本次归因 + 本次的解析结果。
 *
 * 图走既有磁盘缓存（`graphForFace`）—— 这里不另建第二套建图；本次的解析（mode / 清单）
 * 走**同一条判决链**（`resolveAffectedTests`），不另写一份筛法。取不到跟踪清单回 null
 * （调用方按「没结论」处理，不冒充「没有热点」）。
 *
 * @param {{root?: string, changed?: string[]}} [input]
 * @returns {{totalTests: number, hotspots: ReturnType<typeof fanoutHotspots>, attributed: Array<{file: string, affected: number, total: number}>, resolution: ReturnType<typeof resolveAffectedTests>} | null}
 */
export function collectRepoFanout({ root = ROOT, changed = [] } = {}) {
  /** @param {string[]} args @returns {string | null} */
  const git = (args) => {
    const res = gitText(args, { cwd: root });
    return res.ok ? res.out : null;
  };
  const tracked = trackedPaths(root, git);
  if (tracked === null) {
    return null;
  }
  const testFiles = tracked.filter(isTestPath);
  const sourceFiles = tracked.filter(isSourcePath);
  /** @param {string} rel @returns {string | null} */
  const readTextOf = (rel) => {
    try {
      return fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      // catch-ignore: 读不到的文件在建图那一层按「没有文本」跳过
      return null;
    }
  };
  const graph = graphForFace({ testFiles, sourceFiles }, readTextOf, root);
  const hotspots = fanoutHotspots({ testFiles, sourceFiles, graph, tracked });
  const attributed =
    changed.length > 0 ? attributeAffected(changed, graph, testFiles, sourceFiles, tracked) : [];
  const resolution = resolveAffectedTests({
    changedPaths: changed,
    testFiles,
    sourceFiles,
    readText: readTextOf,
    knownFailed: KNOWN_FAILED_FILES,
    graph,
    tracked,
    launcherClosure: launcherClosureIfNeeded(changed),
  });
  return { totalTests: testFiles.length, hotspots, attributed, resolution };
}

/**
 * 报告档的正文（人读）。
 *
 * @param {{changed: string[], resolution: {mode?: string, tests: string[], reasons?: Record<string, string | undefined>}, attributed: Array<{file: string, affected: number, total: number}>, hotspots: ReturnType<typeof fanoutHotspots>, modeRecords: ReturnType<typeof readModeRecords>}} input
 * @returns {string[]}
 */
export function formatFanoutReport({ changed, resolution, attributed, hotspots, modeRecords }) {
  const total = hotspots.totalTests;
  const affected = resolution.tests.length;
  const ratio = total === 0 ? 0 : affected / total;
  const mode = resolution.mode === "all" ? "all" : "subset";
  const wide = resolution.reasons?.["note"] ?? "";
  const lines = [
    `[fanout] 改动面 ${changed.length} 个文件 → 受影响 ${affected} 份 / 全量 ${total} 份` +
      `（${pctOf(ratio)}），mode=${mode}${wide === "" ? "" : `（放弃收窄：${wide}）`}`,
  ];
  lines.push("  按文件归因（各自**单独**改会跑多少份，不可相加）：");
  if (attributed.length === 0) {
    lines.push("    （本次改动没有落在任何用例的引用闭包里）");
  }
  for (const [index, row] of attributed.slice(0, FANOUT_TOP).entries()) {
    const rowRatio = total === 0 ? 0 : row.affected / total;
    const label = fanoutLabel(fanoutLevel(row.affected, total));
    lines.push(
      `    ${String(index + 1).padStart(2)}. ${String(row.affected).padStart(5)} 份` +
        `（${pctOf(rowRatio)}${label === "" ? "" : `，${label}`}）${row.file}`,
    );
  }
  lines.push(
    `  全库扇出 Top ${hotspots.top.length}（热点线 ≥ ${hotspots.floor} 份 = 全量的 33%，` +
      `近全量线 ≥ ${hotspots.nearAllFloor} 份 = 50%）：`,
  );
  for (const [index, row] of hotspots.top.entries()) {
    const label = fanoutLabel(fanoutLevel(row.affected, total));
    lines.push(
      `    ${String(index + 1).padStart(2)}. ${String(row.affected).padStart(5)} 份` +
        `（${pctOf(row.ratio)}${label === "" ? "" : `，${label}`}）${row.file}`,
    );
  }
  const nearAll = attributed.filter((row) => fanoutLevel(row.affected, total) === "near-all");
  if (nearAll.length > 0) {
    lines.push(
      `  ⇒ 这次改动里 ${nearAll.length} 个文件按**近全量**对待（${nearAll
        .map((row) => row.file)
        .join(" ")}）：那一档跑这一格与跑全量同阶，不是你的改动「难」，是它的扇出就这么大。`,
    );
  }
  lines.push(
    `  mode=all/wide 触发记录（本机最近 5 次；账本 ${FANOUT_MODE_LEDGER_REL}）：`,
    ...formatModeRecords(modeRecords),
    "  本地止损（规范 §11.28 / §11.31）：改这些文件时本机别跑整格 —— 只点名跑你要的那几份 " +
      "`pnpm exec vitest run --no-file-parallelism <文件…>`；受影响格由平台 PR 跑；" +
      "按名字跑全量是显式档 `pnpm test:full`（`node scripts/affected-tests/run-affected-tests.mjs --full`）。",
    `  登记表（热点 ⇄ 理由，双向对账）：${FANOUT_HOTSPOT_LEDGER_REL}`,
  );
  return lines;
}

/**
 * 默认档（真跑）前置的一行扇出摘要 —— 「默认就能看到」，不用等收尾建议。
 *
 * @param {{changed: string[], resolution: {mode?: string, tests: string[]}, attributed: Array<{file: string, affected: number}>, totalTests: number}} input
 * @returns {string}
 */
export function fanoutBriefLine({ changed, resolution, attributed, totalTests }) {
  const affected = resolution.tests.length;
  const ratio = totalTests === 0 ? 0 : affected / totalTests;
  /* 索引访问按可缺声明：`noUncheckedIndexedAccess` 下 `attributed[0]` 就是 `| undefined`，
   * 而规则那一层没建模它（同 `affected-launch-scope-advice.mjs` 那处注记的口径）。 */
  const biggest = /** @type {{file: string, affected: number} | undefined} */ (attributed[0]);
  const label = biggest === undefined ? "" : fanoutLabel(fanoutLevel(biggest.affected, totalTests));
  const head =
    `[fanout] 受影响 ${affected} / 全量 ${totalTests} 份（${pctOf(ratio)}），` +
    `mode=${resolution.mode === "all" ? "all" : "subset"}`;
  const tail =
    biggest === undefined
      ? ""
      : `；最大一刀 ${biggest.file} → ${biggest.affected} 份` +
        `（${pctOf(totalTests === 0 ? 0 : biggest.affected / totalTests)}${label === "" ? "" : `，${label}`}）`;
  return (
    `${head}${tail}；改动面 ${changed.length} 个文件。` +
    "全景（热点 Top / 触发账 / 止损出口）：`pnpm test:affected --report`"
  );
}

/**
 * 把这次解析写进 mode 触发账（`mode=all/wide` 那一类才留痕：`subset` 是常态、不记）。
 *
 * @param {string} root
 * @param {{changed: string[], resolution: {mode?: string, tests: string[], reasons?: Record<string, string | undefined>}, attributed: Array<{file: string, affected: number}>, totalTests: number}} input
 * @returns {boolean} 是否留了痕
 */
export function recordModeTrigger(root, { changed, resolution, attributed, totalTests }) {
  if (resolution.mode !== "all") {
    return false;
  }
  const biggest = /** @type {{file: string, affected: number} | undefined} */ (attributed[0]);
  return appendModeRecord(root, {
    at: new Date().toISOString(),
    mode: "all",
    wide: resolution.reasons?.["note"] ?? "",
    changed: changed.length,
    affected: resolution.tests.length,
    totalTests,
    biggest: biggest === undefined ? null : { file: biggest.file, affected: biggest.affected },
  });
}
