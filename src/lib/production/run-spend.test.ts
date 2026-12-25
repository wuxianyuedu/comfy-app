import { describe, expect, it } from "vitest";

import { runWouldExceedCap } from "./cost-ledger";
import {
  appendRunBudget,
  createRunSpend,
  isPaidRunAction,
  normalizeRunSpend,
  projectNextRunActionCost,
  refreshRunSpend,
  type RunSpendTaskRow,
} from "./run-spend";

const START = "2026-01-01T00:00:00.000Z";

function task(
  id: string,
  over: Partial<RunSpendTaskRow> & { seconds?: number } = {},
): RunSpendTaskRow {
  const seconds = over.seconds ?? 30;
  const claimed = "claimedAt" in over ? over.claimedAt : new Date("2026-01-01T00:00:10.000Z");
  const finishedAt =
    "finishedAt" in over
      ? over.finishedAt
      : new Date(new Date("2026-01-01T00:00:10.000Z").getTime() + seconds * 1000);
  return {
    claimedAt: claimed,
    createdAt: "createdAt" in over ? over.createdAt : new Date("2026-01-01T00:00:01.000Z"),
    finishedAt,
    id,
    status: over.status ?? "SUCCEEDED",
  };
}

describe("run 花费记账", () => {
  it("按任务行 claimedAt → finishedAt 计 GPU 秒；未完成与记账起点之前的任务不计", () => {
    const spend = createRunSpend({ startedAt: START, unit: "gpuSeconds" });
    const rows = [
      task("t1", { seconds: 30 }),
      task("t2", { seconds: 12 }),
      task("t3", { claimedAt: null, createdAt: null, finishedAt: null }),
      {
        id: "before",
        status: "SUCCEEDED",
        createdAt: "2025-12-31T23:59:59.000Z",
        finishedAt: START,
      },
    ];
    const next = refreshRunSpend(spend, rows);
    expect(next.gpuSeconds).toBe(42);
    expect(next.actualCost).toBe(42);
    expect(next.apiCalls).toBe(2);
    expect(next.unit).toBe("gpuSeconds");
  });

  it("配置单价时按同一把尺折算 money；缺一项单价落 null + 没量到", () => {
    const rows = [task("t1", { seconds: 10 })];
    const money = refreshRunSpend(
      createRunSpend({ startedAt: START, prices: { apiPerCall: 0.5, gpuPerSecond: 0.1 } }),
      rows,
    );
    expect(money.unit).toBe("money");
    expect(money.actualCost).toBe(1.5);
    expect(money.unmeasured).toEqual([]);

    const missing = refreshRunSpend(
      createRunSpend({ startedAt: START, prices: { gpuPerSecond: 0.1 } }),
      rows,
    );
    expect(missing.actualCost).toBeNull();
    expect(missing.unmeasured).toContain("API 单价");
  });

  it("每动作 30、上限 100：3 个动作后下一动作前判定超限；追加预算后放行", () => {
    let spend = createRunSpend({ cap: 100, startedAt: START, unit: "gpuSeconds" });
    const rows: Array<RunSpendTaskRow> = [];
    for (const id of ["t1", "t2", "t3"]) {
      rows.push(task(id, { seconds: 30 }));
      spend = refreshRunSpend(spend, rows, { actionCompleted: true });
    }
    expect(spend.actualCost).toBe(90);
    expect(spend.paidActions).toBe(3);
    const projected = projectNextRunActionCost(spend);
    expect(projected).toBe(30);
    expect(runWouldExceedCap(spend.actualCost, projected, spend.cap)).toBe(true);

    const raised = appendRunBudget(spend, 30);
    expect(raised.cap).toBe(130);
    expect(runWouldExceedCap(raised.actualCost, projected, raised.cap)).toBe(false);
  });

  it("首动作按开跑预估判定；没量到费用时不误拦", () => {
    const estimated = createRunSpend({
      cap: 50,
      estimatedCost: 60,
      startedAt: START,
      unit: "gpuSeconds",
    });
    expect(projectNextRunActionCost(estimated)).toBe(60);
    expect(runWouldExceedCap(0, 60, 50)).toBe(true);

    const unmeasured = createRunSpend({ startedAt: START, prices: { gpuPerSecond: 0.1 } });
    const next = refreshRunSpend(unmeasured, [task("t1")]);
    expect(projectNextRunActionCost(next)).toBeNull();
    expect(runWouldExceedCap(next.actualCost, null, 10)).toBe(false);
  });

  it("normalizeRunSpend 宽容脏值；付费动作白名单只认真实动作", () => {
    expect(normalizeRunSpend(null).unit).toBe("gpuSeconds");
    const normalized = normalizeRunSpend({
      actualCost: 12,
      cap: 100,
      paidActions: 2,
      prices: { apiPerCall: 0.5 },
      unit: "money",
    });
    expect(normalized).toMatchObject({
      actualCost: 12,
      cap: 100,
      paidActions: 2,
      unit: "money",
    });
    expect(isPaidRunAction("render_images")).toBe(true);
    expect(isPaidRunAction("render_film")).toBe(false);
    expect(isPaidRunAction("done")).toBe(false);
  });
});
