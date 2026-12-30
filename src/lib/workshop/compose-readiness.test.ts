import { describe, expect, it } from "vitest";
import {
  composePlanReadinessError,
  formatMissingShotsMessage,
  missingClipReason,
  NO_COMPOSE_SHOTS_ERROR,
} from "./compose-readiness";

const segment = (
  overrides: Partial<{ clipUrl: string | null; order: number; shotId: string }> = {},
) => ({
  clipUrl: "/api/generated/clips/s1.mp4",
  order: 1,
  shotId: "s1",
  ...overrides,
});

describe("工坊成片合成就绪判据", () => {
  it("零镜头直接报错，与是否要求片段无关", () => {
    expect(composePlanReadinessError({ segments: [] })).toEqual({
      error: NO_COMPOSE_SHOTS_ERROR,
      missingShots: [],
    });
    expect(composePlanReadinessError({ segments: [] }, { requireClips: false })?.error).toBe(
      NO_COMPOSE_SHOTS_ERROR,
    );
  });

  it("片段引用为空白或 task: 时视为结构缺镜并带镜号原因", () => {
    expect(missingClipReason(null)).toContain("没有视频片段");
    expect(missingClipReason("  ")).toContain("没有视频片段");
    expect(missingClipReason("task:t1")).toContain("视频任务尚未完成（task:t1）");
    expect(missingClipReason("/api/generated/clips/s1.mp4")).toBeNull();
  });

  it("strict 缺镜报错列出镜号与原因；不要求片段时只判零镜头", () => {
    const plan = { segments: [segment(), segment({ clipUrl: "task:t2", order: 2, shotId: "s2" })] };
    const error = composePlanReadinessError(plan);
    expect(error?.error).toContain("第 2 镜（s2）：视频任务尚未完成（task:t2）");
    expect(error?.missingShots).toEqual([
      { order: 2, reason: "视频任务尚未完成（task:t2）", shotId: "s2" },
    ]);
    expect(composePlanReadinessError(plan, { requireClips: false })).toBeNull();
  });

  it("所有镜头片段引用完整时通过预检", () => {
    expect(composePlanReadinessError({ segments: [segment()] })).toBeNull();
    expect(
      formatMissingShotsMessage([{ order: 1, reason: "没有视频片段", shotId: "s1" }]),
    ).toContain("第 1 镜（s1）：没有视频片段");
  });
});
