/**
 * test-budget.mjs —— 测试维护预算的只读盘点（规范 §11.31）。
 *
 * 盘两件事：① 用例文件规模（目标 ≤ 300 行，>500 为改动收缩棘轮线，>900 为超大存量观察线）；
 * ② 可选的 vitest JSON 报告里单条用例的耗时（目标 < 1000ms）。
 * 规模盘点覆盖 `src/`、`tests/` 下的 vitest 用例与 `e2e/` 下的 Playwright spec（同一份全集）。
 * 本工具**只出读数、恒退 0**：测试文件不做 900 行硬闸阻断，只有 >500 行的存量文件
 * 被改动时受 `check-file-structure.cjs` 的收缩棘轮约束（不得增长）；900 行硬闸只适用于
 * `src/**` 与 `scripts/**` / `tools/**` 的非测试文件。只有参数 / 读数文件
 * 读不了时退 2（没量到不等于没有问题）。
 *
 * 用法：`pnpm test:budget [--top 20] [--slow <vitest-json|junit-xml>] [--json] [--root <dir>]`
 */
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import ts from "typescript";

import { classifyTestFile, collectTestFiles } from "./test-layers.mjs";
import { scriptArgs } from "../lib/cli.mjs";
import { writeStdout } from "../lib/gate.mjs";

export const TEST_FILE_TARGET_LINES = 300;
export const TEST_FILE_RATCHET_LINES = 500;
export const TEST_FILE_LARGE_LINES = 900;
export const TEST_CASE_TARGET_MS = 1000;

/** @typedef {"gate" | "integration" | "unit" | "e2e"} TestLayer */

/** @type {ReadonlyArray<TestLayer>} */
const LAYERS = ["gate", "integration", "unit", "e2e"];

const E2E_SPEC_RE = /\.(?:spec|test)\.tsx?$/;

/**
 * 物理行数（末尾换行不额外算一行）。
 * @param {string} text
 * @returns {number}
 */
export function countLines(text) {
  if (text.length === 0) {
    return 0;
  }
  const parts = text.split(/\r?\n/);
  return parts.at(-1) === "" ? parts.length - 1 : parts.length;
}

/**
 * 枚举 `e2e/` 下的 Playwright spec/test 文件（仓库相对 POSIX 路径，排序稳定）。
 * @param {string} root 仓库根
 * @returns {string[]}
 */
export function collectE2eSpecFiles(root) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} dir */
  const walk = (dir) => {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".")) {
        continue;
      }
      const abs = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") {
          continue;
        }
        walk(abs);
      } else if (entry.isFile() && E2E_SPEC_RE.test(entry.name)) {
        out.push(path.relative(root, abs).split(path.sep).join("/"));
      }
    }
  };
  walk(path.join(root, "e2e"));
  return out.sort((a, b) => a.localeCompare(b));
}

/**
 * 盘点仓库内全部用例文件的规模与分层（含 e2e Playwright spec）。
 * @param {string} root 仓库根
 * @returns {Array<{file: string, lines: number, bytes: number, layer: string}>}
 */
export function measureTestFiles(root) {
  /** @type {Array<{file: string, lines: number, bytes: number, layer: string}>} */
  const rows = [];
  for (const rel of collectTestFiles(root)) {
    const abs = path.join(root, rel);
    let text = "";
    let bytes = 0;
    try {
      const buffer = fs.readFileSync(abs);
      bytes = buffer.byteLength;
      text = buffer.toString("utf8");
    } catch {
      /* 读不到的文件按 0 行计，由 inventory 判据另行负责；本盘点不静默漏行。 */
    }
    const layer = classifyTestFile(rel, text) ?? "unit";
    rows.push({ file: rel, lines: countLines(text), bytes, layer });
  }
  for (const rel of collectE2eSpecFiles(root)) {
    const abs = path.join(root, rel);
    let bytes = 0;
    let text = "";
    try {
      const buffer = fs.readFileSync(abs);
      bytes = buffer.byteLength;
      text = buffer.toString("utf8");
    } catch {
      /* 读不到的文件按 0 行计，本盘点不静默漏行。 */
    }
    rows.push({ file: rel, lines: countLines(text), bytes, layer: "e2e" });
  }
  return rows.sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));
}

/**
 * 一条用例回调里是否直接出现 expect / assert 调用（含 `repoExpect` 这类包装）。
 * @param {import("typescript").Node} body
 */
function hasAssertionCall(body) {
  let found = false;
  /** @param {import("typescript").Node} node */
  const walk = (node) => {
    if (found) {
      return;
    }
    if (ts.isCallExpression(node)) {
      const callee = node.expression;
      const name = ts.isIdentifier(callee)
        ? callee.text
        : ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
          ? callee.expression.text
          : "";
      if (/(?:expect|assert)/i.test(name)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(body);
  return found;
}

/**
 * 枚举「用例体无断言」候选：只出候选、不判红（规范 §11.31）。
 * 只检查回调是函数字面量的 it/test；helper 回调与未命中的包装调用不强行归类。
 *
 * @param {string} root 仓库根
 * @returns {Array<{file: string, line: number, title: string}>}
 */
export function findAssertionlessCases(root) {
  const files = [...collectTestFiles(root), ...collectE2eSpecFiles(root)];

  /** @type {Array<{file: string, line: number, title: string}>} */
  const out = [];
  for (const rel of [...new Set(files)].sort((a, b) => a.localeCompare(b))) {
    let text;
    try {
      text = fs.readFileSync(path.join(root, rel), "utf8");
    } catch {
      continue;
    }
    const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    /** @param {import("typescript").Node} node */
    const walk = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isIdentifier(node.expression) &&
        (node.expression.text === "it" || node.expression.text === "test")
      ) {
        const callback = node.arguments.at(1);
        if (
          callback !== undefined &&
          (ts.isArrowFunction(callback) || ts.isFunctionExpression(callback)) &&
          !hasAssertionCall(callback.body)
        ) {
          const titleArg = node.arguments.at(0);
          out.push({
            file: rel,
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            title: titleArg && ts.isStringLiteralLike(titleArg) ? titleArg.text : "(未命名用例)",
          });
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(sf);
  }
  return out;
}

/**
 * 汇总规模读数，并给出按层分布与前 N 大文件。
 * @param {Array<{file: string, lines: number, bytes: number, layer: string}>} entries
 * @param {{ top?: number }} [options]
 */
export function summarizeBudget(entries, { top = 20 } = {}) {
  const sorted = [...entries].sort((a, b) => b.lines - a.lines || a.file.localeCompare(b.file));
  /** @type {Record<TestLayer, {files: number, lines: number, overTarget: number}>} */
  const byLayer = {
    gate: { files: 0, lines: 0, overTarget: 0 },
    integration: { files: 0, lines: 0, overTarget: 0 },
    unit: { files: 0, lines: 0, overTarget: 0 },
    e2e: { files: 0, lines: 0, overTarget: 0 },
  };
  let totalLines = 0;
  let overTarget = 0;
  let overRatchet = 0;
  let overLarge = 0;
  for (const row of sorted) {
    const layer =
      row.layer === "gate" || row.layer === "integration" || row.layer === "e2e"
        ? row.layer
        : "unit";
    totalLines += row.lines;
    if (row.lines > TEST_FILE_TARGET_LINES) {
      overTarget += 1;
      byLayer[layer].overTarget += 1;
    }
    if (row.lines > TEST_FILE_RATCHET_LINES) {
      overRatchet += 1;
    }
    if (row.lines > TEST_FILE_LARGE_LINES) {
      overLarge += 1;
    }
    byLayer[layer].files += 1;
    byLayer[layer].lines += row.lines;
  }
  return {
    totalFiles: sorted.length,
    totalLines,
    overTarget,
    overRatchet,
    overLarge,
    byLayer,
    top: sorted.slice(0, Math.max(0, top)),
  };
}

/**
 * 解析 vitest JSON 报告，按单条用例耗时排序。
 * @param {unknown} report
 * @returns {{ totalTests: number, slowCount: number, slowest: Array<{file: string, fullName: string, durationMs: number}> }}
 */
export function parseVitestReport(report) {
  if (
    typeof report !== "object" ||
    report === null ||
    !("testResults" in report) ||
    !Array.isArray(report.testResults)
  ) {
    throw new Error("vitest JSON 报告缺少 testResults 数组");
  }
  /** @type {Array<{file: string, fullName: string, durationMs: number}>} */
  const tests = [];
  for (const fileResult of report.testResults) {
    if (typeof fileResult !== "object" || fileResult === null) {
      continue;
    }
    const file = "name" in fileResult && typeof fileResult.name === "string" ? fileResult.name : "";
    const assertions =
      "assertionResults" in fileResult && Array.isArray(fileResult.assertionResults)
        ? fileResult.assertionResults
        : [];
    for (const assertion of assertions) {
      if (typeof assertion !== "object" || assertion === null) {
        continue;
      }
      const duration = "duration" in assertion ? Number(assertion.duration) : Number.NaN;
      if (!Number.isFinite(duration)) {
        continue;
      }
      const named =
        "fullName" in assertion && typeof assertion.fullName === "string" ? assertion.fullName : "";
      const fullName =
        named.length > 0
          ? named
          : "title" in assertion
            ? String(assertion.title ?? "(未命名用例)")
            : "(未命名用例)";
      tests.push({ file, fullName, durationMs: duration });
    }
  }
  tests.sort((a, b) => b.durationMs - a.durationMs);
  return {
    totalTests: tests.length,
    slowCount: tests.filter((item) => item.durationMs >= TEST_CASE_TARGET_MS).length,
    slowest: tests,
  };
}

/**
 * 解析 junit XML（vitest --reporter=junit），按单条用例耗时排序。
 * 作为 vitest JSON 的等价读数来源：full-suite-run 已产出 junit。
 * @param {string | null | undefined} xml
 * @returns {{ totalTests: number, slowCount: number, slowest: Array<{file: string, fullName: string, durationMs: number}> }}
 */
export function parseJunitReport(xml) {
  const text = String(xml ?? "");
  /** @type {Array<{file: string, fullName: string, durationMs: number}>} */
  const tests = [];
  for (const suite of text.matchAll(
    /<testsuite\b(?<attrs>[^>]*)>(?<body>[\s\S]*?)<\/testsuite>/g,
  )) {
    const suiteAttrs = suite.groups?.["attrs"] ?? "";
    const body = suite.groups?.["body"] ?? "";
    const suiteFile =
      /\bfile="(?<v>[^"]*)"/.exec(suiteAttrs)?.groups?.["v"] ??
      /\bname="(?<v>[^"]*)"/.exec(suiteAttrs)?.groups?.["v"] ??
      "";
    for (const testCase of body.matchAll(
      /<testcase\b(?<attrs>[^>]*?)(?:\/>|>(?<body>[\s\S]*?)<\/testcase>)/g,
    )) {
      const attrs = testCase.groups?.["attrs"] ?? "";
      const timeRaw = /\btime="(?<time>[0-9.eE+-]+)"/.exec(attrs)?.groups?.["time"];
      if (timeRaw === undefined) {
        continue;
      }
      const durationMs = Number(timeRaw) * 1000;
      if (!Number.isFinite(durationMs) || durationMs < 0) {
        continue;
      }
      const name = /\bname="(?<v>[^"]*)"/.exec(attrs)?.groups?.["v"] ?? "(未命名用例)";
      const classname = /\bclassname="(?<v>[^"]*)"/.exec(attrs)?.groups?.["v"] ?? "";
      const file = /\bfile="(?<v>[^"]*)"/.exec(attrs)?.groups?.["v"] ?? suiteFile;
      const fullName =
        classname && name && !name.startsWith(classname) ? `${classname} > ${name}` : name;
      tests.push({ file, fullName, durationMs });
    }
  }
  tests.sort((a, b) => b.durationMs - a.durationMs);
  return {
    totalTests: tests.length,
    slowCount: tests.filter((item) => item.durationMs >= TEST_CASE_TARGET_MS).length,
    slowest: tests,
  };
}

/**
 * 按报告路径/内容选择解析器（JSON 或 junit XML）。
 * @param {string} reportPath
 * @param {string} raw
 * @returns {ReturnType<typeof parseVitestReport>}
 */
export function parseSlowReport(reportPath, raw) {
  const trimmed = raw.trimStart();
  if (reportPath.toLowerCase().endsWith(".xml") || trimmed.startsWith("<")) {
    return parseJunitReport(raw);
  }
  return parseVitestReport(JSON.parse(raw));
}

/**
 * 慢用例读数（不判红）：给全量/每日档打印 Top N 与超阈值计数。
 * @param {ReturnType<typeof parseVitestReport>} slow
 * @param {{top?: number}} [opts]
 * @returns {string[]}
 */
export function formatSlowReadout(slow, opts = {}) {
  const top = Math.max(1, opts.top ?? 20);
  const lines = [
    `[test-budget] 慢用例读数：${slow.totalTests} 条用例，≥ ${TEST_CASE_TARGET_MS}ms 的 ${slow.slowCount} 条（不判红；超 1s 需在用例名/紧邻注释写明原因）。`,
  ];
  if (slow.slowest.length === 0) {
    lines.push("[test-budget]   （没有可用的单用例耗时）");
    return lines;
  }
  lines.push(`[test-budget]   最慢前 ${Math.min(top, slow.slowest.length)} 条：`);
  for (const [index, row] of slow.slowest.slice(0, top).entries()) {
    lines.push(
      `[test-budget]   ${String(index + 1).padStart(2, " ")}. ${row.durationMs.toFixed(0)}ms  ${row.file} :: ${row.fullName}`,
    );
  }
  return lines;
}

/**
 * 生成慢用例读数并归档 JSON（不判红）。
 * @param {{junitText: string, root: string, archiveRelativePath: string, top?: number}} input
 */
export function writeSlowReadoutArchive(input) {
  const slow = parseJunitReport(input.junitText);
  const relativized = { ...slow, slowest: relativizeSlowTests(slow.slowest, input.root) };
  const lines = formatSlowReadout(relativized, { top: input.top ?? 20 });
  const archivePath = path.join(input.root, input.archiveRelativePath);
  fs.mkdirSync(path.dirname(archivePath), { recursive: true });
  fs.writeFileSync(
    archivePath,
    `${JSON.stringify({ generatedAt: new Date().toISOString(), ...relativized }, null, 2)}\n`,
    "utf8",
  );
  return { lines, archivePath };
}

/**
 * 按给定仓库根裁短 vitest 报告里的绝对路径。
 * @param {Array<{file: string, fullName: string, durationMs: number}>} rows
 * @param {string} root
 */
export function relativizeSlowTests(rows, root) {
  return rows.map((row) => {
    const rel = path.relative(root, row.file);
    const file =
      rel.startsWith("..") || path.isAbsolute(rel) ? row.file : rel.split(path.sep).join("/");
    return { ...row, file };
  });
}

/**
 * 人读输出。
 * @param {ReturnType<typeof summarizeBudget>} summary
 * @param {ReturnType<typeof parseVitestReport> | null} slow
 * @param {ReturnType<typeof findAssertionlessCases> | null} assertionless
 * @returns {string}
 */
export function formatBudgetReport(summary, slow = null, assertionless = null) {
  const lines = [
    `[test-budget] ${summary.totalFiles} 份用例 / ${summary.totalLines} 行（含 e2e Playwright spec）；` +
      `超过 ${TEST_FILE_TARGET_LINES} 行建议拆分 ${summary.overTarget} 份` +
      `（>${TEST_FILE_RATCHET_LINES} 改动棘轮线 ${summary.overRatchet} 份，>${TEST_FILE_LARGE_LINES} 超大存量观察线 ${summary.overLarge} 份，仅盘点不阻断）。`,
    ...LAYERS.map((layer) => {
      const bucket = summary.byLayer[layer];
      return `  ${layer.padEnd(11)} ${String(bucket.files).padStart(4)} 份 / ${String(bucket.lines).padStart(7)} 行，超 ${TEST_FILE_TARGET_LINES} 行 ${bucket.overTarget} 份`;
    }),
    `前 ${summary.top.length} 大用例文件：`,
    ...summary.top.map(
      (row, index) =>
        `  ${String(index + 1).padStart(2)}. ${String(row.lines).padStart(5)} 行 [${row.layer}] ${row.file}`,
    ),
  ];
  if (slow) {
    lines.push(
      `耗时读数：${slow.totalTests} 条用例，≥ ${TEST_CASE_TARGET_MS}ms 的 ${slow.slowCount} 条；最慢前 ${Math.min(20, slow.slowest.length)} 条：`,
    );
    for (const [index, row] of slow.slowest.slice(0, 20).entries()) {
      lines.push(
        `  ${String(index + 1).padStart(2)}. ${row.durationMs.toFixed(0).padStart(6)}ms ${row.file} :: ${row.fullName}`,
      );
    }
  }
  if (assertionless) {
    lines.push(
      `断言读数：${assertionless.length} 条用例体未直接出现 expect/assert 候选（只出候选，不判红）：`,
    );
    for (const row of assertionless.slice(0, 20)) {
      lines.push(`  - ${row.file}:${row.line} :: ${row.title}`);
    }
    if (assertionless.length > 20) {
      lines.push(`  …其余 ${assertionless.length - 20} 条见 --json`);
    }
  }
  lines.push(
    "（只读盘点，恒退 0；测试文件不做 900 行硬闸阻断，仅对 >500 行存量文件执行改动收缩棘轮，规范 §11.31。）",
  );
  return lines.join("\n");
}

/**
 * 解析命令行参数。
 * @param {string[]} argv
 * @returns {{top: number, slow: string | null, json: boolean, root: string}}
 */
function parseArgs(argv) {
  /** @type {{top: number, slow: string | null, json: boolean, root: string}} */
  const opts = { top: 20, slow: null, json: false, root: process.cwd() };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--json") {
      opts.json = true;
    } else if (arg === "--top") {
      const raw = argv[i + 1];
      const value = Number(raw);
      if (!Number.isInteger(value) || value < 1) {
        throw new Error("--top 需要一个正整数");
      }
      opts.top = value;
      i += 1;
    } else if (arg === "--slow") {
      const raw = argv[i + 1];
      if (!raw) {
        throw new Error("--slow 需要一个 vitest JSON 报告路径");
      }
      opts.slow = raw;
      i += 1;
    } else if (arg === "--root") {
      const raw = argv[i + 1];
      if (!raw) {
        throw new Error("--root 需要一个目录");
      }
      opts.root = path.resolve(raw);
      i += 1;
    } else {
      throw new Error(`未知参数：${arg}`);
    }
  }
  return opts;
}

/**
 * @param {string[]} argv
 * @returns {number}
 */
function main(argv) {
  /** @type {{top: number, slow: string | null, json: boolean, root: string}} */
  let opts;
  try {
    opts = parseArgs(argv);
  } catch (error) {
    process.stderr.write(
      `[test-budget] ${error instanceof Error ? error.message : String(error)}\n`,
    );
    process.stderr.write(
      "用法：pnpm test:budget [--top N] [--slow <vitest-json|junit-xml>] [--json] [--root <dir>]\n",
    );
    return 2;
  }
  const entries = measureTestFiles(opts.root);
  const summary = summarizeBudget(entries, { top: opts.top });
  const assertionless = findAssertionlessCases(opts.root);
  let slow = null;
  if (opts.slow) {
    try {
      const reportPath = path.resolve(opts.slow);
      const raw = fs.readFileSync(reportPath, "utf8");
      const report = parseSlowReport(reportPath, raw);
      slow = { ...report, slowest: relativizeSlowTests(report.slowest, opts.root) };
    } catch (error) {
      process.stderr.write(
        `[test-budget] 读慢用例报告失败：${error instanceof Error ? error.message : String(error)}\n`,
      );
      return 2;
    }
  }
  if (opts.json) {
    writeStdout(
      `${JSON.stringify(
        {
          thresholds: {
            fileTargetLines: TEST_FILE_TARGET_LINES,
            fileRatchetLines: TEST_FILE_RATCHET_LINES,
            fileLargeLines: TEST_FILE_LARGE_LINES,
            testTargetMs: TEST_CASE_TARGET_MS,
          },
          ...summary,
          slow,
          assertionless,
        },
        null,
        2,
      )}\n`,
    );
  } else {
    writeStdout(`${formatBudgetReport(summary, slow, assertionless)}\n`);
  }
  return 0;
}

if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = main(scriptArgs());
}
