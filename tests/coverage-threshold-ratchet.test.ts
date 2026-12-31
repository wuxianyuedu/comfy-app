/**
 * 覆盖率门槛数值棘轮：`scripts/gates/coverage-threshold-ratchet.cjs` 的纯判决与解析口径。
 *
 * 判的是「把门槛改低会不会红」：当前表 ⇄ 主干表逐键逐维度比较，任一维度下降必须有
 * `key + metric + movedFrom + value + movedIssue` 全对齐的签字记录才放行；收紧与新增桶放行。
 */
import path from "node:path";
import { createRequire } from "node:module";

import { describe, expect, it } from "vitest";

type Problems = { notes: Array<string>; problems: Array<string> };
type Drop = Record<string, unknown>;
type CoverageRatchetModule = {
  analyzeCoverageThresholds: (input: {
    baseline: Record<string, Record<string, number>> | null;
    current: Record<string, Record<string, number>>;
    signedDrops?: Array<Drop>;
  }) => Problems;
  extractCoverageThresholds: (
    text: string,
    fileName: string,
  ) => Record<string, Record<string, number>>;
  loadCurrentCoverageThresholds: (root: string) => {
    files: Array<string>;
    thresholds: Record<string, Record<string, number>>;
  };
};

/** 运行时守卫：`.cjs` 没有类型声明，缺出口就抛，不靠 `as` 断言吞掉。 */
function isRatchetModule(value: unknown): value is CoverageRatchetModule {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  return (
    "analyzeCoverageThresholds" in value &&
    typeof value.analyzeCoverageThresholds === "function" &&
    "extractCoverageThresholds" in value &&
    typeof value.extractCoverageThresholds === "function" &&
    "loadCurrentCoverageThresholds" in value &&
    typeof value.loadCurrentCoverageThresholds === "function"
  );
}

const loaded: unknown = createRequire(import.meta.url)(
  path.resolve(import.meta.dirname, "../scripts/gates/coverage-threshold-ratchet.cjs"),
);
if (!isRatchetModule(loaded)) {
  throw new Error("覆盖率门槛棘轮模块缺出口");
}
const { analyzeCoverageThresholds, extractCoverageThresholds, loadCurrentCoverageThresholds } =
  loaded;

const ISSUE = "#" + "7110";

describe("extractCoverageThresholds：从纯数据门槛表读出键与四个维度", () => {
  it("跳过注释与 spread，只认 COVERAGE_THRESHOLDS 的具名字符串键", () => {
    const table = extractCoverageThresholds(
      `import { A } from "./parts.mjs";
export const COVERAGE_THRESHOLDS = {
  ...A,
  /* 注释里的假数据不该被读出来 */
  "src/lib/foo/**": { lines: 90, functions: 85, statements: 90, branches: 80 },
  "src/components/ui/bar.tsx": { lines: 100, functions: 100, statements: 100, branches: 100 },
};`,
      "thresholds-probe.mjs",
    );
    expect(Object.keys(table)).toEqual(["src/lib/foo/**", "src/components/ui/bar.tsx"]);
    expect(table["src/lib/foo/**"]).toEqual({
      lines: 90,
      functions: 85,
      statements: 90,
      branches: 80,
    });
  });

  it("真仓当前门槛表解析出全部桶且每桶有四个维度（解析失效会红）", () => {
    const root = path.resolve(import.meta.dirname, "..");
    const loadedTable = loadCurrentCoverageThresholds(root);
    expect(Object.keys(loadedTable.thresholds).length).toBeGreaterThan(30);
    for (const [key, metrics] of Object.entries(loadedTable.thresholds)) {
      expect(Object.keys(metrics).sort(), key).toEqual([
        "branches",
        "functions",
        "lines",
        "statements",
      ]);
    }
  });
});

describe("analyzeCoverageThresholds：只升不降 + 下降签字", () => {
  const baseline = {
    "src/lib/foo/**": { lines: 90, functions: 85, statements: 90, branches: 80 },
  };
  const withMetric = (metric: string, value: number) => ({
    current: {
      "src/lib/foo/**": { ...baseline["src/lib/foo/**"], [metric]: value },
    },
    baseline,
  });

  it("一致放行；收紧与新增桶放行并记读数", () => {
    expect(analyzeCoverageThresholds({ current: baseline, baseline }).problems).toEqual([]);
    const raised = analyzeCoverageThresholds({
      current: { "src/lib/foo/**": { ...baseline["src/lib/foo/**"], lines: 95 } },
      baseline,
    });
    expect(raised.problems).toEqual([]);
    expect(raised.notes.join("\n")).toContain("收紧 1 项");
    const added = analyzeCoverageThresholds({
      current: { ...baseline, "src/lib/bar/**": baseline["src/lib/foo/**"] },
      baseline,
    });
    expect(added.problems).toEqual([]);
    expect(added.notes.join("\n")).toContain("新增 1 个桶");
  });

  it("任一维度下降未签字 ⇒ 红，点名键 / 维度 / 从多少到多少", () => {
    const result = analyzeCoverageThresholds(withMetric("branches", 70));
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain("src/lib/foo/** :: branches");
    expect(result.problems[0]).toContain("80 → 70");
    expect(result.problems[0]).toContain("movedIssue");
  });

  it("带匹配签字（movedFrom + value + movedIssue）⇒ 放行", () => {
    const result = analyzeCoverageThresholds({
      ...withMetric("branches", 70),
      signedDrops: [
        {
          key: "src/lib/foo/**",
          metric: "branches",
          movedFrom: 80,
          value: 70,
          movedIssue: ISSUE,
        },
      ],
    });
    expect(result.problems).toEqual([]);
  });

  it("签字形状不对（裸数字单号 / movedFrom 不对 / value 不对）⇒ 仍然红", () => {
    for (const drop of [
      {
        key: "src/lib/foo/**",
        metric: "branches",
        movedFrom: 80,
        value: 70,
        movedIssue: "7110",
      },
      {
        key: "src/lib/foo/**",
        metric: "branches",
        movedFrom: 85,
        value: 70,
        movedIssue: ISSUE,
      },
      {
        key: "src/lib/foo/**",
        metric: "branches",
        movedFrom: 80,
        value: 60,
        movedIssue: ISSUE,
      },
    ]) {
      const result = analyzeCoverageThresholds({
        ...withMetric("branches", 70),
        signedDrops: [drop],
      });
      expect(result.problems, JSON.stringify(drop)).toHaveLength(1);
    }
  });

  it("删除门槛桶 / 删除某一维度 ⇒ 红（删门槛也是放宽）", () => {
    expect(analyzeCoverageThresholds({ current: {}, baseline }).problems).toHaveLength(1);
    const withoutBranches = {
      "src/lib/foo/**": { lines: 90, functions: 85, statements: 90 },
    };
    expect(analyzeCoverageThresholds({ current: withoutBranches, baseline }).problems).toHaveLength(
      1,
    );
  });

  it("收敛签字把旧桶并入仍然存在的锚点桶时放行；锚点缺失或单号非法仍红", () => {
    const current = {
      "src/**": { lines: 75, functions: 75, statements: 75, branches: 65 },
    };
    const signedDrops = [
      {
        consolidatedFrom: ["src/lib/foo/**"],
        consolidatedTo: "src/**",
        movedIssue: ISSUE,
      },
    ];
    expect(analyzeCoverageThresholds({ current, baseline, signedDrops }).problems).toEqual([]);
    expect(
      analyzeCoverageThresholds({
        current,
        baseline,
        signedDrops: [{ ...signedDrops[0], consolidatedTo: "src/missing/**" }],
      }).problems,
    ).toHaveLength(1);
    expect(
      analyzeCoverageThresholds({
        current,
        baseline,
        signedDrops: [{ ...signedDrops[0], movedIssue: "7110" }],
      }).problems,
    ).toHaveLength(1);
  });

  it("没有主干基线时只念「无从比较」不冒充通过", () => {
    const result = analyzeCoverageThresholds({ current: baseline, baseline: null });
    expect(result.problems).toEqual([]);
    expect(result.notes.join("\n")).toContain("无从比较");
  });
});
