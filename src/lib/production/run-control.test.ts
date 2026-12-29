// runControlDecision 的纯函数判据：四动词的源状态表与转移结果。
// tRPC `run.*` 与 MCP 控制工具共用这一处裁决（caller 层行为另有 run.test.ts 守着）。
import { describe, expect, it } from "vitest";

import { normalizeProductionRun } from "./run-types";
import { preserveProgress, runControlDecision, runStartDecision } from "./run-control";

const run = (status: string, awaitingStage: string | null = null) =>
  normalizeProductionRun({
    status,
    awaitingStage,
    log: [{ kind: "info", detail: "x", ok: true, ts: "t" }],
  });

describe("runControlDecision", () => {
  it("pause：running / awaiting_approval → paused；其它态 noop", () => {
    expect(runControlDecision("pause", run("running")).noop).toBe(false);
    expect(runControlDecision("pause", run("awaiting_approval")).noop).toBe(false);
    const paused = runControlDecision("pause", run("running"));
    expect(!paused.noop && paused.next.status).toBe("paused");
    // 引擎进度保留：pause 不清 stage / log
    expect(!paused.noop && paused.next.stage).toBe(run("running").stage);
    expect(runControlDecision("pause", run("paused")).noop).toBe(true);
    expect(runControlDecision("pause", run("done")).noop).toBe(true);
    expect(runControlDecision("pause", run("idle")).noop).toBe(true);
  });

  it("resume：只有 paused → running；清活性步骤但保留 stage/log", () => {
    const decision = runControlDecision("resume", run("paused"));
    expect(!decision.noop && decision.next.status).toBe("running");
    expect(runControlDecision("resume", run("running")).noop).toBe(true);
    expect(runControlDecision("resume", run("awaiting_approval")).noop).toBe(true);
  });

  it("approve：awaiting_approval → running 且清 awaitingStage；其它态 noop", () => {
    const decision = runControlDecision("approve", run("awaiting_approval", "storyboard"));
    expect(!decision.noop && decision.next.status).toBe("running");
    expect(!decision.noop && decision.next.awaitingStage).toBe(null);
    expect(runControlDecision("approve", run("running")).noop).toBe(true);
    expect(runControlDecision("approve", run("paused")).noop).toBe(true);
  });

  it("approve：追加预算扩上限；合成前停点写入 composeApproved", () => {
    const budgetRun = normalizeProductionRun({
      status: "awaiting_approval",
      awaitingStage: "shots",
      awaitingReason: "预计超出花费上限",
      spend: { actualCost: 90, cap: 100, startedAt: "t", unit: "gpuSeconds" },
    });
    const decision = runControlDecision("approve", budgetRun, { appendBudget: 30 });
    expect(!decision.noop && decision.next.spend.cap).toBe(130);
    expect(!decision.noop && decision.next.awaitingReason).toBe("");
    expect(!decision.noop && decision.next.composeApproved).toBe(false);

    const compose = runControlDecision("approve", run("awaiting_approval", "render"));
    expect(!compose.noop && compose.next.composeApproved).toBe(true);
  });

  it("approve：视频质检停点按已评 rev 放行（写 videoQcAcceptedRev），不改合成确认", () => {
    const videoBlocked = normalizeProductionRun({
      status: "awaiting_approval",
      awaitingStage: "video",
      videoReviewedRev: { a: 2, b: 1 },
    });
    const decision = runControlDecision("approve", videoBlocked);
    expect(!decision.noop && decision.next.videoQcAcceptedRev).toEqual({ a: 2, b: 1 });
    expect(!decision.noop && decision.next.composeApproved).toBe(false);
  });

  it("cancel：非终态 → cancelled 且清 awaitingStage；done / failed / cancelled 幂等 noop", () => {
    for (const from of ["idle", "running", "awaiting_approval", "paused"]) {
      const decision = runControlDecision("cancel", run(from));
      expect(!decision.noop && decision.next.status).toBe("cancelled");
    }
    expect(runControlDecision("cancel", run("done")).noop).toBe(true);
    expect(runControlDecision("cancel", run("failed")).noop).toBe(true);
    expect(runControlDecision("cancel", run("cancelled")).noop).toBe(true);
  });

  it("所有写回都走 preserveProgress（引擎进度字段保留、currentStep 清空）", () => {
    const current = run("running");
    const decision = runControlDecision("pause", current);
    // preserveProgress 每次调用各自取一次 new Date()（updatedAt），decision.next 与
    // 这里第二次构造的期望值可能落在不同毫秒 —— GA 首跑就红在 updatedAt 差 1ms
    // （同一棵树重跑全绿，坐实是毫秒时钟竞争不是断言写错）。
    // 结构等价对比剔除时间戳，时间刷新单独断言。
    if (decision.noop) {
      throw new Error("pause 对 running 不应 noop");
    }
    const next = decision.next;
    // 结构等价对比把 updatedAt 置 undefined（toEqual 忽略 undefined 键，等于剔除；
    // 不用解构剔除 —— GA 的 typecheck 开 noUnusedLocals，弃置变量直接红）。
    const expected = preserveProgress(current, { status: "paused" });
    expect({ ...next, updatedAt: undefined }).toEqual({ ...expected, updatedAt: undefined });
    expect(Date.parse(next.updatedAt)).not.toBeNaN();
  });
});

describe("runStartDecision", () => {
  it("显式重新启动 run 时清零逐镜视频尝试次数，修好配置后能再续跑", () => {
    const current = { ...run("failed"), videoAttempts: { a: 3, b: 1 }, videoFilmId: "film-1" };
    const decision = runStartDecision(current, {});
    expect(decision.next.videoAttempts).toEqual({});
    expect(decision.next.videoFilmId).toBe("film-1");
  });

  it("置 running、清审批停点与错误、保留引擎进度，并记录调用来源", () => {
    const current = {
      ...run("failed"),
      approvalMode: "stage" as const,
      autoReview: true,
      goal: "旧目标",
      imageWorkflowId: "wf-img",
      source: "ui" as const,
      videoWorkflowId: "wf-vid",
    };
    const decision = runStartDecision(
      current,
      { approvalMode: "auto", autoReview: false, goal: "新目标", source: "mcp" },
      "ui",
    );
    expect(decision.next.status).toBe("running");
    expect(decision.next.approvalMode).toBe("auto");
    expect(decision.next.autoReview).toBe(false);
    expect(decision.next.goal).toBe("新目标");
    expect(decision.next.source).toBe("mcp");
    expect(decision.next.error).toBe(null);
    expect(decision.next.awaitingStage).toBe(null);
    // 未给的字段沿用当前值；引擎进度字段原样保留。
    expect(decision.next.imageWorkflowId).toBe("wf-img");
    expect(decision.next.videoWorkflowId).toBe("wf-vid");
    expect(decision.next.log).toEqual(current.log);
    expect(decision.next.stage).toBe(current.stage);
  });

  it("start 接受花费上限与单价，初始化记账起点并清空片段决定/合成前确认", () => {
    const current = {
      ...run("failed"),
      clipDecisions: { a: { decision: "approved" as const, reason: "" } },
      composeApproved: true,
    };
    const decision = runStartDecision(current, {
      budgetCap: 100,
      budgetUnit: "money",
      estimatedCost: 80,
      unitPrices: { apiPerCall: 0.5, gpuPerSecond: 0.1 },
    });
    expect(decision.next.clipDecisions).toEqual({});
    expect(decision.next.composeApproved).toBe(false);
    expect(decision.next.spend).toMatchObject({
      cap: 100,
      estimatedCost: 80,
      prices: { apiPerCall: 0.5, gpuPerSecond: 0.1 },
      unit: "money",
    });
    expect(decision.next.spend.startedAt).not.toBe("");
  });
});
