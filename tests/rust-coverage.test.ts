/**
 * Rust 覆盖率工具（ISSUE #5482）的自证：纯函数 + 注入 runner，不真跑 cargo。
 * 判的是：① 只认 `data[0].totals.lines.percent` 这一处形状；② 回退即红；
 * ③ `--update` 只许升（首次记账除外）；④ 工具缺失退「没跑起来」。
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { expectActionableRefusal } from "./helpers/ratchet-refusal";

type RunResult = {
  error?: { code?: string } | null;
  status?: number | null;
  stdout?: string | null;
};
type Runner = (bin: string, args: Array<string>, options?: object) => RunResult;
type Summary = { branches: number | null; functions: number | null; lines: number | null };
type Gate = {
  coverageProblems: (baseline: Record<string, number> | null, current: Summary) => Array<string>;
  parseCoverageSummary: (json: unknown) => Summary | null;
  runCoverage: (input: { cargo?: string; run?: Runner }) => {
    kind: "ok" | "not-run";
    reason?: string;
    summary?: Summary;
  };
  updateRefusalMessage: (reason: string) => string;
  updateVerdict: (
    baseline: Record<string, number> | null,
    current: Summary,
  ) => { ok: boolean; reason: string };
};

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/gates/rust-coverage.mjs");
const requireCjs = createRequire(import.meta.url);

function isGate(value: unknown): value is Gate {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const keys = new Set(Object.keys(value));
  return (
    [
      "coverageProblems",
      "parseCoverageSummary",
      "runCoverage",
      "updateVerdict",
      "updateRefusalMessage",
    ] as const
  ).every((key) => keys.has(key));
}

const loaded: unknown = requireCjs(SCRIPT);
if (!isGate(loaded)) {
  throw new Error("rust-coverage 的出口形状不对（缺四个纯函数入口）");
}
const gate = loaded;

const TOTALS = {
  data: [
    {
      totals: {
        lines: { count: 3886, covered: 2027, percent: 52.16160576428204 },
        functions: { count: 427, covered: 228, percent: 53.39578454332553 },
        branches: { count: 0, covered: 0, percent: 0 },
      },
    },
  ],
};

/** 假 cargo：probe 回版本，主命令把给定 totals 写到 `--output-path`。 */
function fakeRunner(totals: unknown = TOTALS): Runner {
  return (_bin, args) => {
    if (args.includes("--version")) {
      return { status: 0, stdout: "cargo-llvm-cov 0.9.2", error: null };
    }
    const at = args.indexOf("--output-path");
    const target = at === -1 ? undefined : args[at + 1];
    if (target !== undefined) {
      fs.writeFileSync(target, JSON.stringify(totals));
    }
    return { status: 0, stdout: "", error: null };
  };
}

describe("rust-coverage", () => {
  it("摘要取 lines / functions（保留两位小数），形状不对回 null", () => {
    expect(gate.parseCoverageSummary(TOTALS)).toEqual({
      lines: 52.16,
      functions: 53.4,
      branches: 0,
    });
    expect(gate.parseCoverageSummary({ data: [] })).toBeNull();
    expect(gate.parseCoverageSummary({})).toBeNull();
  });

  it("低于基线即回退；等于基线不算", () => {
    const baseline = { lines: 52.16, functions: 53.4 };
    expect(gate.coverageProblems(baseline, { lines: 52.16, functions: 53.4, branches: 0 })).toEqual(
      [],
    );
    const problems = gate.coverageProblems(baseline, {
      lines: 51.9,
      functions: 53.4,
      branches: 0,
    });
    expect(problems.some((p) => p.includes("lines 回退"))).toBe(true);
  });

  it("基线缺失时 --update 允许首次记账；回退时拒绝", () => {
    const current = { lines: 52.16, functions: 53.4, branches: 0 };
    expect(gate.updateVerdict(null, current).ok).toBe(true);
    expect(gate.updateVerdict({ lines: 52.16, functions: 53.4 }, current).ok).toBe(true);
    expect(gate.updateVerdict({ lines: 60, functions: 53.4 }, current)).toMatchObject({
      ok: false,
    });
  });

  it("工具可用时跑通并解析出摘要", () => {
    const result = gate.runCoverage({ cargo: "cargo", run: fakeRunner() });
    expect(result.kind).toBe("ok");
    expect(result.summary?.lines).toBe(52.16);
  });

  it("cargo llvm-cov 不可用 ⇒ not-run（不冒充「覆盖率达标」）", () => {
    const result = gate.runCoverage({
      cargo: "cargo",
      run: () => ({ status: 101, stdout: "", error: null }),
    });
    expect(result.kind).toBe("not-run");
    expect(result.reason).toContain("cargo-llvm-cov");
  });

  it("--update 拒涨的红话给出上涨态里可执行的下一步", () => {
    expectActionableRefusal(
      gate.updateRefusalMessage("lines 回退：60% → 52.16%"),
      "rust-coverage.mjs",
    );
  });
});
