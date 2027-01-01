#!/usr/bin/env node
/**
 * dev-report.mjs —— AI 开发过程过程日志的**自动采集 + 聚合报告入口**（`pnpm dev:report`）。
 *
 * ## 它回答那一问
 *
 * 「这一周的时间花在哪、哪些门禁/命令反复失败、哪些步骤在绕路、用户介入了几次」——
 * 此前这些只能靠翻 PR 与零散日志拼。本入口把**可观察的开发过程**收成结构化事件
 * （本机 append-only JSONL）+ 一份人读摘要，再按时间范围聚合出指标与 Top 摩擦点。
 *
 * ## 它是读数，不是判据
 *
 * 只记账与报数：**不判红、不改任何门禁的判决、不写平台**。恒退 0（正常路径）；
 * 只有「参数读不出 / 窗口认不出」才退 2 —— 退 2 表示这一次什么都没读，不是「没有 run」。
 * 登记在 `scripts/gates/.gate-executor-ledger.json` 的 `notGates`，不进 pre-commit / check:all。
 *
 * ## 落点、保留与隐私边界
 *
 * 事件写 `<检出根>/.tmp/agent-runs/<日期>/<run-id>.jsonl`（`.tmp/` 已在 `.gitignore` 里
 * ⇒ 日志**不进 Git 状态**），摘要写同目录 `<run-id>.summary.md`。默认只在本机、不上传；
 * 保留期默认 30 天，`--prune` 整目录清；脱敏与大输出截断全在 `agent-run-core.mjs` 一处实现。
 *
 * ## 用法
 *
 *   pnpm dev:report                     最近 7 天的人读一屏（指标 + Top 摩擦点 + 逐 run）
 *   pnpm dev:report --last 24h          窗口：7d / 24h / 2w，或 --since yyyy-mm-dd
 *   pnpm --silent dev:report --json     机器读（stdout 只有 JSON）
 *   pnpm dev:report --run <run-id>      看某一份 run 的摘要
 *   pnpm dev:report --prune             按保留期清理（默认 30 天，--keep-days N 调）
 *   pnpm dev:report record --phase gate --name 函数长度 --result red --ms 1200
 *                                       手工补录一条事件（计划 / 等待 / 用户介入 / PR / 关联单号）
 *   pnpm dev:report record --output-file <文件>  大输出只留截断预览 + sha256 引用
 *   pnpm dev:report --help
 *
 * 退码：正常读数恒 0；未知旗标 / 用法错退 2。
 */
import fs from "node:fs";
import path from "node:path";

import { getArgValue, hasFlag, isMainModule, scriptArgs } from "../lib/cli.mjs";
import { repoRoot } from "../lib/git.mjs";

import {
  DEFAULT_KEEP_DAYS,
  PHASES,
  RESULTS,
  listRunFiles,
  pruneAgentRuns,
  readRunFile,
  runPaths,
  sanitizeEvent,
} from "./agent-run-core.mjs";
import {
  aggregateRuns,
  parseWindow,
  renderReport,
  renderRunSummary,
  summarizeRun,
} from "./agent-run-report.mjs";
import { finishRun, recordEvent, startRun } from "./agent-run-store.mjs";

const ROOT = repoRoot(import.meta.dirname);
const TAG = "[dev:report]";
const HELP = `用法：
  pnpm dev:report                    最近 7 天聚合（指标 + Top 摩擦点 + 逐 run）
  pnpm dev:report --last 24h         窗口：7d / 24h / 2w，或 --since yyyy-mm-dd
  pnpm --silent dev:report --json    机器读（stdout 只有 JSON）
  pnpm dev:report --run <run-id>     看某一份 run 的摘要
  pnpm dev:report --prune            按保留期清理（--keep-days N，默认 ${DEFAULT_KEEP_DAYS}）
  pnpm dev:report record --phase <${PHASES.join("|")}> --name <名字> [--result <${RESULTS.join("|")}>] [--ms <毫秒>]
  pnpm dev:report record --output-file <文件>   大输出只留截断预览 + sha256
  pnpm dev:report --help
退码：正常读数恒 0；未知旗标 / 用法错退 2。
`;

/** 认得的旗标（拼错一律退 2：一份会写盘的入口上，「以为在录其实没录」是最贵的那种误读）。 */
/** 默认输出口（两条：`console.log` / `console.error` 的返回是 void，不能写成箭头简写）。 */
/** @param {string} line @returns {void} */
function defaultSay(line) {
  console.log(line);
}

/** @param {string} line @returns {void} */
function defaultErr(line) {
  console.error(line);
}

const KNOWN_FLAGS = new Set([
  "--last",
  "--since",
  "--json",
  "--run",
  "--prune",
  "--keep-days",
  "--help",
  "-h",
  "--phase",
  "--name",
  "--result",
  "--ms",
  "--output-file",
  "--issue",
  "--branch",
  "--commit",
  "--pr",
  "--goal",
  "--user-intervention",
  "--attempt",
  "--start",
  "--finish",
  "--status",
]);

/**
 * 读窗口。`--last` 与 `--since` 二选一（都不给 = 7 天）。
 *
 * @param {string[]} argv
 * @param {Date} now
 * @returns {{ok: true, window: string, sinceDay: string} | {ok: false, reason: string}}
 */
export function windowOf(argv, now = new Date()) {
  const since = getArgValue(argv, "--since");
  if (since !== undefined) {
    const parsed = parseWindow(since, now);
    return parsed.ok ? { ok: true, window: `自 ${since}`, sinceDay: parsed.sinceDay } : parsed;
  }
  const last = getArgValue(argv, "--last") ?? "7d";
  const parsed = parseWindow(last, now);
  return parsed.ok ? { ok: true, window: last, sinceDay: parsed.sinceDay } : parsed;
}

/**
 * 读窗口内的全部 run 并聚合。
 *
 * @param {string} root
 * @param {{sinceDay: string}} opts
 * @returns {ReturnType<typeof aggregateRuns>}
 */
export function collectAggregate(root, opts) {
  const files = listRunFiles(root, { sinceDay: opts.sinceDay });
  const runs = files.map((file) => {
    const { events, broken } = readRunFile(file);
    const run = summarizeRun({
      runId: path.basename(file, ".jsonl"),
      file,
      events,
      broken,
    });
    return run;
  });
  return aggregateRuns(runs);
}

/**
 * 读某一 run 的摘要（落盘 summary 优先，缺了就从 JSONL 现渲染 —— 两者同一份事实）。
 *
 * @param {string} root
 * @param {string} runId
 * @returns {{ok: boolean, text: string, reason?: string}}
 */
export function readRunSummary(root, runId) {
  const { summary, jsonl } = runPaths(root, runId);
  try {
    return { ok: true, text: fs.readFileSync(summary, "utf8") };
  } catch {
    /* 没有 summary.md（run 还没收尾）就从事件现渲染，不报「读不到」。 */
  }
  if (!fs.existsSync(jsonl)) {
    return { ok: false, text: "", reason: `找不到 run ${runId}（既无 summary.md 也无 jsonl）` };
  }
  const { events, broken } = readRunFile(jsonl);
  const run = summarizeRun({ runId, file: jsonl, events, broken });
  return { ok: true, text: renderRunSummary(run) };
}

/**
 * `record` 子命令：把一条事件记进当前 run（默认当天最新的 run，没有就新建）。
 *
 * @param {string[]} argv
 * @param {string} root
 * @param {{now?: Date, out?: (line: string) => void, err?: (line: string) => void}} [io]
 * @returns {number} 退出码
 */
export function recordCommand(argv, root = ROOT, io = {}) {
  const now = io.now ?? new Date();
  const say = io.out ?? defaultSay;
  const err = io.err ?? defaultErr;
  const phase = getArgValue(argv, "--phase") ?? "understand";
  const name = getArgValue(argv, "--name") ?? "";
  const result = getArgValue(argv, "--result");
  if (result !== undefined && !RESULTS.includes(result)) {
    err(`${TAG} --result 只认 ${RESULTS.join(" / ")}，收到「${result}」`);
    return 2;
  }
  if (hasFlag(argv, "--start")) {
    const begun = startRun(root, {
      now,
      goal: getArgValue(argv, "--goal"),
      issue: getArgValue(argv, "--issue"),
      branch: getArgValue(argv, "--branch"),
    });
    if (!begun.ok) {
      err(`${TAG} 开 run 失败：${begun.reason ?? "未知原因"}`);
      return 2;
    }
    say(
      `${TAG} 已开 run ${begun.runId}（${process.env["COMFY_AGENT_RUN"] ? "环境变量已指定" : "新建"}）`,
    );
    return 0;
  }
  /** @type {Record<string, unknown>} */
  const event = { phase, name };
  if (result !== undefined) {
    event["result"] = result;
  }
  const ms = getArgValue(argv, "--ms");
  if (ms !== undefined) {
    const n = Number(ms);
    if (!Number.isFinite(n) || n < 0) {
      err(`${TAG} --ms 要一个 ≥0 的数字，收到「${ms}」`);
      return 2;
    }
    event["durationMs"] = Math.round(n);
  }
  for (const key of ["issue", "branch", "commit", "pr"]) {
    const raw = getArgValue(argv, `--${key}`);
    if (raw !== undefined) {
      event[key] = raw;
    }
  }
  const attemptRaw = getArgValue(argv, "--attempt");
  if (attemptRaw !== undefined) {
    const n = Number(attemptRaw);
    if (!Number.isInteger(n) || n < 1) {
      err(`${TAG} --attempt 要一个 ≥1 的整数，收到「${attemptRaw}」`);
      return 2;
    }
    event["attempt"] = n;
  }
  if (hasFlag(argv, "--user-intervention")) {
    event["userIntervention"] = true;
  }
  const outputFile = getArgValue(argv, "--output-file");
  let output;
  if (outputFile !== undefined) {
    try {
      output = fs.readFileSync(path.resolve(root, outputFile), "utf8");
    } catch (error) {
      err(`${TAG} --output-file 读不到：${error instanceof Error ? error.message : String(error)}`);
      return 2;
    }
  }
  const res = recordEvent(root, event, {
    now,
    ...(output === undefined ? {} : { output }),
  });
  if (!res.ok) {
    err(`${TAG} 事件没记上：${res.reason ?? "未知原因"}`);
    return 2;
  }
  const truncNote = res.truncated === true ? "（大输出已截断，只留 sha256 引用）" : "";
  const redactNote = res.redactions > 0 ? `（脱敏 ${res.redactions} 处）` : "";
  say(
    `${TAG} 已记 ${phase}${name ? ` · ${name}` : ""}${result === undefined ? "" : ` · ${result}`}` +
      `${truncNote}${redactNote} → ${res.runId}`,
  );
  return 0;
}

/**
 * 主流程（可注入 io，供用例喂形状）。
 *
 * @param {string[]} argv
 * @param {{root?: string, now?: Date, stdout?: (line: string) => void, stderr?: (line: string) => void}} [io]
 * @returns {number}
 */
export function main(argv = scriptArgs(), io = {}) {
  const root = io.root ?? ROOT;
  const now = io.now ?? new Date();
  const out = io.stdout ?? defaultSay;
  const err = io.stderr ?? defaultErr;
  const sub = argv[0] === "record" ? "record" : "report";
  const rest = sub === "record" ? argv.slice(1) : argv;
  const bad = rest.filter((a) => a.startsWith("-") && !KNOWN_FLAGS.has(a));
  if (bad.length > 0) {
    err(
      `${TAG} 不认识的参数：${bad.join(" / ")} —— 用 --help 看认哪些旗标；退 2 表示这一次什么都没读`,
    );
    return 2;
  }
  if (hasFlag(rest, "--help") || hasFlag(rest, "-h")) {
    out(HELP);
    return 0;
  }
  if (sub === "record") {
    return recordCommand(argv.slice(1), root, { now, out, err });
  }
  if (hasFlag(rest, "--prune")) {
    const raw = getArgValue(rest, "--keep-days");
    const keepDays = raw === undefined ? DEFAULT_KEEP_DAYS : Number(raw);
    if (!Number.isInteger(keepDays) || keepDays < 0) {
      err(`${TAG} --keep-days 要一个 ≥0 的整数，收到「${raw ?? ""}」`);
      return 2;
    }
    const res = pruneAgentRuns(root, { keepDays, now });
    if (res.reason !== undefined) {
      err(`${TAG} 清理时读不到日志目录：${res.reason}`);
      return 2;
    }
    out(
      `${TAG} 保留 ${keepDays} 天：删掉 ${res.removed.length} 个日期目录（${res.removed.join("、") || "无"}）· 留 ${res.kept} 个`,
    );
    return 0;
  }
  const runId = getArgValue(rest, "--run");
  if (runId !== undefined) {
    const res = readRunSummary(root, runId);
    if (!res.ok) {
      err(`${TAG} ${res.reason ?? "读不到这份 run"}`);
      return 2;
    }
    out(res.text.trimEnd());
    return 0;
  }
  const win = windowOf(rest, now);
  if (!win.ok) {
    err(`${TAG} ${win.reason}`);
    return 2;
  }
  const agg = collectAggregate(root, { sinceDay: win.sinceDay });
  if (hasFlag(rest, "--json")) {
    out(JSON.stringify({ code: 0, sinceDay: win.sinceDay, window: win.window, ...agg }, null, 2));
    return 0;
  }
  for (const line of renderReport(agg, { sinceDay: win.sinceDay, window: win.window })) {
    out(line);
  }
  return 0;
}

export { finishRun, recordEvent, sanitizeEvent, startRun };

if (isMainModule(import.meta.url)) {
  process.exit(main());
}
