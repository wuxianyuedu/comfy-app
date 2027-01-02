/**
 * 测试预算盘点工具的自测：行数口径、规模汇总、vitest 报告解析与人读输出。
 * 只测纯函数与临时目录，不启动子进程（预算工具本身要求默认套件轻量）。
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import {
  TEST_CASE_TARGET_MS,
  TEST_FILE_LARGE_LINES,
  TEST_FILE_RATCHET_LINES,
  TEST_FILE_TARGET_LINES,
  countLines,
  findAssertionlessCases,
  formatBudgetReport,
  formatSlowReadout,
  measureTestFiles,
  parseJunitReport,
  parseSlowReport,
  parseVitestReport,
  relativizeSlowTests,
  summarizeBudget,
} from "../scripts/affected-tests/test-budget.mjs";

const tempDirs: Array<string> = [];

function makeTempRoot(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "test-budget-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

describe("countLines", () => {
  it("空串为 0，末尾换行不额外计数，CRLF 同样按物理行算", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("a")).toBe(1);
    expect(countLines("a\n")).toBe(1);
    expect(countLines("a\r\nb\r\n")).toBe(2);
    expect(countLines("a\nb")).toBe(2);
  });
});

describe("summarizeBudget", () => {
  function row(file: string, lines: number, layer: string) {
    return { file, lines, bytes: lines * 10, layer };
  }

  it("按 300 / 500 及 900 观察线计数并按层汇总", () => {
    const summary = summarizeBudget(
      [
        row("tests/a.test.ts", TEST_FILE_TARGET_LINES, "gate"),
        row("tests/b.test.ts", TEST_FILE_TARGET_LINES + 1, "gate"),
        row("src/c.test.ts", TEST_FILE_RATCHET_LINES + 1, "unit"),
        row("tests/d.test.ts", TEST_FILE_LARGE_LINES + 1, "gate"),
      ],
      { top: 2 },
    );
    expect(summary.totalFiles).toBe(4);
    expect(summary.totalLines).toBe(300 + 301 + 501 + 901);
    expect(summary.overTarget).toBe(3);
    expect(summary.overRatchet).toBe(2);
    expect(summary.overLarge).toBe(1);
    expect(summary.byLayer["gate"]).toEqual({ files: 3, lines: 300 + 301 + 901, overTarget: 2 });
    expect(summary.byLayer["unit"]).toEqual({ files: 1, lines: 501, overTarget: 1 });
    expect(summary.byLayer["integration"]).toEqual({ files: 0, lines: 0, overTarget: 0 });
    expect(summary.top.map((item) => item.file)).toEqual(["tests/d.test.ts", "src/c.test.ts"]);
  });

  it("恰好压线不算超限", () => {
    const summary = summarizeBudget([row("tests/a.test.ts", 300, "gate")]);
    expect(summary.overTarget).toBe(0);
    expect(summary.overRatchet).toBe(0);
    expect(summary.overLarge).toBe(0);
  });
});

describe("parseVitestReport", () => {
  const report = {
    testResults: [
      {
        name: "/repo/tests/slow.test.ts",
        assertionResults: [
          { fullName: "slow 用例", duration: 1500 },
          { fullName: "快用例", duration: 50 },
          { title: "缺 fullName", duration: 1200 },
          { fullName: "坏读数", duration: "not-a-number" },
        ],
      },
      {
        name: "/repo/tests/fast.test.ts",
        assertionResults: [{ fullName: "恰好 1 秒", duration: TEST_CASE_TARGET_MS }],
      },
    ],
  };

  it("按耗时降序并统计达到 1 秒线的用例", () => {
    const parsed = parseVitestReport(report);
    expect(parsed.totalTests).toBe(4);
    expect(parsed.slowCount).toBe(3);
    expect(parsed.slowest.map((item) => item.durationMs)).toEqual([1500, 1200, 1000, 50]);
    expect(parsed.slowest[1]?.fullName).toBe("缺 fullName");
  });

  it("报告形状不对时抛错（不静默当作零条用例）", () => {
    expect(() => parseVitestReport({})).toThrow("testResults");
    expect(() => parseVitestReport(null)).toThrow("testResults");
  });

  it("相对路径化保留仓库内路径，仓库外路径原样返回", () => {
    const rows = relativizeSlowTests(
      [
        { file: "/repo/tests/slow.test.ts", fullName: "a", durationMs: 1500 },
        { file: "/other/x.test.ts", fullName: "b", durationMs: 1200 },
      ],
      "/repo",
    );
    expect(rows[0]?.file).toBe("tests/slow.test.ts");
    expect(rows[1]?.file).toBe("/other/x.test.ts");
  });
});

describe("parseJunitReport / parseSlowReport", () => {
  const junit = `<?xml version="1.0" encoding="UTF-8" ?>
<testsuites>
  <testsuite name="tests/slow.test.ts" file="tests/slow.test.ts" tests="3" failures="0" errors="0" time="2.8">
    <testcase classname="tests/slow.test.ts" name="slow one" time="1.5"></testcase>
    <testcase classname="tests/slow.test.ts" name="fast one" time="0.05"></testcase>
    <testcase classname="tests/slow.test.ts" name="exact one second" time="1.0"></testcase>
  </testsuite>
</testsuites>`;

  it("解析 junit 单用例耗时并统计 >= 1s", () => {
    const parsed = parseJunitReport(junit);
    expect(parsed.totalTests).toBe(3);
    expect(parsed.slowCount).toBe(2);
    expect(parsed.slowest.map((item) => item.durationMs)).toEqual([1500, 1000, 50]);
    expect(parsed.slowest[0]).toMatchObject({
      file: "tests/slow.test.ts",
      fullName: "tests/slow.test.ts > slow one",
    });
  });

  it("parseSlowReport 可识别 xml/junit 路径", () => {
    const parsed = parseSlowReport("G:/tmp/report.xml", junit);
    expect(parsed.slowCount).toBe(2);
  });

  it("formatSlowReadout 输出计数与 Top 列表（不判红）", () => {
    const lines = formatSlowReadout(parseJunitReport(junit), { top: 1 });
    expect(lines[0]).toContain("≥ 1000ms 的 2 条");
    expect(lines.join("\n")).toContain("slow one");
    expect(lines.join("\n")).not.toContain("fast one");
  });
});

describe("measureTestFiles", () => {
  it("枚举 src/tests 用例与 e2e spec，并按层分类", () => {
    const root = makeTempRoot();
    mkdirSync(path.join(root, "tests"), { recursive: true });
    mkdirSync(path.join(root, "src", "lib"), { recursive: true });
    mkdirSync(path.join(root, "e2e"), { recursive: true });
    writeFileSync(path.join(root, "tests", "check-demo.test.ts"), "line1\nline2\n");
    writeFileSync(path.join(root, "src", "lib", "demo.test.ts"), "line1\n");
    writeFileSync(path.join(root, "e2e", "demo.spec.ts"), "line1\nline2\nline3\n");
    writeFileSync(path.join(root, "tests", "helper.ts"), "not a test\n");
    const rows = measureTestFiles(root);
    expect(rows.map((item) => ({ file: item.file, lines: item.lines, layer: item.layer }))).toEqual(
      [
        { file: "e2e/demo.spec.ts", lines: 3, layer: "e2e" },
        { file: "tests/check-demo.test.ts", lines: 2, layer: "gate" },
        { file: "src/lib/demo.test.ts", lines: 1, layer: "unit" },
      ],
    );
  });
});

describe("formatBudgetReport", () => {
  it("输出汇总、分层、Top 列表与慢用例，并声明只读口径", () => {
    const summary = summarizeBudget([
      { file: "tests/a.test.ts", lines: 400, bytes: 1, layer: "gate" },
    ]);
    const slow = parseVitestReport({
      testResults: [
        {
          name: "/repo/tests/a.test.ts",
          assertionResults: [{ fullName: "慢用例", duration: 2500 }],
        },
      ],
    });
    const text = formatBudgetReport(summary, slow, [
      { file: "tests/a.test.ts", line: 12, title: "没有断言的候选" },
    ]);
    expect(text).toContain("超过 300 行建议拆分 1 份");
    expect(text).toContain("tests/a.test.ts");
    expect(text).toContain("2500ms");
    expect(text).toContain("tests/a.test.ts:12 :: 没有断言的候选");
    expect(text).toContain("仅盘点不阻断");
    expect(text).toContain("不做 900 行硬闸阻断");
    expect(text).toContain("恒退 0");
  });
});

describe("findAssertionlessCases", () => {
  it("只把没有 expect/assert 调用的 it/test 回调列为候选", () => {
    const root = makeTempRoot();
    mkdirSync(path.join(root, "tests"), { recursive: true });
    writeFileSync(
      path.join(root, "tests", "sample.test.ts"),
      [
        'it("有 expect", () => { expect(1).toBe(1); });',
        'it("走包装断言", () => { repoExpect(1).toBe(1); });',
        'it("只有 throw", () => { if (false) throw new Error("bad"); });',
      ].join("\n"),
    );
    expect(findAssertionlessCases(root)).toEqual([
      { file: "tests/sample.test.ts", line: 3, title: "只有 throw" },
    ]);
  });

  it("与规模盘点使用同一份全集（含 e2e spec）", () => {
    const root = makeTempRoot();
    mkdirSync(path.join(root, "tests"), { recursive: true });
    mkdirSync(path.join(root, "e2e"), { recursive: true });
    writeFileSync(
      path.join(root, "tests", "x.test.ts"),
      'it("ok", () => { expect(1).toBe(1); });\n',
    );
    writeFileSync(
      path.join(root, "e2e", "y.spec.ts"),
      'it("no assert", () => { console.log("x"); });\n',
    );
    expect(
      measureTestFiles(root)
        .map((item) => item.file)
        .sort(),
    ).toEqual(["e2e/y.spec.ts", "tests/x.test.ts"]);
    expect(findAssertionlessCases(root)).toEqual([
      { file: "e2e/y.spec.ts", line: 1, title: "no assert" },
    ]);
  });
});
