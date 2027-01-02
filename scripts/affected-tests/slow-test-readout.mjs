import fs from "node:fs";
import path from "node:path";

export const TEST_CASE_TARGET_MS = 1000;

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
