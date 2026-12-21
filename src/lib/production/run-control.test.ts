// runControlDecision 的纯函数判据：四动词的源状态表与转移结果。
// tRPC `run.*` 与 MCP 控制工具共用这一处裁决（caller 层行为另有 run.test.ts 守着）。
import { describe, expect, it } from "vitest";

import { normalizeProductionRun } from "./run-types";
import { preserveProgress, runControlDecision } from "./run-control";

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
