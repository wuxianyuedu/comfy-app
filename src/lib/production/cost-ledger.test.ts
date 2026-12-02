/**
 * 成本台账最小数据集（ISSUE #5515 / G-COST / #5486）：成本归集与预算告警的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { budgetAlerts, costSummary } from "./cost-ledger";

describe("costSummary", () => {
  it("配置单价时汇总 GPU / API 费用与失败重跑成本", () => {
    const summary = costSummary(
      [
        { apiCalls: 2, gpuSeconds: 10, id: "task-1" },
        { apiCalls: 1, failedRetry: true, gpuSeconds: 5, id: "task-2" },
      ],
      { apiPerCall: 0.5, gpuPerSecond: 0.1 },
    );
    expect(summary.apiCalls).toBe(3);
    expect(summary.gpuSeconds).toBe(15);
    expect(summary.gpuCost).toBe(1.5);
    expect(summary.apiCost).toBe(1.5);
    expect(summary.failedRetryCost).toBe(1);
    expect(summary.unmeasured).toEqual([]);
  });

  it("缺单价落「没量到」，不猜费用", () => {
    expect(costSummary([{ gpuSeconds: 10, id: "task-1" }], {})).toEqual({
      apiCalls: 0,
      apiCost: null,
      failedRetryCost: null,
      gpuCost: null,
      gpuSeconds: 10,
      unmeasured: ["GPU 单价", "API 单价"],
    });
  });
});

describe("budgetAlerts", () => {
  it("超预算告警；未超不告警", () => {
    const summary = costSummary([{ gpuSeconds: 10, id: "task-1" }], {
      apiPerCall: 0.5,
      gpuPerSecond: 1,
    });
    expect(budgetAlerts(summary, 5)).toHaveLength(1);
    expect(budgetAlerts(summary, 50)).toEqual([]);
  });

  it("缺单价时不冒充达标，也不阻断生产", () => {
    const summary = costSummary([{ gpuSeconds: 10, id: "task-1" }], {});
    expect(budgetAlerts(summary, 5)[0]).toContain("没量到");
    expect(budgetAlerts(summary, null)).toEqual([]);
  });
});
