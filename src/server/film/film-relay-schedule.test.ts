// 接力链调度判据：只有来源镜已终态（或不存在）的 IDLE 镜头才可提交，前序在跑则等待。
import { describe, expect, it } from "vitest";

import { isRelayReadyIdle, type RelayScheduleShot } from "./film-relay-schedule";

function shot(over: Partial<RelayScheduleShot> & { id: string }): RelayScheduleShot {
  return {
    negative: null,
    order: 0,
    params: {},
    prompt: "镜头",
    shotId: over.id,
    status: "IDLE",
    taskId: null,
    ...over,
  };
}

describe("isRelayReadyIdle", () => {
  it("无接力来源的 IDLE 镜头直接可提交；非 IDLE 不提交", () => {
    expect(isRelayReadyIdle([shot({ id: "s1" })], shot({ id: "s1" }))).toBe(true);
    expect(
      isRelayReadyIdle(
        [shot({ id: "s1", status: "QUEUED" })],
        shot({ id: "s1", status: "QUEUED" }),
      ),
    ).toBe(false);
  });

  it("来源镜在 IDLE / QUEUED / RUNNING 时后续镜等待，终态后才可提交", () => {
    const target = shot({
      id: "s2",
      order: 1,
      params: { continuityFromShotId: "s1" },
    });
    for (const status of ["IDLE", "QUEUED", "RUNNING"]) {
      const source = shot({ id: "s1", status });
      expect(isRelayReadyIdle([source, target], target)).toBe(false);
    }
    for (const status of ["SUCCEEDED", "FAILED", "TIMEOUT"]) {
      const source = shot({ id: "s1", status });
      expect(isRelayReadyIdle([source, target], target)).toBe(true);
    }
  });

  it("来源镜不在同片镜头里时放行（让生成时回落并记录读数）", () => {
    const target = shot({ id: "s2", params: { tailFrameShotId: "missing" } });
    expect(isRelayReadyIdle([target], target)).toBe(true);
  });
});
