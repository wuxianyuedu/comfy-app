/**
 * 页面级 a11y 审计内核的纯函数判据（`e2e/support/a11y-audit.ts`）：真浏览器那一档
 * 由 `e2e/a11y-pages.spec.ts` 在每日全量档跑（PR 档不跑 E2E），这里钉住不依赖浏览器
 * 的部分 —— impact 过滤 / 台账双向差量 / 报告落点按次命名 / 违规细节不回显整页。
 * 判据在场 ≠ 判据在跑（§11.23）：`A11Y_PAGES` 场景集与台账形状也在这里钉住，
 * 免得「e2e 里悄悄少了一页」而报告照样绿。
 */
import { mkdtempSync, readFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import {
  A11Y_IMPACTS,
  A11Y_PAGES,
  a11yReportPath,
  describeViolation,
  diffLedger,
  filterViolations,
  writeA11yReport,
  type A11yFinding,
  type AxeViolationSource,
  type A11yPagesReport,
} from "../e2e/support/a11y-audit";

/** 一个最小 axe 结果夹具：只填纯函数读得到的字段。 */
type AxeNode = AxeViolationSource["violations"][number]["nodes"][number];
type AxeViolation = AxeViolationSource["violations"][number];
const node: AxeNode = { target: ["#el"] };
const nodes = (count: number): Array<AxeNode> => Array.from({ length: count }, () => node);
const violation = (id: string, impact: string, count: number): AxeViolation => ({
  help: `help-${id}`,
  id,
  impact,
  nodes: nodes(count),
});
const fakeAxe = (violations: Array<AxeViolation>): AxeViolationSource => ({ violations });

describe("页面级 a11y 审计内核", () => {
  it("关键页面集覆盖首页 / 模型库 / 工坊 / 设置，路径不重复", () => {
    const names = A11Y_PAGES.map((s) => s.name);
    const paths = A11Y_PAGES.map((s) => s.path);
    expect(names).toEqual(["/", "/models", "/workshop", "/settings"]);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths.every((p) => p.startsWith("/"))).toBe(true);
  });

  it("起步只把 serious / critical 计入，其它 impact 不进判据", () => {
    expect([...A11Y_IMPACTS].sort()).toEqual(["critical", "serious"]);
    const source = fakeAxe([
      violation("a", "critical", 2),
      violation("b", "serious", 1),
      violation("c", "moderate", 1),
      violation("d", "minor", 1),
    ]);
    expect(filterViolations("/x", source, A11Y_IMPACTS)).toEqual([
      { scene: "/x", rule: "a", nodes: 2 },
      { scene: "/x", rule: "b", nodes: 1 },
    ]);
  });

  it("同一规则多节点只记一条（按 scene|rule 聚合），输出按场景与规则排序", () => {
    const source = fakeAxe([violation("z", "serious", 1), violation("a", "serious", 3)]);
    expect(filterViolations("/b", source, A11Y_IMPACTS)).toEqual([
      { scene: "/b", rule: "a", nodes: 3 },
      { scene: "/b", rule: "z", nodes: 1 },
    ]);
  });

  it("台账只按 (场景, 规则) 对账：新增与陈旧分列，节点数变化是噪声不算差量", () => {
    const actual: Array<A11yFinding> = [
      { scene: "/", rule: "region", nodes: 1 },
      { scene: "/models", rule: "label", nodes: 2 },
    ];
    expect(
      diffLedger(actual, [
        { scene: "/", rule: "region" },
        { scene: "/settings", rule: "button-name" },
      ]),
    ).toEqual({
      added: [{ scene: "/models", rule: "label" }],
      stale: [{ scene: "/settings", rule: "button-name" }],
    });
    /* 同一对、节点数从 1 变 99：异步渲染噪声，两边都无差量。 */
    const volatile: Array<A11yFinding> = [{ scene: "/", rule: "region", nodes: 99 }];
    expect(diffLedger(volatile, [{ scene: "/", rule: "region" }])).toEqual({
      added: [],
      stale: [],
    });
  });

  it("报告按次命名落 log/e2e，回读逐字一致，违规细节只留 target 不回显整页", () => {
    const root = mkdtempSync(path.join(tmpdir(), "a11y-pages-"));
    const runAt = "2026-11-30T12:34:56.789Z";
    const report: A11yPagesReport = {
      findings: [{ scene: "/", rule: "region", nodes: 1 }],
      impacts: [...A11Y_IMPACTS],
      results: [
        {
          scene: "/",
          violations: [
            describeViolation("/", {
              help: "All page content should be contained by landmarks",
              id: "region",
              impact: "moderate",
              nodes: [{ target: ["body > div"] }],
            }),
          ],
        },
      ],
      runAt,
    };
    const written = writeA11yReport(root, report);
    expect(written).toBe(a11yReportPath(root, runAt));
    expect(path.basename(written)).toBe("a11y-pages-2026-11-30T12-34-56Z.json");
    expect(existsSync(written)).toBe(true);
    expect(JSON.parse(readFileSync(written, "utf8"))).toEqual(report);
    expect(report.results[0]?.violations[0]?.targets).toEqual(["body > div"]);
  });
});
