import { describe, expect, it } from "vitest";

import { decideVideoRetry, type VideoRetryShot } from "./run-video-retry";

const shot = (over: Partial<VideoRetryShot> & { id: string }): VideoRetryShot => ({
  order: 0,
  params: {},
  shotId: over.id,
  status: "SUCCEEDED",
  ...over,
});

const threeShots = (failedParams: Record<string, unknown>): Array<VideoRetryShot> => [
  shot({ id: "a", order: 0 }),
  shot({ id: "b", order: 1, params: failedParams, status: "FAILED" }),
  shot({ id: "c", order: 2 }),
];

describe("decideVideoRetry", () => {
  it("没有失败镜头返回 null", () => {
    const shots = [shot({ id: "a", order: 0 }), shot({ id: "b", order: 1 })];
    expect(decideVideoRetry(shots, { b: 1 })).toBeNull();
  });

  it("首次失败：只给失败镜头 +1，按指数退避等 2s，摘要点出第 2 镜与第 2/3 次", () => {
    const decision = decideVideoRetry(threeShots({ videoError: "显存不足" }), { a: 1, b: 1, c: 1 });
    expect(decision?.kind).toBe("retry");
    if (decision?.kind !== "retry") {
      throw new Error("首败应进入重试");
    }
    expect(decision.delayMs).toBe(2000);
    expect(decision.nextAttempts).toEqual({ a: 1, b: 2, c: 1 });
    expect(decision.summary).toContain("镜头 2：显存不足");
    expect(decision.summary).toContain("已自动重试并只重跑失败镜头");
    expect(decision.summary).toContain("第 2/3 次尝试");
    expect(decision.summary).toContain("退避 2000ms");
  });

  it("第二次失败：退避翻倍到 4s，次数推进到 3", () => {
    const decision = decideVideoRetry(threeShots({ videoError: "超时" }), { b: 2 });
    expect(decision).toMatchObject({ kind: "retry", delayMs: 4000, nextAttempts: { b: 3 } });
  });

  it("已用满 3 次：判失败，写明连续 3 次与不会自动重试", () => {
    const decision = decideVideoRetry(threeShots({ videoError: "超时" }), { b: 3 });
    expect(decision?.kind).toBe("fail");
    const error = decision?.kind === "fail" ? decision.error : "";
    expect(error).toContain("镜头 2 视频生成失败：超时");
    expect(error).toContain("连续 3 次生成失败");
    expect(error).toContain("不会自动重试");
    expect(error).toContain("已保留影片与已成功镜头");
  });

  it("前置条件错误：一次就判失败，不进入重试", () => {
    const decision = decideVideoRetry(
      threeShots({ videoError: "工作流不存在：wf-9", videoNonRetryable: true }),
      { b: 1 },
    );
    expect(decision?.kind).toBe("fail");
    const error = decision?.kind === "fail" ? decision.error : "";
    expect(error).toContain("工作流不存在：wf-9");
    expect(error).toContain("前置条件错误，不会自动重试");
  });

  it("显式重新启动 run（次数表无记录）：忽略旧标记，重新提交且不等待", () => {
    const decision = decideVideoRetry(
      threeShots({ videoError: "工作流不存在：wf-9", videoNonRetryable: true }),
      {},
    );
    expect(decision).toMatchObject({ kind: "retry", delayMs: 0, nextAttempts: { b: 1 } });
    const summary = decision?.kind === "retry" ? decision.summary : "";
    expect(summary).toContain("已重新提交并只重跑失败镜头");
    expect(summary).toContain("第 1/3 次尝试");
  });

  it("多镜同时失败：按最慢的退避等待，摘要列出每一镜", () => {
    const shots = [
      shot({ id: "a", order: 0, params: { videoError: "超时" }, status: "FAILED" }),
      shot({ id: "b", order: 1, params: { videoError: "显存不足" }, status: "FAILED" }),
      shot({ id: "c", order: 2 }),
    ];
    const decision = decideVideoRetry(shots, { a: 2, b: 1 });
    expect(decision).toMatchObject({
      kind: "retry",
      delayMs: 4000,
      nextAttempts: { a: 3, b: 2 },
    });
    const summary = decision?.kind === "retry" ? decision.summary : "";
    expect(summary).toContain("镜头 1：超时");
    expect(summary).toContain("镜头 2：显存不足");
    expect(summary).toContain("第 3/3 次尝试");
  });

  it("失败原因缺记录时写「原因未记录」而不是空串", () => {
    const decision = decideVideoRetry(threeShots({}), { b: 1 });
    expect(decision?.kind === "retry" ? decision.summary : "").toContain("镜头 2：原因未记录");
  });
});

describe("decideVideoRetry · TIMEOUT 镜头", () => {
  const timeoutShots = (attempts: Record<string, number>) =>
    decideVideoRetry(
      [
        shot({ id: "a", order: 0 }),
        shot({
          id: "b",
          order: 1,
          params: { videoError: "生成超时", videoNonRetryable: false },
          status: "TIMEOUT",
        }),
        shot({ id: "c", order: 2 }),
      ],
      attempts,
    );

  it("局中重试摘要写「部分超时」并列出超时原因", () => {
    const decision = timeoutShots({ a: 1, b: 1, c: 1 });
    expect(decision?.kind).toBe("retry");
    const summary = decision?.kind === "retry" ? decision.summary : "";
    expect(summary).toContain("逐镜视频部分超时");
    expect(summary).toContain("镜头 2：生成超时");
    expect(summary).toContain("只重跑失败或超时镜头");
  });

  it("次数用尽判失败时写「视频生成超时」", () => {
    const decision = timeoutShots({ b: 3 });
    expect(decision?.kind).toBe("fail");
    const error = decision?.kind === "fail" ? decision.error : "";
    expect(error).toContain("镜头 2 视频生成超时：生成超时");
    expect(error).toContain("不会自动重试");
  });
});
