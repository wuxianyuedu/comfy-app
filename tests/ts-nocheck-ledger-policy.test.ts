/**
 * `@ts-nocheck` 台账策略共享件的直接正反样本：
 * 理由判定（光秃 / 过短 / 占位词 / 合格）、`@ts-nocheck` 识别、新增 / 陈旧 / src 零容忍 /
 * 台账条数相对主干只减不增（签字形态），以及 `--staged` 收窄消息面但保留全量判。
 */
import { createRequire } from "node:module";
import { join } from "node:path";
import { describe, expect, test } from "vitest";

import { isRecord } from "~/lib/is-record";

type Verdict = {
  added: Array<string>;
  growth: Array<{ path: string; why: string }>;
  reasonless: Array<{ path: string; why: string }>;
  srcHits: Array<string>;
  stale: Array<string>;
};

type LedgerEntry = {
  kind?: string;
  movedFrom?: number;
  movedIssue?: string;
  reason: string;
};

type PolicyModule = {
  judge: (input: {
    baseline?: ReadonlyMap<string, unknown> | null;
    found: Map<string, string>;
    ledger: Map<string, LedgerEntry>;
  }) => Verdict;
  narrowToStaged: (verdict: Verdict, staged: Array<string> | null) => Verdict;
  parseNocheck: (text: string) => { hit: boolean; reason: string };
  reasonDefect: (reason: string) => string | null;
};

const REASON_OK = "提交门槛脚本：无类型消费方，tsc 面在 src/**";
const SIGN = "#" + "123";

function isPolicyModule(value: unknown): value is PolicyModule {
  if (!isRecord(value)) {
    return false;
  }
  return (
    typeof value["judge"] === "function" &&
    typeof value["narrowToStaged"] === "function" &&
    typeof value["parseNocheck"] === "function" &&
    typeof value["reasonDefect"] === "function"
  );
}

const loaded: unknown = createRequire(__filename)(
  join(process.cwd(), "scripts/gates/ts-nocheck-ledger-policy.cjs"),
);
if (!isPolicyModule(loaded)) {
  throw new Error("ts-nocheck-ledger-policy.cjs 的出口面不对");
}
const policy = loaded;

describe("@ts-nocheck 台账策略", () => {
  test("parseNocheck：识别行首与块注释前缀，理由取同一行 `--` 后", () => {
    expect(policy.parseNocheck("// @ts-nocheck -- 历史原因说明")).toEqual({
      hit: true,
      reason: "历史原因说明",
    });
    expect(policy.parseNocheck("  * @ts-nocheck -- 块注释里的说明 */")).toEqual({
      hit: true,
      reason: "块注释里的说明",
    });
    expect(policy.parseNocheck("const ok = 1;")).toEqual({ hit: false, reason: "" });
  });

  test("reasonDefect：光秃 / 过短 / 占位词判不合格，合格理由放行", () => {
    expect(policy.reasonDefect("")).toContain("光秃");
    expect(policy.reasonDefect("太短")).toContain("过短");
    expect(policy.reasonDefect(`历史遗留${" ".repeat(10)}`)).toContain("占位说法");
    expect(policy.reasonDefect(`TBD${" ".repeat(10)}`)).toContain("占位说法");
    expect(policy.reasonDefect(REASON_OK)).toBeNull();
  });

  test("judge：新增、陈旧、src 命中与缺理由逐项判红", () => {
    const found = new Map<string, string>([
      ["scripts/new.cjs", REASON_OK],
      ["src/lib/bad.ts", REASON_OK],
      ["scripts/bare.mjs", ""],
    ]);
    const ledger = new Map<string, LedgerEntry>([
      ["scripts/old.cjs", { reason: REASON_OK }],
      ["scripts/bare.mjs", { reason: REASON_OK }],
    ]);
    const verdict = policy.judge({ found, ledger });
    expect(verdict.added).toEqual(["scripts/new.cjs", "src/lib/bad.ts"]);
    expect(verdict.stale).toEqual(["scripts/old.cjs"]);
    expect(verdict.srcHits).toEqual(["src/lib/bad.ts"]);
    expect(verdict.reasonless.map((item) => item.path)).toEqual(["scripts/bare.mjs"]);
  });

  test("judge：台账相对主干新增未签字判增长，签字形态放行", () => {
    const baseline = new Map<string, unknown>([["scripts/old.cjs", {}]]);
    const ledger = new Map<string, LedgerEntry>([
      ["scripts/old.cjs", { reason: REASON_OK }],
      ["scripts/new.cjs", { reason: REASON_OK }],
    ]);
    const unsigned = policy.judge({ found: new Map(), ledger, baseline });
    expect(unsigned.growth.map((item) => item.path)).toEqual(["scripts/new.cjs"]);
    const signed = new Map<string, LedgerEntry>([
      ["scripts/old.cjs", { reason: REASON_OK }],
      ["scripts/new.cjs", { reason: REASON_OK, movedFrom: baseline.size, movedIssue: SIGN }],
    ]);
    expect(policy.judge({ found: new Map(), ledger: signed, baseline }).growth).toEqual([]);
  });

  test("narrowToStaged：消息面只留暂存路径，stale / growth 仍全量判", () => {
    const verdict: Verdict = {
      added: ["scripts/a.cjs", "scripts/b.cjs"],
      growth: [{ path: "scripts/c.cjs", why: "growth" }],
      reasonless: [
        { path: "scripts/a.cjs", why: "缺理由" },
        { path: "scripts/b.cjs", why: "缺理由" },
      ],
      srcHits: ["src/a.ts", "src/b.ts"],
      stale: ["scripts/stale.cjs"],
    };
    const narrowed = policy.narrowToStaged(verdict, ["scripts/a.cjs", "src/a.ts"]);
    expect(narrowed.added).toEqual(["scripts/a.cjs"]);
    expect(narrowed.reasonless.map((item) => item.path)).toEqual(["scripts/a.cjs"]);
    expect(narrowed.srcHits).toEqual(["src/a.ts"]);
    expect(narrowed.stale).toEqual(["scripts/stale.cjs"]);
    expect(narrowed.growth).toEqual(verdict.growth);
  });
});
