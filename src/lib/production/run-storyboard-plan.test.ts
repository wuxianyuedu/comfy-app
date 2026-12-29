// 出图前文本评审阶段规划与 run 字段归一单测。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRODUCTION_RUN,
  normalizeProductionRun,
  planNextRunAction,
  type ProductionRun,
  type ProductionRunView,
} from "./run-types";

function run(over: Partial<ProductionRun> = {}): ProductionRun {
  return { ...DEFAULT_PRODUCTION_RUN, videoShotRev: { a: 1 }, ...over };
}

function view(over: Partial<ProductionRunView> = {}): ProductionRunView {
  return {
    hasScript: false,
    scriptDigest: "",
    characterCount: 0,
    characters: [],
    shots: [],
    filmRendered: false,
    ...over,
  };
}

describe("planNextRunAction · 出图前文本评审", () => {
  it("分镜拆完后、生图之前先 review_storyboard（autoReview 开）", () => {
    const fresh = [{ id: "a", rev: 0, hasImage: false, hasClip: false }];
    expect(
      planNextRunAction(
        view({ hasScript: true, characterCount: 1, shots: fresh }),
        run({ status: "running", autoReview: true }),
      ),
    ).toEqual({ kind: "review_storyboard", shotIds: ["a"] });
    expect(
      planNextRunAction(
        view({ hasScript: true, characterCount: 1, shots: fresh }),
        run({ status: "running", autoReview: true, storyboardReviewedRev: { a: 0 } }),
      ),
    ).toEqual({ kind: "render_images", shotIds: ["a"] });
    expect(
      planNextRunAction(
        view({ hasScript: true, characterCount: 1, shots: fresh }),
        run({ status: "running", autoReview: false }),
      ),
    ).toEqual({ kind: "render_images", shotIds: ["a"] });
  });

  it("待生图镜头先过出图前文本评审；收口后再 render_images", () => {
    const shots = [{ id: "a", rev: 1, hasImage: false, hasClip: false }];
    expect(
      planNextRunAction(
        view({ hasScript: true, characterCount: 1, shots }),
        run({ status: "running", autoReview: true, processedShotRev: { a: 0 } }),
      ),
    ).toEqual({ kind: "review_storyboard", shotIds: ["a"] });
    expect(
      planNextRunAction(
        view({ hasScript: true, characterCount: 1, shots }),
        run({
          status: "running",
          autoReview: true,
          processedShotRev: { a: 0 },
          storyboardReviewedRev: { a: 1 },
        }),
      ),
    ).toEqual({ kind: "render_images", shotIds: ["a"] });
  });

  it("出图前文本评审未结论 → 停在 storyboard 人工停点；人通过后放行生图", () => {
    const fresh = [{ id: "a", rev: 1, hasImage: false, hasClip: false }];
    const unreviewed = run({
      status: "running",
      autoReview: true,
      unreviewedShotIds: ["a"],
    });
    expect(
      planNextRunAction(view({ hasScript: true, characterCount: 1, shots: fresh }), unreviewed),
    ).toEqual({ kind: "await_approval", stage: "storyboard" });
    expect(
      planNextRunAction(
        view({
          hasScript: true,
          characterCount: 1,
          shots: [
            {
              id: "a",
              rev: 1,
              hasImage: false,
              hasClip: false,
              humanVerdict: { pass: true, note: "", at: "t", rev: 1 },
            },
          ],
        }),
        unreviewed,
      ),
    ).toEqual({ kind: "render_images", shotIds: ["a"] });
  });
});

describe("normalizeProductionRun · 出图前文本评审字段", () => {
  it("storyboardPassedRev / storyboardReviewedRev 只收有限数字，缺省为空", () => {
    const r = normalizeProductionRun({
      storyboardPassedRev: { a: 1, b: "x" },
      storyboardReviewedRev: { a: 3, b: Number.NaN },
    });
    expect(r.storyboardPassedRev).toEqual({ a: 1 });
    expect(r.storyboardReviewedRev).toEqual({ a: 3 });
    const empty = normalizeProductionRun({});
    expect(empty.storyboardPassedRev).toEqual({});
    expect(empty.storyboardReviewedRev).toEqual({});
  });
});
