/**
 * 间距挡位 / 强调预算判据的自测（ISSUE #5743，规范 03 §3.14 / §3.15）。
 *
 * 两半分开测，因为它们的失败形态不同：
 *
 * ① **规则本身**（纯函数 `scanCode`）—— 所有平台都跑。它验的是两条正则真的**取得到**
 *    该取的、**放得过**不该取的（`size-[10px]` 是元素几何、`-mt-2` 是负边距、
 *    `primary` 是次级动作）。正则写漂会静默全绿，所以这一半必须有用例。
 * ② **判据在临时仓库里跑**（`defineGateRepo`）—— 只有 POSIX 跑（Windows 上 git 索引锁
 *    让每条门禁自测逼近 testTimeout，`SANDBOX_POSIX_ONLY` 的既有口径）。它验的是
 *    四档判决：未登记的离档值红、登记过就绿、超预算红、登记表自相矛盾（空 why /
 *    登记了没人用）红。
 */
import { createRequire } from "node:module";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { defineGateRepo } from "./helpers/gate-repo";

const requireCjs = createRequire(import.meta.url);
type ScanResult = { cta: number; spacing: Array<{ line: number; token: string }> };
/* 判据是 `.cjs`（没有 `.d.ts`），`require` 回来必然是 `any`。这里断的是**它导出的契约**，
 * 而契约本身由下面那组用例逐条钉住（取不到该取的 / 放得过不该取的）—— 断言写错的话
 * 用例会红，不是靠这条类型断言保真。 */
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- CJS 判据脚本没有类型声明，契约由同文件用例钉住
const gate = requireCjs("../scripts/gates/check-visual-rhythm.cjs") as {
  scanCode: (code: string) => ScanResult;
};

describe("间距挡位与强调预算：规则本身", () => {
  it("取得到离档值，并带上从 1 起的行号", () => {
    const result = gate.scanCode(['const a = "p-4";', 'const b = "gap-3.5 p-13";'].join("\n"));
    expect(result.spacing).toEqual([
      { token: "gap-3.5", line: 2 },
      { token: "p-13", line: 2 },
    ]);
  });

  it("挡位内的值一个都不算（0/2/4/6/8/10/12/16/20/24/32px）", () => {
    const result = gate.scanCode('"p-0 px-2 py-4 gap-1.5 gap-2.5 mt-3 mb-4 ml-5 mr-6 gap-x-8"');
    expect(result.spacing).toEqual([]);
  });

  it("不误伤元素几何与负边距（size-* / w-* / -mt-2 不在这一族）", () => {
    const result = gate.scanCode('"size-[10px] w-[220px] h-9 -mt-2 -ml-0.5"');
    expect(result.spacing).toEqual([]);
  });

  it("实心主按钮只数 primary-solid 与 gradient，次级 primary 不计", () => {
    const code = [
      '<Button variant="primary-solid" />',
      '<Button variant="gradient" />',
      '<Button variant="primary" />',
      '<Button variant="outline" />',
    ].join("\n");
    expect(gate.scanCode(code).cta).toBe(2);
  });

  it("同一行两枚主按钮都数得到（不按行去重）", () => {
    const code = '<Button variant="primary-solid" /><Button variant="primary-solid" />';
    expect(gate.scanCode(code).cta).toBe(2);
  });
});

const { test } = defineGateRepo({
  script: "gates/check-visual-rhythm.cjs",
  /* 判据 require 了 `../../tests/helpers/strip-comments.ts` —— 它不在 scripts/src 的
   * basename 索引里，必须显式带上，否则沙箱里是 MODULE_NOT_FOUND（看起来像判据坏了）。 */
  copy: [
    {
      from: path.join("tests", "helpers", "strip-comments.ts"),
      to: path.join("tests", "helpers", "strip-comments.ts"),
    },
  ],
});

/** 一份最小登记表：roles 只有 14px 这一档，budgets 空。 */
function registry(roles: Record<string, string> = { "3.5": "14px —— 密集行内距" }) {
  return `${JSON.stringify({ spacingRoles: roles, emphasisBudget: {} }, null, 2)}\n`;
}

describe("间距挡位与强调预算：临时仓库里跑判据", () => {
  test("未登记的离档值 ⇒ 红，并点名文件与候选", ({ repo }) => {
    repo.write("scripts/gates/.visual-rhythm.json", registry());
    repo.write("src/app/screen.tsx", 'export const X = () => <div className="p-13" />;\n');
    const run = repo.run();
    expect(run.ran).toBe(true);
    expect(run.code).toBe(1);
    expect(run.output).toContain("p-13");
  });

  test("登记了角色就放行（反向判也一起过：3.5 真有消费者）", ({ repo }) => {
    repo.write("scripts/gates/.visual-rhythm.json", registry());
    repo.write("src/app/screen.tsx", 'export const X = () => <div className="gap-3.5 p-4" />;\n');
    const run = repo.run();
    expect(run.ran).toBe(true);
    expect(run.code).toBe(0);
  });

  test("登记了却没有消费者 ⇒ 红（有豁免权、没有实物）", ({ repo }) => {
    repo.write("scripts/gates/.visual-rhythm.json", registry({ "3.5": "14px —— 没人用" }));
    repo.write("src/app/screen.tsx", 'export const X = () => <div className="p-4" />;\n');
    const run = repo.run();
    expect(run.ran).toBe(true);
    expect(run.code).toBe(1);
    expect(run.output).toContain("一处消费者都没有");
  });

  test("一份文件两枚实心主按钮 ⇒ 红（一屏一个主操作）", ({ repo }) => {
    repo.write("scripts/gates/.visual-rhythm.json", registry());
    repo.write(
      "src/app/screen.tsx",
      [
        "export const X = () => (",
        '  <div><Button variant="primary-solid" /><Button variant="primary-solid" /></div>',
        ");",
      ].join("\n"),
    );
    const run = repo.run();
    expect(run.ran).toBe(true);
    expect(run.code).toBe(1);
    expect(run.output).toContain("实心主按钮 2 枚");
  });

  test("登记了预算但没写 why ⇒ 红（挂账不是免死金牌）", ({ repo }) => {
    repo.write(
      "scripts/gates/.visual-rhythm.json",
      `${JSON.stringify(
        { spacingRoles: {}, emphasisBudget: { "src/app/screen.tsx": { budget: 2 } } },
        null,
        2,
      )}\n`,
    );
    repo.write(
      "src/app/screen.tsx",
      [
        "export const X = () => (",
        '  <div><Button variant="primary-solid" /><Button variant="primary-solid" /></div>',
        ");",
      ].join("\n"),
    );
    const run = repo.run();
    expect(run.ran).toBe(true);
    expect(run.code).toBe(1);
    expect(run.output).toContain("why 为空");
  });
});
