/**
 * 三件：`ship-diff-facts`（豁免增量 / 规模 / 单号判定）、`buildPullBody` 的「判据与豁免读数」小节、
 * `check-exemption-growth.cjs` 的放行与拦截（净增 > 0 且无单号 ⇒ 红）。
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { judgeExemptionGrowth } from "../scripts/gates/check-exemption-growth.cjs";
import {
  diffFacts,
  exemptionDelta,
  hasIssueRef,
  scaleFacts,
} from "../scripts/ship/ship-diff-facts.mjs";
import { buildPullBody } from "../scripts/ship/ship-pull-body.mjs";

const OD = "oxlint-dis" + "able";
const TSN = "@ts-" + "nocheck";
const DIFF = [
  "diff --git a/src/a.ts b/src/a.ts",
  "--- a/src/a.ts",
  "+++ b/src/a.ts",
  "@@ -1,0 +1,3 @@",
  `+// ${OD}-next-line typescript/no-unnecessary-condition -- 一次性`,
  `+// ${OD}-next-line typescript/no-explicit-any`,
  "+const x = 1;",
  "@@ -8 +11 @@",
  `-// ${OD} typescript/no-explicit-any`,
  `+// ${TSN}`,
  "diff --git a/pnpm-lock.yaml b/pnpm-lock.yaml",
  "--- a/pnpm-lock.yaml",
  "+++ b/pnpm-lock.yaml",
  "@@ -1 +1 @@",
  "+lockfile-line",
].join("\n");

describe("ship-diff-facts：豁免增量与规模", () => {
  it("按族计 新增 / 删除 / 净增；锁文件不进规模", () => {
    const ex = exemptionDelta(DIFF);
    const byName = Object.fromEntries(ex.rows.map((r) => [r.name, r]));
    expect(byName["oxlint-disable 指令"]).toMatchObject({ plus: 2, minus: 1, net: 1 });
    expect(byName["@ts-nocheck"]).toMatchObject({ plus: 1, minus: 0, net: 1 });
    expect(ex.totalNet).toBe(2);
    expect(scaleFacts(DIFF)).toEqual({ files: 1, plus: 4, minus: 1 });
  });

  it("规模把生成物也剔掉（docs/generated）", () => {
    const text = [
      "diff --git a/docs/generated/a.md b/docs/generated/a.md",
      "+++ b/docs/generated/a.md",
      "@@ -1 +1 @@",
      "+x",
    ].join("\n");
    expect(scaleFacts(text)).toEqual({ files: 0, plus: 0, minus: 0 });
  });

  it("没有豁免标记时 totalNet = 0", () => {
    const d = diffFacts("+++ b/src/b.ts\n@@ -1 +1 @@\n+const ok = 1;\n");
    expect(d.exemption.totalNet).toBe(0);
    expect(d.exemption.rows.every((r) => r.plus === 0 && r.minus === 0)).toBe(true);
  });

  it("单号判定：只认带标记的号（日期不算）", () => {
    expect(hasIssueRef("对应单：#7132")).toBe(true); // issue-refs:allow 反例（hasIssueRef 的夹具）
    expect(hasIssueRef("ISSUE 1234")).toBe(true);
    expect(hasIssueRef("fix: 2026-12-21 的改动")).toBe(false);
    expect(hasIssueRef("没有号")).toBe(false);
  });
});

describe("check-exemption-growth：净增 > 0 需单号+到期/清零批次；净增 ≤ 0 放行", () => {
  it("净增 2 且消息里没有单号 ⇒ ok=false 并点名涨的族", () => {
    const v = judgeExemptionGrowth({ diffText: DIFF, message: "chore: 加两条禁用" });
    expect(v.ok).toBe(false);
    expect(v.totalNet).toBe(2);
    expect(v.grown.map((r) => r.name)).toEqual(["oxlint-disable 指令", "@ts-nocheck"]);
  });

  it("净增 2 且消息里写了单号但缺到期 ⇒ 红", () => {
    expect(
      judgeExemptionGrowth({ diffText: DIFF, message: "chore: 加两条禁用\n\n对应单：#7132" }).ok, // issue-refs:allow 反例（单号夹具）
    ).toBe(false);
  });

  it("净增 2 且消息里写了单号和到期 ⇒ 放行", () => {
    expect(
      judgeExemptionGrowth({
        diffText: DIFF,
        message: "chore: 加两条禁用\n\n对应单：#7132\n到期：2027-03-31", // issue-refs:allow 反例（单号夹具）
      }).ok,
    ).toBe(true);
  });

  it("只删不加（净增 ≤ 0）⇒ 无论消息如何都放行", () => {
    const shrink = ["+++ b/src/a.ts", "@@ -1 +0,0 @@", `-// ${TSN}`, ""].join("\n");
    expect(judgeExemptionGrowth({ diffText: shrink, message: "删掉一条" }).ok).toBe(true);
  });

  it("钩子接入：prepare-commit-msg 里真有这一条（少接了 = 判据没执行者）", () => {
    const hook = readFileSync(join(process.cwd(), ".githooks", "prepare-commit-msg"), "utf8");
    expect(hook).toContain("check-exemption-growth.cjs");
    expect(hook).toMatch(/check-exemption-growth\.cjs" "\$1" "\$2"/);
  });
});

describe("buildPullBody：给了 facts 才有「判据与豁免读数」小节；不给逐字节不变", () => {
  it("给 facts ⇒ 三行（判据读数 / 豁免增量 / 规模）", () => {
    const facts = diffFacts(DIFF);
    const body = buildPullBody({
      root: process.cwd(),
      fragments: [],
      diffstat: " 1 file changed",
      facts,
    });
    expect(body).toContain("## 判据与豁免读数（本次 diff 现量）");
    expect(body).toContain("本地提交门槛只跑了形态档 D0");
    expect(body).toContain("oxlint-disable 指令 +2 / −1（净 +1）");
    expect(body).toContain("**净增 > 0**");
    expect(body).toContain("**规模**（不含锁文件与生成物）：1 个文件 · +4 / −1 行");
  });

  it("不给 facts ⇒ 不出现这一节", () => {
    const body = buildPullBody({ root: process.cwd(), fragments: [], diffstat: " 1 file changed" });
    expect(body).not.toContain("判据与豁免读数");
  });
});
