/**
 * 全历史凭据扫描（ISSUE #5481）的自证：纯函数 + 注入 runner，不真跑 gitleaks。
 * 判的是三件事：① 摘要只留「位置 + 规则名」，绝不带 Secret / Match；② clean /
 * findings / not-run 三态分得开；③ 工具缺失时退「没跑起来」，不冒充「全历史干净」。
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

type RunResult = {
  error?: { code?: string } | null;
  status?: number | null;
  stdout?: string | null;
};
type Runner = (bin: string, args: Array<string>, options?: object) => RunResult;
type Summary = {
  byRule: Record<string, number>;
  rows: Array<{ commit: string; file: string; line: number; rule: string }>;
  total: number;
};
type ScanResult = { kind: "clean" | "findings" | "not-run"; reason?: string; summary?: Summary };
type Gate = {
  runHistoryScan: (input: { bin: string; run?: Runner }) => ScanResult;
  summarizeFindings: (value: unknown) => Summary;
};

const SCRIPT = path.resolve(import.meta.dirname, "../scripts/gates/check-secrets-history.mjs");
const requireCjs = createRequire(import.meta.url);

function isGate(value: unknown): value is Gate {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const keys = new Set(Object.keys(value));
  return (["runHistoryScan", "summarizeFindings"] as const).every((key) => keys.has(key));
}

const loaded: unknown = requireCjs(SCRIPT);
if (!isGate(loaded)) {
  throw new Error("check-secrets-history 的出口形状不对（缺 runHistoryScan / summarizeFindings）");
}
const gate = loaded;

/** 假 gitleaks：把给定的 findings 写到 `--report-path`，并按 status 收场。 */
function fakeRunner(findings: Array<unknown>, status: number): Runner {
  return (_bin, args) => {
    const at = args.indexOf("--report-path");
    const target = at === -1 ? undefined : args[at + 1];
    if (target !== undefined) {
      fs.writeFileSync(target, JSON.stringify(findings));
    }
    return { status, stdout: "8.30.1", error: null };
  };
}

describe("check-secrets-history", () => {
  it("摘要只留位置与规则名（Secret / Match 不进输出）", () => {
    const summary = gate.summarizeFindings([
      {
        RuleID: "generic-api-key",
        File: "docs/x.md",
        StartLine: 7,
        Commit: "0123456789abcdef",
        Secret: "should-not-leak",
        Match: "should-not-leak",
      },
      {
        RuleID: "generic-api-key",
        File: "tests/y.test.ts",
        StartLine: 1,
        Commit: "fedcba9876543210",
      },
    ]);
    expect(summary.total).toBe(2);
    expect(summary.byRule).toEqual({ "generic-api-key": 2 });
    expect(summary.rows[0]).toEqual({
      commit: "01234567",
      file: "docs/x.md",
      line: 7,
      rule: "generic-api-key",
    });
    expect(JSON.stringify(summary)).not.toContain("should-not-leak");
  });

  it("0 命中且 gitleaks 退 0 ⇒ clean", () => {
    const result = gate.runHistoryScan({ bin: "gitleaks", run: fakeRunner([], 0) });
    expect(result.kind).toBe("clean");
  });

  it("命中一条且 gitleaks 退 1 ⇒ findings", () => {
    const result = gate.runHistoryScan({
      bin: "gitleaks",
      run: fakeRunner([{ RuleID: "jwt", File: "a.ts", StartLine: 3, Commit: "abcdef1234" }], 1),
    });
    expect(result.kind).toBe("findings");
    expect(result.summary?.total).toBe(1);
  });

  it("gitleaks 退其它码 ⇒ not-run（不构成结论）", () => {
    const result = gate.runHistoryScan({ bin: "gitleaks", run: fakeRunner([], 3) });
    expect(result.kind).toBe("not-run");
    expect(result.reason).toContain("退 3");
  });

  it("工具缺失（ENOENT）⇒ not-run，不冒充「干净」", () => {
    const result = gate.runHistoryScan({
      bin: "gitleaks",
      run: () => ({ status: null, error: { code: "ENOENT" } }),
    });
    expect(result.kind).toBe("not-run");
  });
});
