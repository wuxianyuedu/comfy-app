#!/usr/bin/env node
/**
 * 分层覆盖率门槛同步器：从清单（`layer-inventory.mjs`）与 CI 覆盖率报告
 * （`coverage/coverage-summary.json`）计算每一层桶的候选门槛。
 *
 * 默认只读打印「实测 / 当前登记 / 候选」；带 `--write` 才把候选收紧写回
 * `thresholds-layer-*.mjs`。它只允许持平或上调，不自动下调现有登记值 ——
 * 发现实测低于登记值时只标 `below` 提醒排查，避免用一次失败报告掩盖回退。
 * 新登记桶没有历史值时，用 CI 实测值向下取整到 5 的倍数作为初始值；没有
 * 实测数据的新桶先落 0，等下一次全量报告再收紧。
 *
 * 用法：
 *   node scripts/gates/coverage/sync-thresholds.mjs --report <coverage-summary.json>
 *   node scripts/gates/coverage/sync-thresholds.mjs --report <path> --write
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { aggregateForGlob } from "../../affected-tests/coverage-readout.mjs";
import { COVERAGE_LAYER_GROUPS } from "./layer-inventory.mjs";
import { scriptArgs } from "../../lib/cli.mjs";

const COVERAGE_DIR = import.meta.dirname;
const METRICS = /** @type {const} */ (["lines", "functions", "statements", "branches"]);
const MARGIN = 3;

/**
 * @typedef {Record<string, number>} MetricMap
 * @typedef {Record<string, MetricMap>} ThresholdTable
 * @typedef {{ title: string, globs: Array<string> }} LayerGroup
 */

const LAYER_GROUPS = /** @type {Record<string, LayerGroup>} */ (COVERAGE_LAYER_GROUPS);

export const LAYER_FILES = {
  global: "thresholds-layer-global.mjs",
  server: "thresholds-layer-server.mjs",
  lib: "thresholds-layer-lib.mjs",
  keyFiles: "thresholds-layer-key-files.mjs",
};

/**
 * 从百分比计算初始/收紧门槛：留 3 个点波动余量，再向下取整到 5 的倍数。
 * @param {number} measuredPct
 * @returns {number}
 */
export function proposeThreshold(measuredPct) {
  if (!Number.isFinite(measuredPct)) {
    return 0;
  }
  const floored = Math.floor((measuredPct - MARGIN) / 5) * 5;
  return Math.max(0, Math.min(100, floored));
}

/**
 * CI 产物的路径可能是 runner 绝对路径；统一压成仓库相对的 `src/...` 键。
 * @param {Record<string, unknown> | null | undefined} summary
 * @returns {Record<string, Record<string, unknown>>}
 */
export function normalizeSummaryFiles(summary) {
  /** @type {Record<string, Record<string, unknown>>} */
  const files = {};
  for (const [rawKey, value] of Object.entries(summary ?? {})) {
    if (rawKey === "total") {
      continue;
    }
    const normalized = rawKey.replaceAll("\\", "/");
    const srcIndex = normalized.indexOf("/src/");
    const key = srcIndex === -1 ? normalized.replace(/^\.\//, "") : normalized.slice(srcIndex + 1);
    files[key] = /** @type {Record<string, unknown>} */ (value);
  }
  return files;
}

/**
 * 读当前已生成的各层门槛表；文件缺失按空表处理（首次生成）。
 * @returns {Promise<Record<string, ThresholdTable>>}
 */
export async function readCurrentLayers() {
  const loaded = await Promise.all(
    Object.entries(LAYER_FILES).map(async ([group, file]) => {
      const abs = path.join(COVERAGE_DIR, file);
      if (!fs.existsSync(abs)) {
        return /** @type {[string, ThresholdTable]} */ ([group, {}]);
      }
      const mod = await import(`${pathToFileURL(abs).href}?sync=${Date.now()}`);
      const table =
        mod.COVERAGE_THRESHOLDS && typeof mod.COVERAGE_THRESHOLDS === "object"
          ? mod.COVERAGE_THRESHOLDS
          : {};
      return /** @type {[string, ThresholdTable]} */ ([group, table]);
    }),
  );
  return Object.fromEntries(loaded);
}

/** @param {MetricMap} metrics */
function formatObject(metrics) {
  return METRICS.map((metric) => `    ${metric}: ${Number(metrics[metric] ?? 0)},`).join("\n");
}

/**
 * 生成一个纯数据分片；只含 COVERAGE_THRESHOLDS 对象字面量，供棘轮逐键解析。
 * @param {string} group
 * @param {Array<[string, MetricMap]>} entries
 * @returns {string}
 */
export function renderLayerFile(group, entries) {
  const title = /** @type {LayerGroup} */ (LAYER_GROUPS[group]).title;
  const rows = entries
    .map(([key, metrics]) => `  ${JSON.stringify(key)}: {\n${formatObject(metrics)}\n  },`)
    .join("\n");
  return [
    `/** 分层覆盖率门槛（自动生成）：${title}；清单见 layer-inventory.mjs，数值用 sync-thresholds.mjs 从 CI 报告同步。 */`,
    "export const COVERAGE_THRESHOLDS = {",
    rows,
    "};",
    "",
  ].join("\n");
}

/**
 * @param {Array<string>} argv
 * @returns {{ report: string, write: boolean }}
 */
function parseArgs(argv) {
  let report = "coverage/coverage-summary.json";
  let write = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const nextArg = argv[i + 1];
    if (arg === "--write") {
      write = true;
    } else if (arg === "--report" && nextArg) {
      report = nextArg;
      i += 1;
    } else {
      throw new Error(`未知参数：${arg}（支持 --report <json> 与 --write）`);
    }
  }
  return { report, write };
}

/**
 * @param {MetricMap | null} currentMetrics
 * @param {MetricMap | null} measuredPct
 * @returns {{ next: MetricMap, action: string }}
 */
function computeNext(currentMetrics, measuredPct) {
  if (!measuredPct) {
    return {
      next: currentMetrics ?? Object.fromEntries(METRICS.map((metric) => [metric, 0])),
      action: currentMetrics ? "keep" : "seed-zero",
    };
  }
  /** @type {MetricMap} */
  const proposed = Object.fromEntries(
    METRICS.map((metric) => [metric, proposeThreshold(measuredPct[metric] ?? 0)]),
  );
  if (!currentMetrics) {
    return { next: proposed, action: "seed" };
  }
  /** @type {MetricMap} */
  const next = Object.fromEntries(
    METRICS.map((metric) => [
      metric,
      Math.max(Number(currentMetrics[metric] ?? 0), proposed[metric] ?? 0),
    ]),
  );
  const raised = METRICS.some(
    (metric) => (next[metric] ?? 0) > Number(currentMetrics[metric] ?? 0),
  );
  const below = METRICS.some(
    (metric) => Number(currentMetrics[metric] ?? 0) > Number(measuredPct[metric] ?? 0),
  );
  if (raised) {
    return { next, action: "raise" };
  }
  return { next: currentMetrics, action: below ? "below" : "keep" };
}

/**
 * @typedef {{ group: string, key: string, matched: number, measured: MetricMap | null, current: MetricMap | null, next: MetricMap, action: string }} SyncRow
 */

/**
 * @param {{ reportPath: string, write?: boolean }} opts
 * @returns {Promise<{ files: number, rows: Array<SyncRow> }>}
 */
export async function syncLayers({ reportPath, write = false }) {
  if (!fs.existsSync(reportPath)) {
    throw new Error(
      `找不到覆盖率报告：${reportPath}。请传入 CI 全量档产出的 coverage-summary.json，` +
        "不要为同步门槛在本地强跑全量覆盖率。",
    );
  }
  const parsed = /** @type {Record<string, unknown>} */ (
    JSON.parse(fs.readFileSync(reportPath, "utf8"))
  );
  const files = normalizeSummaryFiles(parsed);
  const current = await readCurrentLayers();
  /** @type {Array<SyncRow>} */
  const rows = [];
  /** @type {Record<string, ThresholdTable>} */
  const nextByGroup = {};
  for (const [group, spec] of Object.entries(LAYER_GROUPS)) {
    nextByGroup[group] = {};
    for (const key of spec.globs) {
      const aggregate = aggregateForGlob(key, files);
      const measuredPct = aggregate.matched > 0 && aggregate.pct ? aggregate.pct : null;
      const groupTable = /** @type {ThresholdTable} */ (current[group]);
      const currentMetrics = groupTable[key] ?? null;
      const { next, action } = computeNext(currentMetrics, measuredPct);
      /** @type {MetricMap} */
      const nextMetrics = Object.fromEntries(
        METRICS.map((metric) => [metric, Number(next[metric] ?? 0)]),
      );
      nextByGroup[group][key] = nextMetrics;
      rows.push({
        group,
        key,
        matched: aggregate.matched,
        measured: measuredPct,
        current: currentMetrics,
        next: nextMetrics,
        action,
      });
    }
  }
  if (write) {
    for (const [group, file] of Object.entries(LAYER_FILES)) {
      const groupSpec = /** @type {LayerGroup} */ (LAYER_GROUPS[group]);
      const groupNext = /** @type {ThresholdTable} */ (nextByGroup[group]);
      const entries = groupSpec.globs.map(
        (key) =>
          /** @type {[string, MetricMap]} */ ([
            key,
            groupNext[key] ?? Object.fromEntries(METRICS.map((metric) => [metric, 0])),
          ]),
      );
      fs.writeFileSync(path.join(COVERAGE_DIR, file), renderLayerFile(group, entries), "utf8");
    }
  }
  return { files: Object.keys(files).length, rows };
}

/** @param {MetricMap | null | undefined} pct */
function fmtPct(pct) {
  return METRICS.map((metric) => (pct ? Number(pct[metric] ?? 0).toFixed(1) : "-")).join("/");
}

async function main() {
  const { report, write } = parseArgs(scriptArgs());
  const result = await syncLayers({ reportPath: path.resolve(report), write });
  console.log(
    `[coverage-layers] 报告 ${report}（${result.files} 个文件）；` +
      `${write ? "已写入变更" : "只读预览，加 --write 才写回"}。`,
  );
  for (const row of result.rows) {
    console.log(
      `[coverage-layers] ${row.action.padEnd(10)} ${row.key} ` +
        `(matched=${row.matched}) 实测=${fmtPct(row.measured)} 当前=${fmtPct(row.current)} 候选=${fmtPct(row.next)}`,
    );
  }
  /** @type {Record<string, number>} */
  const counts = {};
  for (const row of result.rows) {
    counts[row.action] = (counts[row.action] ?? 0) + 1;
  }
  console.log(`[coverage-layers] 汇总：${JSON.stringify(counts)}`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exitCode = await main();
}
