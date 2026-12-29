/**
 * 全历史凭据扫描（ISSUE #5481）的自证：纯函数 + 注入 runner，不真跑 gitleaks。
 * 判的是四件事：① 摘要只留「位置 + 规则名」，绝不带 Secret / Match；② clean /
 * findings / not-run 三态分得开；③ 工具缺失时退「没跑起来」，不冒充「全历史干净」；
 * ④ `.gitleaks.toml` 的白名单是**最窄锚定**（无界子串、按整笔提交豁免都会把真凭据一起放走）。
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
const CONFIG = path.resolve(import.meta.dirname, "..", ".gitleaks.toml");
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

/**
 * 白名单的口径（规范 §13.5.32 的按需档）：**最窄锚定**。
 *
 * 为什么这半边必须有判据：`regexes = ["LLM_API_KEY="]` 这种无界子串，会把
 * `api_key: LLM_API_KEY=<真凭据>` 那一整行一起放走（实测：去掉整行锚定后，这一行与
 * 一条 `key: probe-2363-b-stage<随机串>` 都从 0 命中变成命中）—— 白名单的写法
 * 是「真凭据会不会被放走」的开关，不是排版偏好。
 */
describe(".gitleaks.toml 白名单形态", () => {
  const text = fs.readFileSync(CONFIG, "utf8");

  /** 取行内写着的全部正则字面量（`'''…'''` 形态）。 */
  function regexLiterals(): Array<string> {
    return [...text.matchAll(/'''(?<body>[^']*)'''/g)].map((m) => m.groups?.["body"] ?? "");
  }

  it("每条正则都整串锚定（`^…$`）—— 无界子串会把同一行的真凭据一起放走", () => {
    const literals = regexLiterals().filter((rx) => rx.trim() !== "");
    expect(literals.length).toBeGreaterThan(0);
    for (const rx of literals) {
      // `(?m)` 是整行锚定需要的多行旗标，剥掉前缀再看两端。
      const body = rx.replace(/^\(\?\w+\)/, "");
      expect(body.startsWith("^") && body.endsWith("$"), `未整串锚定：${rx}`).toBe(true);
    }
  });

  it("不按整笔提交豁免（`commits = [...]` 会放行那一笔里的所有真凭据）", () => {
    expect(text).not.toMatch(/^\s*commits\s*=/m);
  });

  it('整行锚定（`regexTarget = "line"`）的那几块写明理由', () => {
    /* 行级锚定是更强的写法（同一行里的其它内容也会过一遍正则），但读它的人得知道
     * 为什么这一块用 line 而不是 secret —— 每块 allowlist 都要有 description。 */
    const blocks = text.split("[[allowlists]]").slice(1);
    expect(blocks.length).toBeGreaterThan(0);
    for (const block of blocks) {
      expect(block).toMatch(/description\s*=\s*"[^"]+"/);
    }
  });
});
