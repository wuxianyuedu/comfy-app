#!/usr/bin/env node
/**
 * rust-coverage.mjs —— Rust 壳的测试覆盖率读数与棘轮（ISSUE #5482）。
 *
 * `cargo test` 证明「断言跑过了」，但不回答「哪些行被跑到」；TS 侧有
 * `vitest --coverage` + 逐域门槛，Rust 侧此前没有任何覆盖账。本工具补这一格：
 *
 *   · 执行者用 [cargo-llvm-cov](https://github.com/taiki-e/cargo-llvm-cov)
 *     （官方 llvm-cov 的 cargo 封装）：`cargo llvm-cov --all-targets --locked
 *     --json --summary-only`；需要 `llvm-tools-preview` 组件；
 *   · 基线 `scripts/gates/.rust-coverage-baseline.json` 只许升不许降（与 §18.6
 *     的覆盖率棘轮同口径）；`--update` 只把**未回退**的读数写回基线；
 *   · 慢档按需：全量 instrumentation 编译是分钟量级，不进 pre-commit；工具缺失 /
 *     解析不出时退 2（不构成结论），绝不把「没量到」冒充成「覆盖率达标」。
 *
 * 用法：
 *   node scripts/gates/rust-coverage.mjs            # 与基线比对（基线缺失退 2）
 *   node scripts/gates/rust-coverage.mjs --update   # 首次记账 / 收紧（只许升）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";

import { hasFlag, isMainModule, scriptArgs } from "../lib/cli.mjs";
import { repoRoot } from "../lib/git.mjs";
import { readJsonFile } from "../lib/json.mjs";
import { runCommand } from "../lib/proc.mjs";
import { writeStdout } from "../lib/gate.mjs";

const ROOT = repoRoot(import.meta.dirname);
const SRC_TAURI = path.join(ROOT, "src-tauri");
const BASELINE = path.join(ROOT, "scripts/gates/.rust-coverage-baseline.json");
const TAG = "[rust-coverage]";
/* stable 上分支覆盖需要 nightly（`-Zcoverage-options=branch`）；棘轮只记账两项实测值。 */
const KEYS = /** @type {const} */ (["lines", "functions"]);

/**
 * 覆盖率读数（与 cargo-llvm-cov `--summary-only` 的 totals 对应）。
 * @typedef {{ branches: number | null, functions: number | null, lines: number | null }} CoverageSummary
 */

/**
 * 注入 runner 的形状（用例据此不碰真 cargo）：与 `spawnSync` 的返回兼容。
 * @typedef {(bin: string, args: string[], options?: object) => {
 *   error?: unknown,
 *   status?: number | null,
 *   stdout?: string | Buffer | null,
 * }} Runner
 */

/** @param {string} bin @param {string[]} args @param {object} [options] */
function defaultRun(bin, args, options = {}) {
  return runCommand(bin, args, {
    echo: false,
    timeoutMs: 900_000,
    maxBuffer: 64 * 1024 * 1024,
    ...options,
  });
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
function isRecord(value) {
  return typeof value === "object" && value !== null;
}

/**
 * 从 cargo-llvm-cov 的 `--json --summary-only` 里取行 / 函数 / 分支百分比。
 * 缺 `data[0].totals.lines.percent` 视为形状不对（返回 null，不猜 0）。
 * @param {unknown} json
 * @returns {CoverageSummary | null}
 */
export function parseCoverageSummary(json) {
  if (!isRecord(json)) {
    return null;
  }
  const data = json["data"];
  if (!Array.isArray(data) || data.length === 0 || !isRecord(data[0])) {
    return null;
  }
  const totals = data[0]["totals"];
  if (!isRecord(totals)) {
    return null;
  }
  /** @param {string} key @returns {number | null} */
  const percent = (key) => {
    const entry = totals[key];
    if (!isRecord(entry)) {
      return null;
    }
    const value = entry["percent"];
    return typeof value === "number" ? Math.round(value * 100) / 100 : null;
  };
  const summary = {
    branches: percent("branches"),
    functions: percent("functions"),
    lines: percent("lines"),
  };
  return summary.lines === null ? null : summary;
}

/**
 * 与基线比：任一项低于基线（容差 0.01 个点）即回退。
 * @param {Record<string, number> | null} baseline
 * @param {CoverageSummary} current
 * @returns {string[]}
 */
export function coverageProblems(baseline, current) {
  if (baseline === null || typeof baseline !== "object") {
    return ["基线不存在（先跑 --update 记账）"];
  }
  /** @type {string[]} */
  const problems = [];
  for (const key of KEYS) {
    const base = baseline[key];
    const cur = current[key];
    if (typeof base === "number" && typeof cur === "number" && cur + 0.01 < base) {
      problems.push(`${key} 回退：${base}% → ${cur}%`);
    }
  }
  return problems;
}

/**
 * `--update` 的写回判据：允许首次记账；已有基线时只许升。
 * @param {Record<string, number> | null} baseline
 * @param {CoverageSummary} current
 */
export function updateVerdict(baseline, current) {
  if (baseline === null || typeof baseline !== "object") {
    return { ok: true, reason: "首次记账" };
  }
  const problems = coverageProblems(baseline, current);
  return problems.length === 0
    ? { ok: true, reason: "未回退" }
    : { ok: false, reason: problems.join("；") };
}

/**
 * 跑一次覆盖率。三态：ok / not-run（后者不构成结论）。
 * @param {{
 *   cargo?: string,
 *   root?: string,
 *   run?: Runner,
 * }} [input]
 * @returns {{kind: "ok", summary: CoverageSummary} | {kind: "not-run", reason: string}}
 */
export function runCoverage({ cargo = "cargo", root = SRC_TAURI, run = defaultRun } = {}) {
  const probe = run(cargo, ["llvm-cov", "--version"]);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  if (probe?.status !== 0) {
    return {
      kind: "not-run",
      reason:
        "cargo-llvm-cov 不可用（cargo llvm-cov --version 非 0）。安装：\n" +
        "  cargo install cargo-llvm-cov --locked\n" +
        "  rustup component add llvm-tools-preview",
    };
  }
  const report = path.join(os.tmpdir(), `comfyapp-rustcov-${process.pid}-${Date.now()}.json`);
  try {
    const result = run(
      cargo,
      [
        "llvm-cov",
        "--all-targets",
        "--locked",
        "--json",
        "--summary-only",
        "--output-path",
        report,
      ],
      { cwd: root },
    );
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    if (result?.status !== 0) {
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      return { kind: "not-run", reason: `cargo llvm-cov 退 ${String(result?.status)}` };
    }
    const summary = parseCoverageSummary(JSON.parse(fs.readFileSync(report, "utf8")));
    return summary === null
      ? { kind: "not-run", reason: "JSON 里没有 totals.lines.percent（形状变了）" }
      : { kind: "ok", summary };
  } catch (error) {
    return {
      kind: "not-run",
      reason: `覆盖率跑不起来：${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    fs.rmSync(report, { force: true });
  }
}

/** @param {string} file @returns {Record<string, number> | null} */
function readBaseline(file = BASELINE) {
  const parsed = readJsonFile(file, null);
  if (!parsed || typeof parsed !== "object") {
    return null;
  }
  /** @type {Record<string, number>} */
  const out = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === "number") {
      out[key] = value;
    }
  }
  return out;
}

/**
 * `--update` 拒涨时的红话（唯一出处；CLI 与用例共用，保证「出路」真的被念出来）。
 * @param {string} reason
 * @returns {string}
 */
export function updateRefusalMessage(reason) {
  return (
    `${TAG} ✗ 拒绝 --update：棘轮只许升（${reason}）。\n` +
    `  回退先修代码，再跑 --update 记账；不要用 --update 把回退写进基线。`
  );
}

/** @param {{branches?: number | null, functions?: number | null, lines?: number | null}} summary */
function formatLine(summary) {
  return KEYS.map((key) => `${key} ${summary[key] === null ? "?" : `${summary[key]}%`}`).join(
    " · ",
  );
}

function main() {
  const argv = scriptArgs();
  if (hasFlag(argv, "--help") || hasFlag(argv, "-h")) {
    writeStdout(
      "用法：node scripts/gates/rust-coverage.mjs [--update]\n" +
        "  需要 cargo-llvm-cov 与 llvm-tools-preview；基线在 scripts/gates/.rust-coverage-baseline.json\n",
    );
    return 0;
  }
  const result = runCoverage();
  if (result.kind === "not-run") {
    console.error(`${TAG} ✗ 没跑起来：${result.reason}`);
    return 2;
  }
  const summary = result.summary;
  console.log(`${TAG} 实测：${formatLine(summary)}`);
  const baseline = readBaseline();
  if (hasFlag(argv, "--update")) {
    const verdict = updateVerdict(baseline, summary);
    if (!verdict.ok) {
      console.error(updateRefusalMessage(verdict.reason));
      return 1;
    }
    fs.writeFileSync(BASELINE, `${JSON.stringify(summary, null, 2)}\n`, "utf8");
    console.log(`${TAG} ✓ 基线已更新（${verdict.reason}）：${path.relative(ROOT, BASELINE)}`);
    return 0;
  }
  if (baseline === null) {
    console.error(
      `${TAG} ✗ 基线未建立 —— 先跑 node scripts/gates/rust-coverage.mjs --update 记账。`,
    );
    return 2;
  }
  console.log(`${TAG} 基线：${formatLine(baseline)}`);
  const problems = coverageProblems(baseline, summary);
  if (problems.length > 0) {
    console.error(`${TAG} ✗ 覆盖率回退：\n  ${problems.join("\n  ")}`);
    return 1;
  }
  console.log(`${TAG} ✓ 未低于基线`);
  return 0;
}

if (isMainModule(import.meta.url)) {
  process.exit(main());
}
