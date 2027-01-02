/**
 * 函数长度棘轮共享件（function-length-ratchet.cjs）的直接正反样本：
 * 新函数超过目标值判红、存量超限函数被本次改动碰到且变长判增长、
 * 未碰到 / 未变长放行，以及 `git diff --unified=0` 新增行号的解析。
 */
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { isRecord } from "~/lib/is-record";

type FunctionInfo = {
  end: number;
  line: number;
  lines: number;
  name: string;
  named: boolean;
  start: number;
};

type Violation = {
  base: number;
  kind: "growth" | "new";
  line: number;
  name: string;
  now: number;
  rel: string;
};

type RatchetModule = {
  judgeFunctionTargets: (input: {
    addedLines: Set<number> | null;
    baseFns: Array<FunctionInfo>;
    currentFns: Array<FunctionInfo>;
    rel: string;
    targetLines: number;
  }) => Array<Violation>;
  parseAddedLines: (diffText: string) => Set<number>;
};

function isRatchetModule(value: unknown): value is RatchetModule {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["judgeFunctionTargets"] === "function" &&
    typeof value["parseAddedLines"] === "function"
  );
}

const loaded: unknown = createRequire(__filename)(
  path.join(process.cwd(), "scripts/gates/function-length-ratchet.cjs"),
);
if (!isRatchetModule(loaded)) {
  throw new Error("function-length-ratchet.cjs 的出口面不对");
}
const ratchet = loaded;

function fn(name: string, line: number, lines: number): FunctionInfo {
  return { end: line + lines, line, lines, name, named: true, start: line };
}

describe("函数长度棘轮（function-length-ratchet）", () => {
  test("新函数超过目标值判 new；不超过目标值放行", () => {
    const violations = ratchet.judgeFunctionTargets({
      addedLines: null,
      baseFns: [],
      currentFns: [fn("tooLong", 10, 21), fn("ok", 50, 20)],
      rel: "src/a.ts",
      targetLines: 20,
    });
    expect(violations).toEqual([
      { base: 0, kind: "new", line: 10, name: "tooLong", now: 21, rel: "src/a.ts" },
    ]);
  });

  test("存量超限函数被碰到且变长判 growth；未碰到或未变长放行", () => {
    const base = [fn("legacy", 10, 30), fn("untouched", 100, 40), fn("shorter", 200, 35)];
    const current = [fn("legacy", 10, 31), fn("untouched", 100, 41), fn("shorter", 200, 34)];
    const touched = ratchet.judgeFunctionTargets({
      addedLines: new Set([10, 12, 200, 210]),
      baseFns: base,
      currentFns: current,
      rel: "src/a.ts",
      targetLines: 20,
    });
    expect(touched.map((item) => item.name)).toEqual(["legacy"]);
    expect(touched[0]).toMatchObject({ kind: "growth", base: 30, now: 31 });
    const untouched = ratchet.judgeFunctionTargets({
      addedLines: new Set([999]),
      baseFns: base,
      currentFns: current,
      rel: "src/a.ts",
      targetLines: 20,
    });
    expect(untouched).toEqual([]);
  });

  test("取不到新增行号（null）时按碰到处理，不静默放行", () => {
    const violations = ratchet.judgeFunctionTargets({
      addedLines: null,
      baseFns: [fn("legacy", 10, 30)],
      currentFns: [fn("legacy", 10, 31)],
      rel: "src/a.ts",
      targetLines: 20,
    });
    expect(violations.map((item) => item.name)).toEqual(["legacy"]);
  });

  test("同名函数按声明顺序对位，不把第二个同名函数错配到第一个基线", () => {
    const base = [fn("dup", 10, 30), fn("dup", 100, 30)];
    const current = [fn("dup", 10, 30), fn("dup", 100, 31)];
    const violations = ratchet.judgeFunctionTargets({
      addedLines: null,
      baseFns: base,
      currentFns: current,
      rel: "src/a.ts",
      targetLines: 20,
    });
    expect(violations.map((item) => item.name)).toEqual(["dup"]);
    expect(violations[0]).toMatchObject({ base: 30, kind: "growth", line: 100, now: 31 });
  });

  test("parseAddedLines：解析多段 hunk 的新侧行号，省略计数按 1 行", () => {
    const diff = [
      "@@ -1,2 +3,4 @@",
      "+a",
      "@@ -10 +12 @@",
      "+b",
      "@@ -20,0 +30,2 @@",
      "+c",
      "+d",
    ].join("\n");
    expect([...ratchet.parseAddedLines(diff)].sort((a, b) => a - b)).toEqual([
      3, 4, 5, 6, 12, 30, 31,
    ]);
  });
});
