/**
 * 「钩子里带 --staged/--changed 的判据 × 平台重档形态」期望表（防新加带旗标判据不登记）。
 * 新加一条带旗标的 hook step 不登记进这张表 ⇒ 红；平台形态下没有显式全量/区间入口的
 * 条目必须落在 not-judged（聚合档对这类判据退 1 红，不再折非红）。
 */
import path from "node:path";
import { describe, expect, it } from "vitest";
import { readHookSteps } from "../scripts/base-check/hook-steps.mjs";
import { heavyGateArgv, judgmentScriptOf } from "../scripts/ci/ci-heavy-gates.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const EXPECTED = new Map<string, { args: Array<string>; face: string }>([
  ["scripts/gates/check-tracked-secrets.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-ts-nocheck-ledger.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-affected-readdir.cjs", { args: [], face: "full-tree" }],
  ["scripts/tw4/tw4-spacing-canonical.mjs", { args: ["--check"], face: "full-tree" }],
  ["scripts/gates/check-deps-freshness.mjs", { args: ["--offline"], face: "offline" }],
  ["scripts/gates/check-allow-builds.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-infra-file-size.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-format.cjs", { args: ["--changed"], face: "changed-face" }],
  ["scripts/gates/check-oxlint-zero-rules.mjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-function-length.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-title-bar-clearance.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-ui-primitives.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/brand-soft-surface-uses.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/selection-tone-uses.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-inline-style.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-cn-lost-classes.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-code-duplication.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/run-ast-gates.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-unreachable-imports.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-reformat-only.cjs", { args: [], face: "not-judged" }],
  ["scripts/gates/check-overlay-z.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-dead-exports.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-passive-view-io.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-import-alias.cjs", { args: [], face: "full-tree" }],
  ["scripts/gates/check-issue-refs.mjs", { args: [], face: "base-changed-face" }],
  ["scripts/gates/check-test-boundary-mocks.cjs", { args: [], face: "base-changed-face" }],
  ["scripts/gates/check-legacy-test-helpers.cjs", { args: [], face: "base-changed-face" }],
  ["scripts/docs/doc-lines.mjs", { args: ["--check"], face: "changed-face" }],
  ["scripts/devtools/storybook-check.mjs", { args: ["--all"], face: "all-stories" }],
  /* 钩子 D0 的 `doc-lines.mjs --check --staged`：剥掉 `--staged` 后是 `--check`
   * （面 = 基线改动面，平台侧照真判）。表里漏了它，master 上这条用例恒红。 */
  ["scripts/docs/doc-lines.mjs", { args: ["--check"], face: "full-tree" }],
]);

describe("平台重档：带 --staged/--changed 的判据形态登记", () => {
  it("hook 里每条带旗标的判据都在期望表里，且平台形态与登记一致", () => {
    const problems: Array<string> = [];
    const steps = readHookSteps(path.join(ROOT, ".githooks", "pre-commit")).filter(
      (s) => s.argv.includes("--staged") || s.argv.includes("--changed"),
    );
    if (steps.length <= 20) {
      problems.push(`hook 里带旗标判据数量异常：${steps.length}`);
    }
    for (const step of steps) {
      const script = judgmentScriptOf(step.argv);
      if (script === null) {
        problems.push(`step ${step.label} 认不出判据脚本`);
        continue;
      }
      const spec = EXPECTED.get(script);
      if (!spec) {
        problems.push(`新带旗标判据未登记：${script}（${step.label}）`);
        continue;
      }
      const got = heavyGateArgv(step.argv, { cwd: ROOT, env: {} });
      if (spec.face === "not-judged") {
        if (got.ok) {
          problems.push(`${script} 在平台形态应标没判而非静默回退`);
        }
        continue;
      }
      if (!got.ok) {
        problems.push(`${script} 在平台形态应有可运行命令`);
        continue;
      }
      const idx = got.argv.findIndex((a) => a.endsWith(script));
      const actual = got.argv.slice(idx + 1);
      if (JSON.stringify(actual) !== JSON.stringify(spec.args)) {
        problems.push(
          `${script} 平台参数不符：期望 ${JSON.stringify(spec.args)} 实测 ${JSON.stringify(actual)}`,
        );
      }
      if (got.argv.slice(2).includes("--staged")) {
        problems.push(`${script} 平台 argv 仍带 --staged`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("期望表没有孤儿（hook 里已不带旗标的脚本要同批摘掉）", () => {
    const live = new Set(
      readHookSteps(path.join(ROOT, ".githooks", "pre-commit"))
        .filter((s) => s.argv.includes("--staged") || s.argv.includes("--changed"))
        .map((s) => judgmentScriptOf(s.argv))
        .filter((script): script is string => script !== null),
    );
    expect([...EXPECTED.keys()].filter((k) => !live.has(k))).toEqual([]);
  });
});
