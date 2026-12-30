#!/usr/bin/env node
/**
 * summarize-playwright-failures.mjs —— 把 Playwright JSON 结果里失败的 spec
 * 转成 GitHub Actions 的 `::error` **注解**（ISSUE #6381）。
 *
 * 为什么需要它：oneshot-e2e 失败时，GitHub 的 job conclusion 只有一句
 * 「Process completed with exit code 1」；check-run annotations 默认没有失败 spec。
 * 本地没有 GitHub token 时读不到 job 日志，于是「哪个用例红了」不可见。
 * Playwright 在 `COMFY_E2E_JSON_REPORT=1` 时写 test-results/results.json；本脚本
 * 遍历失败 spec 并输出 `::error file=…::…` —— GitHub 会把它收进 check-run
 * annotations，公开 API 无需 token 即可读。
 *
 * 读不到 / 解析失败都只打印一行并退 0：这是诊断步骤，不改变 E2E 那一步的判决。
 */
import fs from "node:fs";

/**
 * Playwright JSON reporter 的最小形状（只收本脚本用到的字段）。
 *
 * @typedef {{ status?: string, error?: { message?: string, value?: string } }} PlaywrightResult
 * @typedef {{ results?: PlaywrightResult[] }} PlaywrightTest
 * @typedef {{ file?: string, title?: string, ok?: boolean, tests?: PlaywrightTest[] }} PlaywrightSpec
 * @typedef {{ specs?: PlaywrightSpec[], suites?: PlaywrightSuite[] }} PlaywrightSuite
 * @typedef {{ suites?: PlaywrightSuite[], errors?: Array<{ message?: string }> }} PlaywrightReport
 */

const resultsPath = process.env["COMFY_E2E_RESULTS_JSON"] ?? "test-results/results.json";

/**
 * GitHub workflow command 的 message 转义。
 *
 * @param {unknown} value
 * @returns {string}
 */
function escapeAnnotation(value) {
  return String(value).replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A");
}

/**
 * 递归收集 `ok === false` 的 spec。
 *
 * @param {PlaywrightSuite} suite
 * @param {PlaywrightSpec[]} out
 * @returns {void}
 */
function collectFailures(suite, out) {
  for (const spec of suite.specs ?? []) {
    if (spec.ok === false) {
      out.push(spec);
    }
  }
  for (const child of suite.suites ?? []) {
    collectFailures(child, out);
  }
}

/**
 * 一条 spec 的失败信息：优先取最后一个非 passed 的 result。
 *
 * @param {PlaywrightSpec} spec
 * @returns {string}
 */
function failureMessage(spec) {
  const results = (spec.tests ?? []).flatMap((test) => test.results ?? []);
  const failed = [...results].reverse().find((result) => result.status !== "passed");
  const message = failed?.error?.message ?? failed?.error?.value ?? "没有错误正文";
  return String(message).split(/\r?\n/u)[0] ?? String(message);
}

function main() {
  if (!fs.existsSync(resultsPath)) {
    console.log(`[e2e-summary] 没有 ${resultsPath}（这一跑可能没到写报告的阶段）`);
    return 0;
  }
  /** @type {PlaywrightReport} */
  let data;
  try {
    data = JSON.parse(fs.readFileSync(resultsPath, "utf8"));
  } catch (error) {
    console.log(`[e2e-summary] 解析 ${resultsPath} 失败：${String(error)}`);
    return 0;
  }
  /** @type {PlaywrightSpec[]} */
  const failures = [];
  for (const suite of data.suites ?? []) {
    collectFailures(suite, failures);
  }
  for (const error of data.errors ?? []) {
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 外部数据/能力探测边界，运行期仍可能为空，保留防御性可选链
    const message = String(error?.message ?? error ?? "未知错误").split(/\r?\n/u)[0];
    console.log(`::error title=E2E 全局错误::${escapeAnnotation(message)}`);
  }
  for (const spec of failures) {
    const file = String(spec.file ?? "e2e");
    const title = String(spec.title ?? "未命名 spec");
    const message = failureMessage(spec);
    console.log(
      `::error file=${file},title=E2E 失败::${escapeAnnotation(`${title} — ${message}`)}`,
    );
    console.log(`[e2e-summary] ✗ ${file} › ${title} — ${message}`);
  }
  console.log(`[e2e-summary] 失败 spec：${failures.length} 个`);
  return 0;
}

process.exitCode = main();
