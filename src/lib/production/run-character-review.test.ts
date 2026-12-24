// 角色评审规划：角色卡文本评审动作、资产视觉评审触发、失败后重做与有界停点。
import { describe, expect, it } from "vitest";

import { DEFAULT_PRODUCTION_RUN, planNextRunAction, type ProductionRunView } from "./run-types";
import type { CharacterRunView } from "./run-types-parts";
import type { ReviewVerdict } from "./review-types";

const verdict = (pass: boolean): ReviewVerdict => ({
  pass,
  issues: pass ? [] : ["不行"],
  suggestion: "",
  scoredAt: "t",
});

function viewOf(characters: Array<CharacterRunView>): ProductionRunView {
  return {
    characterCount: characters.length,
    characters,
    filmRendered: false,
    hasScript: true,
    scriptDigest: "",
    shots: [],
  };
}

/** 角色阶段已无动作的视图：后续阶段也收口到 done，便于断言「没有再触发角色动作」。 */
function finishedView(characters: Array<CharacterRunView>): ProductionRunView {
  return {
    ...viewOf(characters),
    filmRendered: true,
    shots: [
      {
        id: "s1",
        rev: 1,
        hasImage: true,
        hasClip: true,
        humanVerdict: { at: "t", note: "", pass: true, rev: 1 },
      },
    ],
  };
}

const runWith = (over: Partial<typeof DEFAULT_PRODUCTION_RUN> = {}) => ({
  ...DEFAULT_PRODUCTION_RUN,
  status: "running" as const,
  autoReview: true,
  scriptReviewDigest: "",
  ...over,
});

describe("planCharacterPhase · 角色卡文本评审", () => {
  it("有角色卡且未评审 → review_characters 动作（与镜头评审同形状）", () => {
    const view = viewOf([{ id: "c1", rev: 1, hasCard: true }]);
    expect(planNextRunAction(view, runWith())).toEqual({
      kind: "review_characters",
      characterIds: ["c1"],
    });
  });

  it("已按当前 rev 评审通过 / 人工通过 → 不重复评审", () => {
    const view = viewOf([
      { id: "c1", rev: 1, hasCard: true },
      {
        id: "c2",
        rev: 2,
        hasCard: true,
        humanVerdict: { at: "t", note: "", pass: true, rev: 2 },
      },
    ]);
    expect(
      planNextRunAction(
        finishedView(view.characters),
        runWith({ reviewedCharacterRev: { c1: 1, c2: 1 } }),
      ),
    ).toEqual({ kind: "done" });
  });

  it("评审未通过 → redo_character（aiReview）；次数耗尽 → await_approval character", () => {
    const view = viewOf([{ id: "c1", rev: 1, hasCard: true, review: verdict(false) }]);
    expect(planNextRunAction(view, runWith({ failedCharacterReviewRev: { c1: 1 } }))).toEqual({
      kind: "redo_character",
      characterId: "c1",
      mode: "rewrite",
      source: "aiReview",
    });
    expect(
      planNextRunAction(
        view,
        runWith({
          failedCharacterReviewRev: { c1: 1 },
          characterReviewAttempts: { c1: 2 },
        }),
      ),
    ).toEqual({ kind: "await_approval", stage: "character" });
  });

  it("评审失败（未得出结论）→ 停在人工停点，不冒充通过", () => {
    const view = viewOf([{ id: "c1", rev: 1, hasCard: true }]);
    expect(planNextRunAction(view, runWith({ unreviewedCharacterIds: ["c1"] }))).toEqual({
      kind: "await_approval",
      stage: "character",
    });
  });
});

describe("planCharacterPhase · 定妆照 / 三视图视觉评审", () => {
  const baseCharacter: CharacterRunView = {
    id: "c1",
    rev: 1,
    hasCard: true,
    hasPortrait: true,
    portraitReview: verdict(true),
  };
  const reviewedRun = (over: Partial<typeof DEFAULT_PRODUCTION_RUN> = {}) =>
    runWith({
      reviewedCharacterRev: { c1: 1 },
      characterRefsDone: true,
      imageWorkflowId: "wf-img",
      ...over,
    });

  it("已有定妆照但没有评审（旧 run 续跑）→ 触发 render_character_refs 补评审", () => {
    const view = viewOf([{ ...baseCharacter, portraitReview: undefined }]);
    expect(planNextRunAction(view, reviewedRun())).toEqual({ kind: "render_character_refs" });
  });

  it("定妆照评审未通过 → redo_character asset=portrait；耗尽 → 停人工", () => {
    const view = viewOf([
      {
        ...baseCharacter,
        hasThreeView: true,
        portraitReview: verdict(false),
        threeViewReview: verdict(true),
      },
    ]);
    expect(planNextRunAction(view, reviewedRun({ failedPortraitReviewRev: { c1: 1 } }))).toEqual({
      kind: "redo_character",
      characterId: "c1",
      mode: "rewrite",
      asset: "portrait",
      source: "aiReview",
    });
    expect(
      planNextRunAction(
        view,
        reviewedRun({
          failedPortraitReviewRev: { c1: 1 },
          portraitReviewAttempts: { c1: 2 },
        }),
      ),
    ).toEqual({ kind: "await_approval", stage: "character" });
  });

  it("三视图生成后无评审 → 触发三视图步骤；评审失败 → redo asset=threeView", () => {
    const withThreeView: CharacterRunView = {
      ...baseCharacter,
      hasThreeView: true,
      threeViewReview: undefined,
    };
    expect(
      planNextRunAction(viewOf([withThreeView]), reviewedRun({ characterThreeViewsDone: false })),
    ).toEqual({ kind: "render_character_three_views" });

    const failedView = viewOf([
      { ...baseCharacter, hasThreeView: true, threeViewReview: verdict(false) },
    ]);
    expect(
      planNextRunAction(
        viewOf(failedView.characters),
        reviewedRun({ characterThreeViewsDone: true, failedThreeViewReviewRev: { c1: 1 } }),
      ),
    ).toEqual({
      kind: "redo_character",
      characterId: "c1",
      mode: "rewrite",
      asset: "threeView",
      source: "aiReview",
    });
    expect(
      planNextRunAction(
        failedView,
        reviewedRun({
          characterThreeViewsDone: true,
          failedThreeViewReviewRev: { c1: 1 },
          threeViewReviewAttempts: { c1: 2 },
        }),
      ),
    ).toEqual({ kind: "await_approval", stage: "character" });
  });

  it("人工通过的旧角色不再因缺评审反复触发", () => {
    const view = viewOf([
      {
        id: "c1",
        rev: 1,
        hasCard: true,
        hasPortrait: true,
        humanVerdict: { at: "t", note: "", pass: true, rev: 1 },
      },
    ]);
    expect(planNextRunAction(finishedView(view.characters), reviewedRun())).toEqual({
      kind: "done",
    });
  });
});
