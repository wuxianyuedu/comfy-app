/**
 * 运行时性能采集（#5195）：开关判据与汇总器纯函数。
 * 采集器本体依赖真实浏览器 PerformanceObserver（宿主上由 dev 运行验证），
 * 这里钉住两件可判的事实：① dev 默认开、生产默认关、显式 flag 覆盖；
 * ② 汇总器把原始行排成「哪里慢」时排序 / 截断 / 堆首末的口径。
 */
import { describe, expect, it } from "vitest";

import { resolvePerfCollectMode } from "../src/lib/perf/runtime-collector";
import { summarizeRecords } from "../scripts/devtools/perf-report.mjs";

describe("resolvePerfCollectMode —— 采集开关（#5195）", () => {
  it("dev 默认开；生产默认关（不把遥测当产品默认行为）", () => {
    expect(resolvePerfCollectMode({ nodeEnv: "development" })).toBe("full");
    expect(resolvePerfCollectMode({ nodeEnv: "production" })).toBe("off");
  });

  it("显式 flag 覆盖默认：1 开 / 0 关", () => {
    expect(resolvePerfCollectMode({ nodeEnv: "production", collectFlag: "1" })).toBe("full");
    expect(resolvePerfCollectMode({ nodeEnv: "development", collectFlag: "0" })).toBe("off");
  });
});

describe("summarizeRecords —— 汇总口径（#5195）", () => {
  const records = [
    { kind: "longtask", at: 100, durationMs: 80, view: "workflows" },
    { kind: "longtask", at: 200, durationMs: 120, view: "workflows" },
    { kind: "longtask", at: 300, durationMs: 60, view: "home" },
    {
      kind: "loaf",
      at: 400,
      durationMs: 300,
      blockingMs: 120,
      styleLayoutMs: 80,
      scriptMs: 15,
      view: "workflows",
      sourceUrls: ["/_next/static/chunks/a.js"],
    },
    {
      kind: "loaf",
      at: 500,
      durationMs: 500,
      blockingMs: 300,
      styleLayoutMs: 200,
      scriptMs: 40,
      view: "home",
      sourceUrls: [],
    },
    { kind: "slow-event", at: 600, name: "click", durationMs: 260, view: "library" },
    { kind: "slow-resource", at: 700, name: "https://x/y.json", durationMs: 900 },
    { kind: "heap", at: 800, usedMb: 100, totalMb: 200, view: "home" },
    { kind: "heap", at: 900, usedMb: 140, totalMb: 200, view: "home" },
  ];

  it("LoAF 按时长降序、截前 10，并保留 script / style+layout 拆分与来源", () => {
    const summary = summarizeRecords(records);
    expect(summary.loafTop).toHaveLength(2);
    expect(summary.loafTop.at(0)?.durationMs).toBe(500);
    expect(summary.loafTop.at(0)?.styleLayoutMs).toBe(200);
    expect(summary.loafTop.at(1)?.sourceUrls).toEqual(["/_next/static/chunks/a.js"]);
  });

  it("长任务按视图聚合（计数与合计耗时降序）", () => {
    const summary = summarizeRecords(records);
    expect(summary.longtasksByView[0]).toEqual({ view: "workflows", count: 2, sumMs: 200 });
    expect(summary.longtasksByView.length).toBe(2);
    expect(summary.longtasksByView.at(-1)).toEqual({
      view: "home",
      count: 1,
      sumMs: 60,
    });
  });

  it("慢交互 / 慢资源各取 top，堆给首末采样", () => {
    const summary = summarizeRecords(records);
    expect(summary.slowEvents.at(0)?.name).toBe("click");
    expect(summary.slowResources.at(0)?.durationMs).toBe(900);
    expect(summary.heap).toEqual({ firstUsedMb: 100, lastUsedMb: 140 });
  });

  it("空输入不炸：合计 0、各表为空", () => {
    const summary = summarizeRecords([]);
    expect(summary.total).toBe(0);
    expect(summary.loafTop).toEqual([]);
    expect(summary.heap).toBeNull();
  });
});

describe("sanitizeRecords —— 采集批次过滤（#5195）", () => {
  it("只留白名单 kind + 数字 at 的条目，坏形状跳过而不是整批报错", async () => {
    const { sanitizeRecords } = await import("../src/app/api/perf/collect/route");
    const out = sanitizeRecords([
      { kind: "loaf", at: 1, durationMs: 5 },
      { kind: "evil", at: 2 },
      { kind: "longtask", at: "x" },
      "nope",
      { kind: "heap", at: 3, usedMb: 1 },
    ]);
    expect(out.map((r) => r["kind"])).toEqual(["loaf", "heap"]);
  });

  it("非数组输入回空", async () => {
    const { sanitizeRecords } = await import("../src/app/api/perf/collect/route");
    expect(sanitizeRecords(null)).toEqual([]);
    expect(sanitizeRecords({ kind: "loaf" })).toEqual([]);
  });
});

describe("INP 与分位（#5195 工具增强）", () => {
  const interactions = [
    { kind: "interaction", at: 1, durationMs: 40, interactionId: 7, name: "click", view: "a" },
    { kind: "interaction", at: 2, durationMs: 80, interactionId: 7, name: "click", view: "a" },
    { kind: "interaction", at: 3, durationMs: 120, interactionId: 8, name: "keydown", view: "b" },
    {
      kind: "interaction",
      at: 4,
      durationMs: 30,
      interactionId: 0,
      name: "pointerdown",
      view: "a",
    },
    {
      kind: "loaf",
      at: 5,
      durationMs: 100,
      blockingMs: 10,
      scriptMs: 50,
      styleLayoutMs: 10,
      view: "a",
      sourceUrls: [],
    },
    {
      kind: "loaf",
      at: 6,
      durationMs: 300,
      blockingMs: 100,
      scriptMs: 200,
      styleLayoutMs: 20,
      view: "a",
      sourceUrls: [],
    },
  ];

  it("INP：按 interactionId 取每次交互最大时长后再取 P98", () => {
    const summary = summarizeRecords(interactions);
    expect(summary.inp?.interactions).toBe(3);
    expect(summary.inp?.valueMs).toBe(120);
    expect(summary.inp?.top.map((item) => item.durationMs)).toEqual([120, 80, 30]);
  });

  it("LoAF 分位：p50 / p95 取排序后的对应位置（三条 [100,200,300]）", () => {
    const withThree = [
      ...interactions,
      {
        kind: "loaf",
        at: 7,
        durationMs: 200,
        blockingMs: 50,
        scriptMs: 100,
        styleLayoutMs: 10,
        view: "a",
        sourceUrls: [],
      },
    ];
    const summary = summarizeRecords(withThree);
    expect(summary.loafPercentiles).toEqual({ p50: 200, p95: 300 });
  });

  it("没有交互记录时 INP 为 null（不伪造读数）", () => {
    expect(summarizeRecords([]).inp).toBeNull();
    expect(summarizeRecords([]).loafPercentiles).toBeNull();
  });

  it("批次过滤接受 interaction，拒绝未知 kind", async () => {
    const { sanitizeRecords } = await import("../src/app/api/perf/collect/route");
    const out = sanitizeRecords([
      { kind: "interaction", at: 1, durationMs: 40, interactionId: 7, name: "click" },
      { kind: "nope", at: 2 },
    ]);
    expect(out.map((r) => r["kind"])).toEqual(["interaction"]);
  });
});
