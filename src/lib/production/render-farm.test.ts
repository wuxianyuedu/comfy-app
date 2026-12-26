import { describe, expect, it } from "vitest";

import {
  executionWindowStopReason,
  farmQuotaDenialReasons,
  farmUsageFromActiveRows,
  isRenderNodeOnline,
  isWithinExecutionWindow,
  normalizeExecutionWindow,
  normalizeFarmQuotaPolicy,
  normalizeRenderNodeCapabilities,
  normalizeRenderNodeRates,
  pickFarmCandidate,
  RENDER_NODE_ONLINE_TTL_MS,
  type FarmCandidate,
} from "./render-farm";
import {
  calibrateFarmRates,
  estimateFarmCost,
  farmSummaryOf,
  normalizeRunFarmSummary,
} from "./render-farm-cost";

function candidate(over: Partial<FarmCandidate> = {}): FarmCandidate {
  return {
    id: "t1",
    priority: 0,
    projectId: "p1",
    type: "T2I",
    userId: "u1",
    ...over,
  };
}

describe("执行窗口（夜间批量）", () => {
  it("归一合法窗口并对非法形状回落 null", () => {
    expect(normalizeExecutionWindow({ start: "22:00", end: "06:00", days: [1] })).toEqual({
      days: [1],
      end: "06:00",
      start: "22:00",
    });
    expect(normalizeExecutionWindow({ start: "25:00", end: "06:00" })).toBeNull();
    expect(normalizeExecutionWindow(null)).toBeNull();
  });

  it("跨午夜 + 星期过滤：开启日周一 23:30 与周二 02:00 都在窗口内，周二 23:30 不在", () => {
    const window = normalizeExecutionWindow({ start: "22:00", end: "06:00", days: [1] });
    expect(isWithinExecutionWindow(window, new Date(2026, 0, 5, 23, 30))).toBe(true);
    expect(isWithinExecutionWindow(window, new Date(2026, 0, 6, 2, 0))).toBe(true);
    expect(isWithinExecutionWindow(window, new Date(2026, 0, 6, 23, 30))).toBe(false);
    expect(isWithinExecutionWindow(window, new Date(2026, 0, 5, 12, 0))).toBe(false);
    expect(executionWindowStopReason(window, new Date(2026, 0, 5, 12, 0))).toContain("执行窗口外");
    expect(executionWindowStopReason(window, new Date(2026, 0, 5, 23, 0))).toBeNull();
  });

  it("未配置窗口始终放行；结束时刻为开区间", () => {
    expect(isWithinExecutionWindow(null, new Date())).toBe(true);
    const day = normalizeExecutionWindow({ start: "09:00", end: "10:00" });
    expect(isWithinExecutionWindow(day, new Date(2026, 0, 5, 9, 0))).toBe(true);
    expect(isWithinExecutionWindow(day, new Date(2026, 0, 5, 10, 0))).toBe(false);
  });
});

describe("节点能力 / 速率 / 在线判据", () => {
  it("能力与速率宽容归一：非法值回落默认 / 丢弃", () => {
    expect(normalizeRenderNodeCapabilities(null)).toEqual({
      gpuCount: 1,
      maxConcurrency: 1,
      models: [],
      vramMb: 0,
    });
    expect(
      normalizeRenderNodeCapabilities({
        gpuCount: 2,
        vramMb: 24_000,
        models: ["sdxl", "", 3],
        maxConcurrency: 4,
      }),
    ).toEqual({ gpuCount: 2, maxConcurrency: 4, models: ["sdxl"], vramMb: 24_000 });
    expect(normalizeRenderNodeRates({ gpuSecondsPerImage: 12, apiCallsPerGeneration: -1 })).toEqual(
      { gpuSecondsPerImage: 12 },
    );
  });

  it("心跳 TTL 内在线、超时 / 未来时间离线", () => {
    const now = new Date("2026-01-01T00:00:30.000Z");
    expect(isRenderNodeOnline({ lastSeenAt: new Date(now.getTime() - 1000) }, now)).toBe(true);
    expect(isRenderNodeOnline({ lastSeenAt: new Date(now.getTime() - 1000) }, now)).toBe(true);
    expect(
      isRenderNodeOnline(
        { lastSeenAt: new Date(now.getTime() - RENDER_NODE_ONLINE_TTL_MS - 1) },
        now,
      ),
    ).toBe(false);
  });
});

describe("配额与优先级候选选择", () => {
  it("按 RUNNING 行汇总全局 / 项目 / 用户用量", () => {
    expect(
      farmUsageFromActiveRows([
        { projectId: "p1", userId: "u1" },
        { projectId: "p1", userId: "u2" },
        { projectId: null, userId: "u1" },
      ]),
    ).toEqual({
      activeByProject: { p1: 2 },
      activeByUser: { u1: 2, u2: 1 },
      activeTotal: 3,
    });
  });

  it("配额配置归一丢弃非法项；缺项 = 不限制", () => {
    expect(normalizeFarmQuotaPolicy(null)).toEqual({});
    expect(
      normalizeFarmQuotaPolicy({
        maxActiveTotal: 3,
        maxActiveByProject: { p1: 1, bad: -2 },
        maxActiveByUser: { u1: 2 },
        timeWindows: [
          { start: "22:00", end: "06:00", maxActive: 2 },
          { start: "bad", end: "06:00", maxActive: 1 },
        ],
      }),
    ).toEqual({
      maxActiveByProject: { p1: 1 },
      maxActiveByUser: { u1: 2 },
      maxActiveTotal: 3,
      timeWindows: [{ end: "06:00", maxActive: 2, start: "22:00" }],
    });
  });

  it("高优先级先领；项目配额满时跳过被挡候选选下一条可领的", () => {
    const usage = farmUsageFromActiveRows([{ projectId: "p1", userId: "u1" }]);
    const policy = normalizeFarmQuotaPolicy({ maxActiveByProject: { p1: 1, p2: 2 } });
    const blocked = candidate({ id: "high-p1", priority: 9, projectId: "p1" });
    const allowed = candidate({ id: "low-p2", priority: 1, projectId: "p2", userId: "u2" });
    expect(farmQuotaDenialReasons(blocked, usage, policy)).toHaveLength(1);
    expect(pickFarmCandidate([allowed, blocked], usage, policy)).toEqual(allowed);
    expect(pickFarmCandidate([blocked], usage, policy)).toBeNull();
  });

  it("全局配额与时段配额在领活前判定", () => {
    const usage = farmUsageFromActiveRows([{ projectId: "p1", userId: "u1" }]);
    const policy = normalizeFarmQuotaPolicy({
      maxActiveTotal: 1,
      timeWindows: [{ start: "22:00", end: "06:00", maxActive: 1 }],
    });
    expect(
      farmQuotaDenialReasons(candidate(), usage, policy, new Date(2026, 0, 5, 12, 0)),
    ).toHaveLength(1);
    const userPolicy = normalizeFarmQuotaPolicy({ maxActiveByUser: { u1: 1 } });
    expect(farmQuotaDenialReasons(candidate(), usage, userPolicy)[0]).toContain("用户配额已满");
    const timePolicy = normalizeFarmQuotaPolicy({
      timeWindows: [{ start: "22:00", end: "06:00", maxActive: 1 }],
    });
    expect(
      farmQuotaDenialReasons(candidate(), usage, timePolicy, new Date(2026, 0, 5, 23, 0))[0],
    ).toContain("时段配额已满");
    expect(
      farmQuotaDenialReasons(candidate(), usage, timePolicy, new Date(2026, 0, 5, 12, 0)),
    ).toEqual([]);
  });
});

describe("节点实测速率标定的成本估算", () => {
  it("在线节点速率取平均（离线节点忽略）；缺项进 missing", () => {
    const rates = calibrateFarmRates([
      { rates: { gpuSecondsPerImage: 10, apiCallsPerGeneration: 2 } },
      { rates: { gpuSecondsPerImage: 20, gpuSecondsPerVideo: 30, apiCallsPerGeneration: 2 } },
      { online: false, rates: { gpuSecondsPerImage: 100 } },
    ]);
    expect(rates).toMatchObject({
      apiCallsPerGeneration: 2,
      gpuSecondsPerImage: 15,
      gpuSecondsPerVideo: 30,
      missing: [],
      nodeCount: 2,
    });
    const missing = calibrateFarmRates([]);
    expect(missing.gpuSecondsPerImage).toBe(0);
    expect(missing.missing).toContain("gpuSecondsPerImage");
  });

  it("以 estimateRunCost 为底座按节点速率算出 GPU 秒 / API 次数 / 费用；读数可进 run 摘要", () => {
    const nodes = [
      { rates: { gpuSecondsPerImage: 10, apiCallsPerGeneration: 2 } },
      {
        online: true,
        rates: { gpuSecondsPerImage: 20, gpuSecondsPerVideo: 30, apiCallsPerGeneration: 2 },
      },
    ];
    const estimate = estimateFarmCost({
      imageGenerations: 4,
      nodes,
      prices: { apiPerCall: 0.1, gpuPerSecond: 0.5 },
      videoGenerations: 2,
    });
    expect(estimate.gpuSeconds).toBe(120);
    expect(estimate.apiCalls).toBe(12);
    expect(estimate.gpuCost).toBe(60);
    expect(estimate.apiCost).toBe(1.2);
    expect(estimate.unmeasured).toEqual([]);
    const summary = farmSummaryOf(estimate);
    expect(summary).toMatchObject({
      estimatedApiCalls: 12,
      estimatedCost: 61.2,
      estimatedGpuSeconds: 120,
      localOnly: false,
    });
    expect(normalizeRunFarmSummary(summary)).toEqual(summary);
  });

  it("缺单价 / 缺节点速率 / 本机档如实落没量到，不冒充 0 元", () => {
    const missingPrice = estimateFarmCost({
      imageGenerations: 1,
      nodes: [{ rates: { gpuSecondsPerImage: 10, apiCallsPerGeneration: 1 } }],
      prices: {},
      videoGenerations: 0,
    });
    expect(missingPrice.gpuCost).toBeNull();
    expect(missingPrice.apiCost).toBeNull();
    expect(missingPrice.unmeasured).toEqual(expect.arrayContaining(["GPU 单价", "API 单价"]));
    expect(farmSummaryOf(missingPrice).estimatedCost).toBeNull();

    const noRates = estimateFarmCost({
      imageGenerations: 1,
      prices: { gpuPerSecond: 1 },
      videoGenerations: 1,
    });
    expect(noRates.unmeasured).toEqual(
      expect.arrayContaining([
        "节点实测速率（gpuSecondsPerImage）",
        "节点实测速率（gpuSecondsPerVideo）",
        "节点实测速率（apiCallsPerGeneration）",
      ]),
    );

    const local = estimateFarmCost({
      imageGenerations: 1,
      localOnly: true,
      nodes: [{ rates: { gpuSecondsPerImage: 10, apiCallsPerGeneration: 1 } }],
      prices: { gpuPerSecond: 1 },
      videoGenerations: 0,
    });
    expect(local.localOnly).toBe(true);
    expect(local.gpuCost).toBeNull();
    expect(farmSummaryOf(local).estimatedCost).toBeNull();
  });
});
