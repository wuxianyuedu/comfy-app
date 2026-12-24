import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRODUCTION_RUN,
  markActionProcessed,
  normalizeProductionRun,
  planNextRunAction,
  type ProductionRun,
  type ProductionRunView,
} from "./run-types";

function view(over: Partial<ProductionRunView> = {}): ProductionRunView {
  return {
    hasScript: true,
    scriptDigest: "",
    characterCount: 1,
    characters: [],
    shots: [{ id: "a", rev: 1, hasImage: true, hasClip: false }],
    filmRendered: false,
    ...over,
  };
}

function run(over: Partial<ProductionRun> = {}): ProductionRun {
  return {
    ...DEFAULT_PRODUCTION_RUN,
    status: "running",
    autoReview: true,
    stage: "shots",
    processedShotRev: { a: 1 },
    scriptReviewDigest: "",
    storyboardScriptDigest: "",
    ...over,
  };
}

describe("评审未结论状态", () => {
  it("normalizeProductionRun 解析未评审 / 已改写镜头 id 并去重", () => {
    const normalized = normalizeProductionRun({
      unreviewedShotIds: ["a", "a", " ", 3],
      repromptedShotIds: ["b"],
    });
    expect(normalized.unreviewedShotIds).toEqual(["a"]);
    expect(normalized.repromptedShotIds).toEqual(["b"]);
  });

  it("normalizeProductionRun 解析角色评审字段并去重", () => {
    const normalized = normalizeProductionRun({
      unreviewedCharacterIds: ["c1", "c1", " ", 2],
      reviewedCharacterRev: { c1: 2, bad: "x" },
      failedPortraitReviewRev: { c1: 2 },
      portraitReviewAttempts: { c1: 1 },
      threeViewReviewAttempts: { c1: 3 },
    });
    expect(normalized.unreviewedCharacterIds).toEqual(["c1"]);
    expect(normalized.reviewedCharacterRev).toEqual({ c1: 2 });
    expect(normalized.failedPortraitReviewRev).toEqual({ c1: 2 });
    expect(normalized.portraitReviewAttempts).toEqual({ c1: 1 });
    expect(normalized.threeViewReviewAttempts).toEqual({ c1: 3 });
  });

  it("有未评审镜头时规划器停在人工停点（即使 auto），人通过可放行", () => {
    const unreviewed = run({ unreviewedShotIds: ["a"] });
    expect(planNextRunAction(view(), unreviewed)).toEqual({
      kind: "await_approval",
      stage: "shots",
    });
    const approved = view({
      shots: [
        {
          id: "a",
          rev: 1,
          hasImage: true,
          hasClip: false,
          humanVerdict: { pass: true, note: "", at: "t", rev: 1 },
        },
      ],
    });
    expect(planNextRunAction(approved, unreviewed)).not.toEqual({
      kind: "await_approval",
      stage: "shots",
    });
  });

  it("重出新图后清掉旧的未评审状态，下一轮重新评审", () => {
    const cleared = markActionProcessed(run({ unreviewedShotIds: ["a", "b"] }), view(), {
      kind: "render_images",
      shotIds: ["a"],
    });
    expect(cleared.unreviewedShotIds).toEqual(["b"]);
    expect(planNextRunAction(view(), cleared)).toEqual({
      kind: "review_shots",
      shotIds: ["a"],
    });
  });
});
