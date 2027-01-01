#!/usr/bin/env node
/**
 * record-commit.mjs —— `.githooks/pre-commit` 收尾那一格里把**这一次提交**记成开发过程事件。
 *
 * ## 为什么在这儿接（而不是让 AI 自己写一条）
 *
 * 提交是「可观察的开发过程」里最确定的一格：钩子本来就把总墙钟、退出码、暂存文件数和
 * 逐步耗时都算出来了（`record_timing()` 那一格）。在这一格顺手把它们记成
 * `commit` + 若干 `gate` 事件，自动采集就覆盖了门禁/测试/提交三段，不靠任何人记得写日记。
 *
 * ## 它只记账，不判任何东西
 *
 * **恒退 0**，任何失败只往 stderr 打一行 —— 与 `precommit-timing.mjs` 同口径：
 * 一条记账线路变成提交的必经之路，迟早有人为了它 `--no-verify`。
 *
 * ## 门禁档位与结果怎么来
 *
 * 逐步耗时（`<标签>=<ms>`，落在一个 `steps.ms` 文件里）里的每一步就是一条 `gate` 事件；
 * 结果不是猜的：`--exit` 非零时**最后一条**记 `red`（`set -e` 的组在失败那一步截断，
 * 而 `timed_step` 已把失败那一步也写进账），其余记 `green`。这一条口径写在这里，
 * 读的人不必去猜「为什么只有一条红」。
 *
 * 用法（钩子调，人不手敲）：
 *   node scripts/agent-runs/record-commit.mjs --total-ms 12000 --exit 0 --staged 3 --steps-file <path>
 */
import fs from "node:fs";
import process from "node:process";

import { isMainModule, scriptArgs } from "../lib/cli.mjs";
import { repoRoot } from "../lib/git.mjs";

import { finishRun, recordEvent } from "./agent-run-store.mjs";

/**
 * 从 `名称=毫秒` 的行里解析出逐步耗时（读不出的行跳过并计数）。
 *
 * @param {string} text
 * @returns {{steps: Array<{name: string, ms: number}>, dropped: number}}
 */
export function parseStepLines(text) {
  /** @type {Array<{name: string, ms: number}>} */
  const steps = [];
  let dropped = 0;
  for (const line of String(text).split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "") {
      continue;
    }
    const at = trimmed.lastIndexOf("=");
    if (at <= 0) {
      dropped += 1;
      continue;
    }
    const ms = Number(trimmed.slice(at + 1));
    if (!Number.isFinite(ms) || ms < 0) {
      dropped += 1;
      continue;
    }
    steps.push({ name: trimmed.slice(0, at), ms: Math.round(ms) });
  }
  return { steps, dropped };
}

/**
 * 把一次提交折成事件列表：一条 `commit` + 每个步骤一条 `gate`。
 *
 * @param {{totalMs: number, exitCode: number, stagedFiles: number, steps: Array<{name: string, ms: number}>, branch?: string}} input
 * @returns {Array<Record<string, unknown>>}
 */
export function commitEvents(input) {
  /** @type {Array<Record<string, unknown>>} */
  const events = [];
  const failedIndex = input.exitCode === 0 ? -1 : input.steps.length - 1;
  input.steps.forEach((step, index) => {
    const isFailed = index === failedIndex;
    events.push({
      phase: step.name.startsWith("test") ? "test" : "gate",
      name: step.name,
      result: isFailed ? "red" : "green",
      durationMs: step.ms,
      attempt: 1,
    });
  });
  events.push({
    phase: "commit",
    name: "pre-commit",
    result: input.exitCode === 0 ? "green" : "red",
    exitCode: input.exitCode,
    durationMs: input.totalMs,
    stagedFiles: input.stagedFiles,
    ...(input.branch === undefined ? {} : { branch: input.branch }),
    ...(input.steps.length === 0 ? { gateUnrun: true } : {}),
  });
  return events;
}

/**
 * @param {string[]} [argv]
 * @param {{root?: string}} [io]
 * @returns {number} 恒 0
 */
export function main(argv = scriptArgs(), io = {}) {
  const root = io.root ?? repoRoot(import.meta.dirname);
  const value = (/** @type {string} */ flag) => {
    const at = argv.indexOf(flag);
    return at === -1 ? undefined : argv[at + 1];
  };
  const totalMs = Math.round(Number(value("--total-ms")) || 0);
  const exitCode = Math.round(Number(value("--exit")) || 0);
  const stagedFiles = Math.round(Number(value("--staged")) || 0);
  const stepsFile = value("--steps-file");
  /** @type {Array<{name: string, ms: number}>} */
  let steps = [];
  if (stepsFile !== undefined) {
    try {
      steps = parseStepLines(fs.readFileSync(stepsFile, "utf8")).steps;
    } catch {
      /* 读不到逐步耗时 ⇒ 只记 commit 那条（不是错误）。 */
      steps = [];
    }
  }
  const branch = process.env["CNB_BRANCH"];
  let recorded = 0;
  for (const event of commitEvents({
    totalMs,
    exitCode,
    stagedFiles,
    steps,
    ...(branch === undefined ? {} : { branch }),
  })) {
    const res = recordEvent(root, event);
    if (res.ok) {
      recorded += 1;
    }
  }
  if (recorded > 0) {
    finishRun(root, { status: exitCode === 0 ? "success" : "failed" });
  }
  return 0;
}

if (isMainModule(import.meta.url)) {
  main();
  process.exit(0);
}
