/**
 * 成本台账最小数据集（ISSUE #5515 / G-COST / #5486）：成本归集与预算告警的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { budgetAlerts, costSummary, estimateRunCost, runWouldExceedCap } from "./cost-ledger";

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

/* ── 执行前预估 + 花费上限判定（ISSUE #6265）──────────────────────────
 * 判的是「事前预估」与「事后归集」用同一把尺（共享 priceCounts），且本机 GPU 档不冒充
 * 0 元 远端价、上限判定对「没量到」保守不误拦。 */
describe("estimateRunCost — 执行前预估（ISSUE #6265）", () => {
  it("按投影计数计价：GPU 秒 × 单价 + API 次数 × 单价", () => {
    const est = estimateRunCost(
      { apiCalls: 20, gpuSeconds: 300 },
      { apiPerCall: 0.5, gpuPerSecond: 0.01 },
    );
    expect(est.gpuCost).toBe(3); // 300 × 0.01
    expect(est.apiCost).toBe(10); // 20 × 0.5
    expect(est.localOnly).toBe(false);
    expect(est.unmeasured).toEqual([]);
  });

  it("本机 GPU 档：费用落 null + localOnly=true，不显示成 0 元 远端价", () => {
    const est = estimateRunCost(
      { apiCalls: 0, gpuSeconds: 300, localOnly: true },
      { apiPerCall: 0.5, gpuPerSecond: 0.01 },
    );
    expect(est.localOnly).toBe(true);
    expect(est.gpuCost).toBeNull();
    expect(est.apiCost).toBeNull();
    expect(est.unmeasured.join(" / ")).toContain("本机 GPU");
  });

  it("缺单价 ⇒ 对应费用 null + 没量到（与事后归集同口径）", () => {
    const est = estimateRunCost({ apiCalls: 10, gpuSeconds: 100 }, {});
    expect(est.gpuCost).toBeNull();
    expect(est.apiCost).toBeNull();
    expect(est.unmeasured).toEqual(["GPU 单价", "API 单价"]);
  });

  it("同源：同一投影计数，预估与事后归集算出同一笔费用（不是两份字面量）", () => {
    const prices = { apiPerCall: 0.5, gpuPerSecond: 0.01 };
    const est = estimateRunCost({ apiCalls: 8, gpuSeconds: 50 }, prices);
    // 事后归集喂一条等价任务，费用必须与预估逐分一致。
    const actual = costSummary([{ apiCalls: 8, gpuSeconds: 50, id: "t" }], prices);
    expect(est.gpuCost).toBe(actual.gpuCost);
    expect(est.apiCost).toBe(actual.apiCost);
  });

  it("预估随计数变：镜头多一倍 → 费用翻倍（证明真在算，不是写死）", () => {
    const prices = { apiPerCall: 0.5, gpuPerSecond: 0.01 };
    const one = estimateRunCost({ apiCalls: 10, gpuSeconds: 100 }, prices);
    const two = estimateRunCost({ apiCalls: 20, gpuSeconds: 200 }, prices);
    expect(two.apiCost).toBe((one.apiCost ?? 0) * 2);
    expect(two.gpuCost).toBe((one.gpuCost ?? 0) * 2);
  });
});

describe("runWouldExceedCap — 花费上限判定（ISSUE #6265）", () => {
  it("已花 + 预计再花超上限 ⇒ true；不超 ⇒ false", () => {
    expect(runWouldExceedCap(8, 5, 10)).toBe(true);
    expect(runWouldExceedCap(3, 5, 10)).toBe(false);
  });

  it("没有上限（未配 / 非正）⇒ 永不拦（不是拦一切）", () => {
    expect(runWouldExceedCap(999, 999, null)).toBe(false);
    expect(runWouldExceedCap(999, 999, 0)).toBe(false);
    expect(runWouldExceedCap(999, 999, undefined)).toBe(false);
  });

  it("任一费用没量到 ⇒ 不误拦（保守放行，由调用方按「没量到」提示）", () => {
    expect(runWouldExceedCap(null, 5, 10)).toBe(false);
    expect(runWouldExceedCap(5, null, 10)).toBe(false);
  });
});
