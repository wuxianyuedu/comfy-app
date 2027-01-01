#!/usr/bin/env node
/**
 * gates-which.mjs —— 对着一批改动回答三件事：**该跑哪几条门禁、该跑哪份用例、该读哪一节规范**（ISSUE #2765）。
 *
 * 三条口径全部沿用既有执行者：门禁分堆转述钩子文本与收窄登记表；用例起
 * `affected-tests.mjs --changed-stdin --json` 判决链；规范读 `docs/doc-reading-map.mjs`。
 * 本入口只读，不跑任何门禁、不写文件。
 *
 * 用法：
 *   pnpm gates:which                      按当前分支相对基线的改动面答三问
 *   pnpm gates:which --changed <路径…>    用显式名单（改名旧侧要自己一并给出）
 *   pnpm gates:which --full-list          用例那一节铺开整份名单
 *   pnpm gates:which --json               机器可读：stdout 只输出单个 JSON 文档，失败路径也是
 *
 * 退出码：0 = 三问都有读数；2 = 没有结论（改动面为空 / 取不到基线 / 用例链读不到 / 不认识的参数）。
 */
import { spawnSync } from "node:child_process";
import path from "node:path";

import { resolveChangedFiles } from "../lib/changed-scope.mjs";
import { gateResult } from "../lib/gate.mjs";
import { matchDocReading } from "../docs/doc-reading-map.mjs";
import { FIXED_STRUCTURAL_TESTS } from "../affected-tests/fixed-structural-tests.mjs";
import { e2eSection, emptyFaceMessage, mapE2eSelection } from "./e2e-which.mjs";
import { collectGates, renderHookGateLines } from "./gates-which-classify.mjs";
import {
  TAG,
  docsSection as renderDocsSection,
  testsSection as renderTestsSection,
} from "./gates-which-render.mjs";

export { collectGates };
export { classifyHeavySteps, gatesFor, scriptOf } from "./gates-which-classify.mjs";
export { emptyFaceMessage };

const ROOT = path.resolve(import.meta.dirname, "..", "..");

/**
 * 解析参数：`--changed <路径…>`，加上三枚输出形态旗标（都不改判据）。
 *
 * @param {string[]} argv
 * @returns {{changed: string[] | null, help: boolean, unknown: string[], fullList: boolean, json: boolean}}
 */
export function parseArgs(argv) {
  /** @type {{changed: string[] | null, help: boolean, unknown: string[], fullList: boolean, json: boolean}} */
  const out = { changed: null, help: false, unknown: [], fullList: false, json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] ?? "";
    if (a === "--help" || a === "-h") {
      out.help = true;
      continue;
    }
    if (a === "--full-list") {
      out.fullList = true;
      continue;
    }
    if (a === "--json") {
      out.json = true;
      continue;
    }
    if (a === "--changed") {
      const list = [];
      while (i + 1 < argv.length && !String(argv[i + 1]).startsWith("--")) {
        list.push(String(argv[++i]));
      }
      out.changed = list;
      continue;
    }
    out.unknown.push(a);
  }
  return out;
}

/**
 * 起 `affected-tests.mjs` 那条判决链，读回它自己的 JSON。
 *
 * @param {string[]} changed
 * @param {{spawn?: typeof spawnSync}} [deps]
 * @returns {{ok: true, result: {mode: string, tests: string[], reasons: Record<string, string>}}
 *   | {ok: false, reason: string, stdout: string, stderr: string}}
 */
export function affectedTests(changed, deps = {}) {
  const spawn = deps.spawn ?? spawnSync;
  const res = spawn(
    process.execPath,
    ["scripts/affected-tests/affected-tests.mjs", "--changed-stdin", "--json"],
    {
      cwd: ROOT,
      encoding: "utf8",
      input: changed.join("\n"),
      stdio: ["pipe", "pipe", "pipe"],
    },
  );
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stdout = String(res.stdout ?? "");
  // oxlint-disable-next-line typescript/no-unnecessary-condition -- 运行期兜底保留（类型声明未覆盖未传/缺省值）
  const stderr = String(res.stderr ?? "");
  if (res.status !== 0 || stdout.trim() === "") {
    return {
      ok: false,
      reason: `affected-tests 退出码 ${res.status ?? "null"}`,
      stdout,
      stderr,
    };
  }
  try {
    return { ok: true, result: JSON.parse(stdout) };
  } catch {
    return { ok: false, reason: "affected-tests 的 stdout 不是 JSON", stdout, stderr };
  }
}

/**
 * 用例事实（结构化）：直接转述 affected-tests 的 JSON；取不到读数时保留原因与原文。
 *
 * @param {string[]} changed
 * @param {ReturnType<typeof affectedTests>} [got]
 * @returns {{ok: true, mode: string, tests: string[], reasons: Record<string, string>,
 *   fixedStructural: number, affected: number}
 *   | {ok: false, reason: string, mode: null, tests: string[], reasons: Record<string, string>,
 *   fixedStructural: number, affected: number, stdout: string, stderr: string}}
 */
export function collectTests(changed, got = affectedTests(changed)) {
  if (!got.ok) {
    return {
      ok: false,
      reason: got.reason,
      mode: null,
      tests: [],
      reasons: {},
      fixedStructural: 0,
      affected: 0,
      stdout: got.stdout,
      stderr: got.stderr,
    };
  }
  const { mode, tests, reasons } = got.result;
  const fixedStructural = tests.filter((t) => FIXED_STRUCTURAL_TESTS.includes(t)).length;
  return {
    ok: true,
    mode,
    tests,
    reasons,
    fixedStructural,
    affected: tests.length - fixedStructural,
  };
}

/**
 * 规范事实（结构化）：直接取 doc-reading-map 的匹配结果。
 *
 * @param {string[]} changed
 * @returns {{matched: ReturnType<typeof matchDocReading>["matched"], actionOnly: ReturnType<typeof matchDocReading>["actionOnly"]}}
 */
export function collectDocs(changed) {
  return matchDocReading(changed);
}

/**
 * 门禁那一节（完整版：分堆 + 一键档 + 平台 `ifModify`，前面带一行节标题）。
 *
 * @param {string[]} changed
 * @returns {{lines: string[], ok: boolean, facts: ReturnType<typeof collectGates>}}
 */
function gatesSection(changed) {
  const facts = collectGates(changed);
  const lines = [`${TAG} 门禁（全部转述既有执行者的登记；「在册」≠「已跑」）`, ...renderHookGateLines(facts)];
  lines.push(
    `  · 一键门禁档（scripts/gates/quality-gate.mjs 的 GATES，共 ${facts.qualityGate.total} 档）：` +
      `${facts.qualityGate.default.join(" / ")}（按需档：${facts.qualityGate.onDemand.join(" / ")}）`,
  );
  const willRun = facts.incremental.filter((p) => p.run).map((p) => p.name);
  const willSkip = facts.incremental.filter((p) => !p.run).map((p) => p.name);
  lines.push(
    `  · 平台 ifModify 收窄（ci-incremental-gates 的 ${facts.incremental.length} 条登记）：` +
      `会跑 ${willRun.length} 条；可跳过 ${willSkip.length} 条${
        willSkip.length > 0
          ? `\n      会跑：${willRun.join(" / ") || "无"}\n      可跳过：${willSkip.join(" / ")}`
          : ""
      }`,
  );
  return { lines, ok: facts.ok, facts };
}

/**
 * 取改动面：`--changed` 显式名单优先，缺省走 `resolveChangedFiles({ includeWorkingTree: true })`。
 *
 * @param {string[] | null} changed
 * @param {{resolveChangedFiles?: typeof resolveChangedFiles}} [deps]
 * @returns {{ok: true, files: string[], renamedFrom: string[], via: string} | {ok: false, reason: string}}
 */
export function resolveFace(changed, deps = {}) {
  const resolve = deps.resolveChangedFiles ?? resolveChangedFiles;
  if (changed !== null) {
    return {
      ok: true,
      files: changed,
      renamedFrom: [],
      via: "--changed（显式名单；改名旧侧由调用方一并给出）",
    };
  }
  return resolve({ includeWorkingTree: true });
}

/**
 * `--json` 失败路径：错误写 stderr，stdout 仍只输出单个 JSON 文档。
 *
 * @param {{json: boolean, message: string, problems: string[], details?: unknown}} input
 * @returns {2}
 */
function failWith(input) {
  process.stderr.write(`${TAG} ${input.message}\n`);
  if (input.json) {
    const gate = gateResult({ code: 2, problems: input.problems, details: input.details ?? null });
    process.stdout.write(
      `${JSON.stringify(
        {
          ...gate,
          stage: "gates:which",
          nextAction: "fix-invocation-or-baseline",
        },
        null,
        2,
      )}\n`,
    );
  }
  return 2;
}

/**
 * @param {string[]} [argv]
 * @returns {number} 退出码
 */
export function main(argv = process.argv.slice(2)) {
  const { changed, help, unknown, fullList, json } = parseArgs(argv);
  if (help) {
    process.stdout.write(
      "用法：\n" +
        "  pnpm gates:which                      按当前分支相对基线的改动面答三问\n" +
        "  pnpm gates:which --changed <路径>…    用显式名单（改名旧侧要自己一并给出）\n" +
        "  pnpm gates:which --changed <计划路径>…  干净检出 / 尚未动手时按计划面先查\n" +
        "  pnpm gates:which --full-list          用例那一节铺开整份名单（默认只给按目录聚合的摘要）\n" +
        "  pnpm gates:which --json               机器可读：整份读数打在 stdout（含完整名单），退出码同上\n" +
        "  （输出含 E2E 那节；详细命令见 pnpm e2e:which）\n" +
        "退出码：0 = 三问都有读数；2 = 没有结论（改动面为空 / 取不到基线 / 用例链读不到 / 不认识的参数）\n",
    );
    return 0;
  }
  if (unknown.length > 0) {
    return failWith({
      json,
      message:
        `不认识的参数：${unknown.join(" / ")} —— 本入口只认 --changed <路径…> / --full-list / --json；` +
        "拼错的旗标不会生效，退 2 表示这次什么都没查（不是「没有问题」）",
      problems: [`不认识的参数：${unknown.join(" / ")}`],
    });
  }

  if (changed?.length === 0) {
    return failWith({
      json,
      message: "`--changed` 后面没有路径 —— 这不是「改动面为空」，是没有给名单（退 2）",
      problems: ["--changed 没有给路径名单"],
    });
  }

  /** @type {{ok: true, files: string[], renamedFrom: string[], via: string} | {ok: false, reason: string}} */
  const face = resolveFace(changed, {});
  if (!face.ok) {
    return failWith({
      json,
      message: `没有结论：取不到改动面（${face.reason}）——「取不到」不等于「什么都不用跑」（退 2）`,
      problems: [`取不到改动面：${face.reason}`],
    });
  }
  const files = [...new Set([...face.files, ...face.renamedFrom])]
    .map((f) => String(f).replaceAll("\\", "/"))
    .filter(Boolean);
  if (files.length === 0) {
    return failWith({
      json,
      message:
        `没有结论：改动面为空（${face.via}）—— 空清单不能被读成「什么都不用跑」，` +
        "先确认基线取对了（或用 `--changed` 给显式名单）（退 2）",
      problems: [`改动面为空（${face.via}）`],
      details: { via: face.via, files: [] },
    });
  }
  /* 人读面先念一行「这份读数是按什么改动面算的」；机器面（`--json`）不许它混进 stdout。 */
  if (!json) {
    process.stdout.write(`${TAG} 改动面：${files.length} 个路径（${face.via}）\n`);
  }

  const gates = gatesSection(files);
  const got = affectedTests(files);
  const tests = renderTestsSection(got, { fullList, fixedStructural: FIXED_STRUCTURAL_TESTS });
  const testFacts = collectTests(files, got);
  const docsFacts = collectDocs(files);
  const e2eFacts = mapE2eSelection(files);
  const docsLines = renderDocsSection(docsFacts);
  const e2eLines = e2eSection(files, e2eFacts);
  const exitCode = gates.ok && tests.ok ? 0 : 2;
  const problems = [];
  if (!gates.ok) {
    problems.push("读不到 .githooks/pre-commit 的步骤行，门禁那一半没有结论");
  }
  if (!testFacts.ok) {
    problems.push(`受影响用例链没取到读数：${testFacts.reason}`);
  }

  if (json) {
    const gate = gateResult({
      code: exitCode,
      problems,
      details: {
        via: face.via,
        files,
        gates: gates.facts,
        tests: testFacts,
        docs: docsFacts,
        e2e: e2eFacts,
      },
    });
    const testsOut = {
      ...testFacts,
      mode: tests.mode,
      count: testFacts.tests.length,
      list: testFacts.tests,
      lines: tests.lines,
    };
    const gatesOut = { ...gates.facts, lines: gates.lines };
    const docsOut = { ...docsFacts, lines: docsLines };
    const e2eOut = { ...e2eFacts, lines: e2eLines };
    process.stdout.write(
      `${JSON.stringify(
        {
          ...gate,
          stage: "gates:which",
          changed: files,
          via: face.via,
          files,
          gates: gatesOut,
          tests: testsOut,
          docs: docsOut,
          e2e: e2eOut,
          exitCode,
          nextAction: exitCode === 0 ? "run-verify-changed" : "resolve-missing-context",
        },
        null,
        2,
      )}\n`,
    );
    return exitCode;
  }
  for (const line of [...gates.lines, ...tests.lines, ...docsLines, ...e2eLines]) {
    process.stdout.write(`${line}\n`);
  }
  process.stdout.write(
    `${TAG} 边界：这里给的是**建议跑**，不是「已跑」——本地默认档只有 D0，` +
      "重档与「受影响用例」的执行者在平台（§13.5.25），别把这份清单读成「全套过了」。\n" +
      `${TAG} 边界：用例那一半判的是**静态 import 图**，运行时拼出来的路径抓不到（§13.5.8）` +
      "⇒ 给的是增量面，不是全量凭证（全量 = `pnpm test` / `pnpm check:all`）。\n",
  );
  return exitCode;
}

// oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
if (process.argv[1] !== undefined && path.resolve(process.argv[1]) === import.meta.filename) {
  process.exit(main());
}
