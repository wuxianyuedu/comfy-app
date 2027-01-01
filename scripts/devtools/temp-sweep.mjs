#!/usr/bin/env node
/**
 * temp-sweep.mjs —— 本仓临时前缀的巡检 / 清扫入口（`pnpm temp:sweep`）。
 *
 * 为什么需要它：临时目录的清理靠「进程正常退出」的 finally / trap —— 被强杀、
 * 超时截断、或 Windows 只读 `.git` 让删除半途而废，目录就留在 `%TEMP%` 里长期吃盘
 * （实测 `comfy-ship-merge-state-*` 19 棵约 1GB，`comfy-precommit.*` 9 个、
 * `ast-gates-probe-*` 5 个）。巡检**只读**、默认只列计划；`--clean` 才真的删，
 * 删除走 `removeTreeWithRetry` 的 chmod 重试，删不动的逐条点名并退 1。
 *
 * 前缀清单（`SWEEP_PREFIXES`）是「本仓各入口在 `os.tmpdir()` 落的临时物」的登记面：
 * 目录与文件都算（`comfy-precommit.*` 是文件 / 目录混形）。新增一个落临时目录的
 * 入口时同批登记前缀。
 *
 * 用法：`pnpm temp:sweep [--clean] [--older-hours <n>] [--min-size-mb <n>] [--json]`
 * 退码：0 = 巡检完成（列表也算完成）；1 = `--clean` 里有删不动的残留；2 = 用法不成立。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { removeTreeWithRetry } from "../lib/rm-tree.mjs";

/** 本仓临时物的前缀登记面（`os.tmpdir()` 下按名字前缀命中）。 */
export const SWEEP_PREFIXES = [
  "comfy-ship-merge-state-",
  "ship-merge-tar-",
  "ship-merge-",
  "ast-gates-probe-",
  "ast-gates-scratch-",
  "comfy-precommit.",
];

/** 目录 / 文件的字节量（目录递归求和；任何一格读不到都按 0 计，不让巡检崩在坏项上）。
 *
 * @param {string} p
 * @returns {number}
 */
export function entrySizeBytes(p) {
  let stat;
  try {
    stat = fs.statSync(p);
  } catch {
    return 0;
  }
  if (!stat.isDirectory()) {
    return stat.size;
  }
  let total = 0;
  let entries;
  try {
    entries = fs.readdirSync(p, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    total += entrySizeBytes(path.join(p, entry.name));
  }
  return total;
}

/** 距最近一次改动的小时数（读不到按 0 —— 「量不出时间」不当成「很新」）。
 *
 * @param {string} p
 * @param {number} now
 * @returns {number}
 */
export function entryAgeHours(p, now = Date.now()) {
  let stat;
  try {
    stat = fs.statSync(p);
  } catch {
    return 0;
  }
  return Math.max(0, (now - stat.mtimeMs) / 3_600_000);
}

/**
 * 扫描临时目录，给出命中的候选（过龄**或**超体积即命中；已按体积降序）。
 * `sizeBytes: -1` = 过龄命中、未量体积（体积要整树递归求和，残留多时巡检
 * 自己就会把磁盘扫爆；过龄候选的体积留到渲染 / 清理时按需再看）。
 *
 * @param {{ tmpDir?: string, olderHours?: number, minSizeMb?: number, now?: number }} [options]
 * @returns {Array<{path: string, kind: "dir" | "file", sizeBytes: number, ageHours: number}>}
 */
export function scanTempSweepCandidates({
  tmpDir = os.tmpdir(),
  olderHours = 24,
  minSizeMb = 10,
  now = Date.now(),
} = {}) {
  /** @type {Array<{path: string, kind: "dir" | "file", sizeBytes: number, ageHours: number}>} */
  const out = [];
  let entries;
  try {
    entries = fs.readdirSync(tmpDir, { withFileTypes: true });
  } catch {
    return out;
  }
  const minBytes = minSizeMb * 1024 * 1024;
  for (const entry of entries) {
    if (!SWEEP_PREFIXES.some((prefix) => entry.name.startsWith(prefix))) {
      continue;
    }
    const full = path.join(tmpDir, entry.name);
    const ageHours = entryAgeHours(full, now);
    /* 先看年龄：过龄即命中，**不量体积** —— 体积要整树递归求和，残留多的时候
     * 巡检自己就会把磁盘扫爆（实测 19 棵 × 110MB）。体积阈值只对「还没过龄」的
     * 候选生效；过龄候选的体积留到渲染 / 清理时按需再看。 */
    if (ageHours >= olderHours) {
      out.push({ path: full, kind: entry.isDirectory() ? "dir" : "file", sizeBytes: -1, ageHours });
      continue;
    }
    const sizeBytes = entrySizeBytes(full);
    if (sizeBytes >= minBytes) {
      out.push({ path: full, kind: entry.isDirectory() ? "dir" : "file", sizeBytes, ageHours });
    }
  }
  return out.sort((a, b) => b.sizeBytes - a.sizeBytes);
}

/**
 * 执行删除：目录走 chmod 重试，文件直删；删不动的逐条写 stderr 并计数。
 *
 * @param {Array<{path: string, kind: "dir" | "file"}>} candidates
 * @param {{ stderr?: { write(s: string): void } }} [options]
 * @returns {{ removed: number, failed: number }}
 */
export function cleanTempSweepCandidates(candidates, { stderr = process.stderr } = {}) {
  let removed = 0;
  let failed = 0;
  for (const item of candidates) {
    if (item.kind !== "dir") {
      try {
        fs.rmSync(item.path, { force: true });
        removed += 1;
      } catch (error) {
        failed += 1;
        stderr.write(
          `[temp:sweep] ✗ 删不动 ${item.path}（${error instanceof Error ? error.message : String(error)}）\n`,
        );
      }
      continue;
    }
    const result = removeTreeWithRetry(item.path);
    if (result.ok) {
      removed += 1;
    } else {
      failed += 1;
      stderr.write(`[temp:sweep] ✗ 删不动 ${item.path}（${result.error ?? "unknown"}）\n`);
    }
  }
  return { removed, failed };
}

/**
 * @param {string[]} argv
 * @returns {{ clean: boolean, olderHours: number, minSizeMb: number, json: boolean, bad: string[] }}
 */
function parseArgs(argv) {
  /** @type {{ clean: boolean, olderHours: number, minSizeMb: number, json: boolean, bad: string[] }} */
  const parsed = { clean: false, olderHours: 24, minSizeMb: 10, json: false, bad: [] };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? "";
    if (arg === "--clean" || arg === "--json") {
      if (arg === "--clean") {
        parsed.clean = true;
      } else {
        parsed.json = true;
      }
      continue;
    }
    const isOlder = arg === "--older-hours";
    const isSize = arg === "--min-size-mb";
    if (!isOlder && !isSize) {
      parsed.bad.push(arg);
      continue;
    }
    const raw = argv[i + 1] ?? "";
    i += 1;
    const value = Number(raw);
    if (raw === "" || !Number.isFinite(value) || value <= 0) {
      parsed.bad.push(`${arg} ${raw}`.trim());
      continue;
    }
    if (isOlder) {
      parsed.olderHours = value;
    } else {
      parsed.minSizeMb = value;
    }
  }
  return parsed;
}

/**
 * @param {Array<{path: string, kind: string, sizeBytes: number, ageHours: number}>} candidates
 * @param {boolean} clean
 * @returns {string[]}
 */
function renderLines(candidates, clean) {
  return candidates.map((item) => {
    const sizeMb = item.sizeBytes < 0 ? "未量" : (item.sizeBytes / (1024 * 1024)).toFixed(1);
    const age = item.ageHours.toFixed(1);
    return (
      `[temp:sweep] ${item.kind === "dir" ? "目录" : "文件"} ${item.path}` +
      ` · ${age}h · ${sizeMb}MB${clean ? " → 删除" : " → 计划删除（--clean 执行）"}`
    );
  });
}

/** @param {string[]} argv */
function main(argv) {
  const { clean, olderHours, minSizeMb, json, bad } = parseArgs(argv);
  if (bad.length > 0) {
    process.stderr.write(
      `[temp:sweep] 用法不成立：${bad.join(" / ")}\n` +
        "用法：pnpm temp:sweep [--clean] [--older-hours <n>] [--min-size-mb <n>] [--json]\n",
    );
    return 2;
  }
  const candidates = scanTempSweepCandidates({ olderHours, minSizeMb });
  if (json) {
    writeStdout(`${JSON.stringify(candidates, null, 2)}\n`);
    return 0;
  }
  if (candidates.length === 0) {
    writeStdout(
      `[temp:sweep] 没有命中的残留（前缀 ${SWEEP_PREFIXES.join(" / ")}；阈值 ≥${String(olderHours)}h 或 ≥${String(minSizeMb)}MB）\n`,
    );
    return 0;
  }
  for (const line of renderLines(candidates, clean)) {
    writeStdout(`${line}\n`);
  }
  if (!clean) {
    writeStdout(
      `[temp:sweep] 共 ${String(candidates.length)} 项候选 —— 默认只列计划；确认后加 --clean 执行删除\n`,
    );
    return 0;
  }
  const { removed, failed } = cleanTempSweepCandidates(candidates);
  writeStdout(`[temp:sweep] 清理完成：删 ${String(removed)} · 失败 ${String(failed)}\n`);
  return failed > 0 ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(scriptArgs());
}
