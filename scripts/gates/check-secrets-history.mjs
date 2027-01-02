#!/usr/bin/env node
/**
 * check-secrets-history.mjs —— Git **全历史**的凭据形状扫描（ISSUE #5481）。
 *
 * 为什么需要它：`check-tracked-secrets.cjs` 判的是**当前被跟踪的文本**与暂存面；
 * 一个真 token 提交进去、下一次提交删掉之后，所有门禁都会变绿，而它仍留在历史里
 * （镜像仓带着完整历史）。本工具把「全历史」这一格补上。
 *
 * 口径（三条）：
 *   · 执行者用官方 gitleaks（`GITLEAKS_BIN` 或 PATH 上的 `gitleaks`），配置在
 *     仓库根 `.gitleaks.toml`：默认规则 + **逐条核实过**的 false-positive 白名单
 *     （不按整笔提交豁免，只按最窄的正则 / 路径锚定；每一块都写明理由与目标）；
 *   · 输出只报「提交 · 文件:行 · 规则名」，**绝不回显命中的内容**（硬规则 17 同一条；
 *     报告本身也带 `--redact`，且只落系统临时目录、结束时删除）；
 *   · 退出码：0 干净 / 1 命中 / 2 工具缺失或跑不起来（不构成结论）。
 *
 * 为什么是**按需档**、不进 pre-commit：全历史扫描（本仓实测约 3800 笔 / 160MB /
 * 27s）与「本次提交改了什么」无关；它的执行者是整理依赖 / 安全巡检时的一次人工动作。
 *
 * 与规范 §13.5.32 的关系（那一节是裁决的唯一出处）：密钥扫描**不进 CI 常驻第二道闸**，
 * 日常判决只有一把尺 —— `check-tracked-secrets.cjs` 的三类形状表（`PREFIX_SHAPES` 一族，
 * `--staged` 挂 pre-commit D0 / `--all` 扫全仓被跟踪文本）。本脚本是**按需人工档**的
 * 第二把尺，只补它够不着的那一格：历史上提交过、后来删掉、仍留在仓里的凭据。所以两处不互抄：
 * 形状缺口改 `PREFIX_SHAPES`，白名单只改 `.gitleaks.toml`——白名单只收「逐条核实 + 最窄锚定」
 * （`^…$`）的写法，无界子串会把写着真凭据的同一行一起放走。
 *
 * 用法：
 *   node scripts/gates/check-secrets-history.mjs
 *   node scripts/gates/check-secrets-history.mjs --limit 50   # 命中最多列 N 条（默认 20）
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";
import { runCommand } from "../lib/proc.mjs";

const ROOT = path.resolve(import.meta.dirname, "../..");
const CONFIG = path.join(ROOT, ".gitleaks.toml");
const TAG = "[secrets-history]";
const DEFAULT_LIMIT = 20;

/**
 * 注入 runner 的形状（用例据此不碰真 gitleaks）：只要求 `error/status/stdout`
 * 三项 —— 与 `spawnSync` 的返回兼容（`stdout` 带 encoding 时是 string，推断面
 * 仍可能落到 Buffer）。
 * @typedef {(bin: string, args: string[], options?: object) => {
 *   error?: unknown,
 *   status?: number | null,
 *   stdout?: string | Buffer | null,
 * }} Runner
 */

/** @param {string} bin @param {string[]} args @param {{ cwd?: string }} [options] */
function defaultRun(bin, args, options = {}) {
  return runCommand(bin, args, {
    cwd: options.cwd,
    timeoutMs: 600_000,
    maxBuffer: 64 * 1024 * 1024,
    echo: false,
  });
}

/**
 * 把 gitleaks 的 JSON 折成可打印摘要（**只留位置与规则名**，不进 Secret / Match）。
 * @param {unknown} findings
 */
export function summarizeFindings(findings) {
  const rows = (Array.isArray(findings) ? findings : []).map((finding) => ({
    commit: String(finding?.Commit ?? "").slice(0, 8),
    file: String(finding?.File ?? ""),
    line: Number(finding?.StartLine ?? 0),
    rule: String(finding?.RuleID ?? ""),
  }));
  /** @type {Record<string, number>} */
  const byRule = {};
  for (const row of rows) {
    byRule[row.rule] = (byRule[row.rule] ?? 0) + 1;
  }
  return { total: rows.length, byRule, rows };
}

/** @param {unknown} error @returns {string | undefined} */
function errorCode(error) {
  if (error && typeof error === "object" && "code" in error) {
    const code = error.code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

/**
 * 跑一次全历史扫描。返回三态：clean / findings / not-run（后者不构成结论）。
 * @param {{
 *   bin: string,
 *   root?: string,
 *   config?: string,
 *   run?: Runner,
 * }} input
 */
export function runHistoryScan({ bin, root = ROOT, config = CONFIG, run = defaultRun }) {
  const report = path.join(os.tmpdir(), `comfyapp-gitleaks-${process.pid}-${Date.now()}.json`);
  try {
    const result = run(
      bin,
      [
        "git",
        "--config",
        config,
        "--no-banner",
        "--redact",
        "--log-opts=--all",
        "--report-format=json",
        "--report-path",
        report,
        ".",
      ],
      { cwd: root },
    );
    if (
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      errorCode(result?.error) === "ENOENT" ||
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      result?.status === null ||
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
      result?.status === undefined
    ) {
      return { kind: "not-run", reason: "gitleaks 起不来（ENOENT / 被信号杀掉）" };
    }
    const findings = fs.existsSync(report) ? JSON.parse(fs.readFileSync(report, "utf8")) : [];
    const summary = summarizeFindings(findings);
    if (result.status === 0 && summary.total === 0) {
      return { kind: "clean", summary };
    }
    if (result.status === 1) {
      return { kind: "findings", summary };
    }
    return { kind: "not-run", reason: `gitleaks 退 ${result.status}（不是 0/1）` };
  } catch (error) {
    return {
      kind: "not-run",
      reason: `扫描跑不起来：${error instanceof Error ? error.message : String(error)}`,
    };
  } finally {
    fs.rmSync(report, { force: true });
  }
}

/** @param {Runner} run */
function locateGitleaks(run = defaultRun) {
  const bin = process.env["GITLEAKS_BIN"] || "gitleaks";
  const result = run(bin, ["version"]);
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
  if (result?.status !== 0) {
    return { bin, ok: false };
  }
  return { bin, ok: true, version: String(result.stdout ?? "").trim() };
}

/** @param {string[]} argv */
function parseLimit(argv) {
  const at = argv.indexOf("--limit");
  if (at === -1) {
    return { limit: DEFAULT_LIMIT, error: null };
  }
  const value = Number(argv[at + 1]);
  if (!Number.isInteger(value) || value <= 0) {
    return { limit: DEFAULT_LIMIT, error: "`--limit` 需要一个正整数" };
  }
  return { limit: value, error: null };
}

function main() {
  const argv = scriptArgs();
  if (argv.includes("--help") || argv.includes("-h")) {
    writeStdout(
      "用法：node scripts/gates/check-secrets-history.mjs [--limit N]\n" +
        "  需要 gitleaks（GITLEAKS_BIN 或 PATH）；配置在 .gitleaks.toml\n",
    );
    return 0;
  }
  const { limit, error } = parseLimit(argv);
  if (error !== null) {
    console.error(`${TAG} ✗ ${error}`);
    return 2;
  }
  const located = locateGitleaks();
  if (!located.ok) {
    console.error(
      `${TAG} ✗ 没跑起来：找不到 gitleaks（PATH 或 GITLEAKS_BIN）。\n` +
        "  安装：https://github.com/gitleaks/gitleaks/releases（单二进制）\n" +
        `  这一格按「没跑起来」收（退 2）—— 不冒充「全历史干净」。`,
    );
    return 2;
  }
  console.log(
    `${TAG} gitleaks ${located.version || "(版本未打印)"} · 全历史扫描（配置 ${path.relative(ROOT, CONFIG)}）`,
  );
  const result = runHistoryScan({ bin: located.bin });
  if (result.kind === "not-run") {
    console.error(`${TAG} ✗ 没跑起来：${result.reason}`);
    return 2;
  }
  if (result.kind === "clean") {
    console.log(`${TAG} ✓ 全历史 0 命中`);
    return 0;
  }
  const summary = result.summary;
  if (summary === undefined) {
    console.error(`${TAG} ✗ 命中读数缺失（判据内部形状不对，不冒结论）`);
    return 2;
  }
  console.error(`${TAG} ✗ 命中 ${summary.total} 条（只列位置与规则名，不回显内容）：`);
  for (const row of summary.rows.slice(0, limit)) {
    console.error(`  · ${row.commit} ${row.file}:${row.line} ${row.rule}`);
  }
  if (summary.rows.length > limit) {
    console.error(`${TAG}   另有 ${summary.rows.length - limit} 条未列出（--limit N 调大）`);
  }
  console.error(
    `${TAG}   处置：真凭据先吊销，再按需决定是否重写历史；白名单只收「逐条核实为\n` +
      `${TAG}   非凭据」的形状，并在 .gitleaks.toml 里写清理由。`,
  );
  return 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  process.exit(main());
}
