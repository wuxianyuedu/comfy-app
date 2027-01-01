/**
 * 提交前置 D0 组总时长预算（规范 §13.5.8.3）：纯函数核算、三态退出码、钩子散文与
 * `.gate-thresholds.json` 的同源约束、以及 `gates:roi` 对预算读数的透出。
 */
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { isRecord, isUnknownArray } from "~/lib/is-record";

import { gitSandboxEnv } from "./helpers/git-sandbox-env";
import { stepsInGroup } from "./helpers/hook-groups";
import {
  D0_BUDGET_MAX_MS,
  D0_BUDGET_MEDIAN_MS,
  D0_BUDGET_WINDOW,
  d0BudgetExit,
  d0Durations,
  formatD0Budget,
  formatReport,
  percentile,
  summarizeD0Budget,
} from "../scripts/gates/precommit-timing-parts-2.mjs";
import { render } from "../scripts/gates/gate-roi-parts.mjs";

const REPO_ROOT = resolve(".");
const SCRIPT = join(REPO_ROOT, "scripts", "gates", "precommit-timing.mjs");
const HOOK = join(REPO_ROOT, ".githooks", "pre-commit");
const THRESHOLDS = join(REPO_ROOT, "scripts", "gates", ".gate-thresholds.json");

/** @param {Array<number>} d0Ms */
function runWithD0(d0Ms: Array<number>) {
  return d0Ms.map((ms, i) => ({
    at: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString(),
    totalMs: ms + 1000,
    exitCode: 0,
    stagedFiles: 1,
    groups: [{ name: "D0", ms }],
    steps: [],
  }));
}

const tmpDirs: Array<string> = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeRepo(): string {
  const dir = mkdtempSync(join(tmpdir(), "d0-budget-"));
  tmpDirs.push(dir);
  execFileSync("git", ["init", "--quiet"], { cwd: dir, env: gitSandboxEnv() });
  return dir;
}

function runCli(args: Array<string>, cwd: string) {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    code: typeof r.status === "number" ? r.status : -1,
    out: r.stdout,
    err: r.stderr,
  };
}

describe("D0 预算纯函数：只认带 D0 组的记录，缺读数不折成 0", () => {
  it("空账本 / 没带 D0 组 ⇒ count=0、ok=false、退 2", () => {
    const empty = summarizeD0Budget([]);
    expect(empty.count).toBe(0);
    expect(empty.ok).toBe(false);
    expect(d0BudgetExit(empty)).toBe(2);
    expect(formatD0Budget(empty)).toContain("没有 D0 读数");
    expect(formatD0Budget(empty)).toContain("不是 0 秒");

    const noD0 = summarizeD0Budget([{ totalMs: 1000, groups: [{ name: "A", ms: 900 }] }]);
    expect(noD0.count).toBe(0);
    expect(d0BudgetExit(noD0)).toBe(2);
  });

  it("窗口只取最近 N 次带 D0 组的记录，旧记录不进中位 / 最高", () => {
    const runs = runWithD0([10_000, 10_000, 11_000, 12_000, 13_000]);
    expect(d0Durations(runs, 3)).toEqual([11_000, 12_000, 13_000]);
    const summary = summarizeD0Budget(runs, { last: 3 });
    expect(summary.count).toBe(3);
    expect(summary.medianMs).toBe(12_000);
    expect(summary.maxMs).toBe(13_000);
    expect(summary.ok).toBe(true);
    expect(d0BudgetExit(summary)).toBe(0);
  });

  it("中位超线或单次最高超线都判超预算，且两种原因各自点名", () => {
    const overMedian = summarizeD0Budget(runWithD0([70_000, 75_000, 80_000]));
    expect(overMedian.overMedian).toBe(true);
    expect(overMedian.ok).toBe(false);
    expect(d0BudgetExit(overMedian)).toBe(1);
    const medianText = formatD0Budget(overMedian);
    expect(medianText).toContain("✗ 超出预算");
    expect(medianText).toContain("中位");
    expect(medianText).not.toContain("最高 80.0s > 120.0s");

    const overMax = summarizeD0Budget(runWithD0([10_000, 10_000, 150_000]));
    expect(overMax.overMedian).toBe(false);
    expect(overMax.overMax).toBe(true);
    expect(d0BudgetExit(overMax)).toBe(1);
    const maxText = formatD0Budget(overMax);
    expect(maxText).toContain("最高 150.0s > 120.0s");
  });

  it("刚好等于阈值判在预算内；p90 用最近秩计算", () => {
    const atLine = summarizeD0Budget(
      runWithD0([D0_BUDGET_MEDIAN_MS, D0_BUDGET_MEDIAN_MS, D0_BUDGET_MEDIAN_MS]),
    );
    expect(atLine.ok).toBe(true);
    expect(d0BudgetExit(atLine)).toBe(0);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 90)).toBe(9);
    expect(percentile([], 90)).toBe(0);
  });

  it("总报表在带 D0 读数时透出预算结论，没读数时不编一行零秒", () => {
    const withD0 = formatReport(runWithD0([20_000, 30_000]));
    expect(withD0).toContain("D0 总时长：中位");
    expect(withD0).toContain("✓ 在预算内");
    const noD0 = formatReport([
      { totalMs: 10, exitCode: 0, stagedFiles: 0, groups: [], steps: [] },
    ]);
    expect(noD0).not.toContain("D0 总时长：");
  });
});

describe("--d0-budget CLI 三态：2 没读数 / 0 在预算内 / 1 超预算", () => {
  it("临时仓库里按账本实况切换退出码", () => {
    const repo = makeRepo();
    expect(runCli(["--d0-budget"], repo).code).toBe(2);

    const low = runCli(
      ["record", "--total-ms", "31000", "--exit", "0", "--staged", "1", "--group", "D0=30000"],
      repo,
    );
    expect(low.code).toBe(0);
    const ok = runCli(["--d0-budget"], repo);
    expect(ok.code).toBe(0);
    expect(ok.out).toContain("✓ 在预算内");

    const high = runCli(
      ["record", "--total-ms", "151000", "--exit", "0", "--staged", "1", "--group", "D0=150000"],
      repo,
    );
    expect(high.code).toBe(0);
    const over = runCli(["--d0-budget"], repo);
    expect(over.code).toBe(1);
    expect(over.out).toContain("✗ 超出预算");
  });
});

describe("预算数字的同源约束：钩子散文 / 阈值账 / 常量不许漂", () => {
  it("阈值账里三条 D0 预算常量与实现值一致", () => {
    const parsed: unknown = JSON.parse(readFileSync(THRESHOLDS, "utf8"));
    const entries = isRecord(parsed) ? parsed["entries"] : undefined;
    if (!isUnknownArray(entries)) {
      throw new Error("阈值账形状不对");
    }
    const valueOf = (name: string): number | undefined => {
      for (const raw of entries) {
        if (!isRecord(raw)) {
          continue;
        }
        if (raw["file"] === "scripts/gates/precommit-timing-parts-2.mjs" && raw["const"] === name) {
          const value = raw["value"];
          if (typeof value === "number") {
            return value;
          }
        }
      }
      return undefined;
    };
    expect(valueOf("D0_BUDGET_MEDIAN_MS")).toBe(D0_BUDGET_MEDIAN_MS);
    expect(valueOf("D0_BUDGET_MAX_MS")).toBe(D0_BUDGET_MAX_MS);
    expect(valueOf("D0_BUDGET_WINDOW")).toBe(D0_BUDGET_WINDOW);
  });

  it("钩子散文写出与常量一致的预算秒数，且不再留旧的绝对耗时注释", () => {
    const hook = readFileSync(HOOK, "utf8");
    expect(hook).toContain(`中位 ≤ ${D0_BUDGET_MEDIAN_MS / 1000}s`);
    expect(hook).toContain(`单次最高 ≤ ${D0_BUDGET_MAX_MS / 1000}s`);
    expect(hook).toContain("precommit-timing.mjs --d0-budget");
    expect(hook).not.toContain("16.1s");
    expect(hook).not.toContain("15.4s");
    expect(hook).not.toContain("≈47s");
  });

  it("七条慢步骤在 D 组、不在串行 D0", () => {
    const hook = readFileSync(HOOK, "utf8");
    const d0 = new Set(stepsInGroup(hook, "D0").map((s) => s.label));
    const d = new Set(stepsInGroup(hook, "D").map((s) => s.label));
    for (const label of [
      "判据自身的数值 ⇄ 账同批",
      "@ts-nocheck 台账（新增即豁免的唯一通道，§13.5.14）",
      "间距挡位与强调预算（§3.14 / §3.15）",
      "oxfmt 格式（动了 src/.storybook 才扫全库，红了只格式化点名的文件）",
      "已清零 oxlint 规则集（暂存面快检）",
      "地基层零消费导出(硬闸)",
      "生产可达性(硬闸)",
    ]) {
      expect(d0.has(label), `${label} 仍在 D0`).toBe(false);
      expect(d.has(label), `${label} 不在 D 组`).toBe(true);
    }
  });
});

describe("gates:roi 渲染透出 D0 总时长与预算状态", () => {
  it("有 D0 读数时带出中位 / 最高 / 预算结论；没读数时不编行", () => {
    const ok = render([], { runs: runWithD0([20_000, 30_000]), last: 10, top: null }).join("\n");
    expect(ok).toContain("D0 总时长");
    expect(ok).toContain("✓ 在预算内");
    expect(ok).toContain("precommit-timing.mjs --d0-budget");

    const over = render([], { runs: runWithD0([150_000]), last: 10, top: null }).join("\n");
    expect(over).toContain("✗ 超出预算");

    const none = render([], { runs: [], last: 10, top: null }).join("\n");
    expect(none).not.toContain("D0 总时长");
  });
});
