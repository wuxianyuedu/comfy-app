import { describe, expect, it } from "vitest";

import { runControlDecision } from "./run-control";
import {
  DEFAULT_PRODUCTION_RUN,
  markActionProcessed,
  planNextRunAction,
  type ProductionRun,
  type ProductionRunView,
} from "./run-types";

function view(shots: ProductionRunView["shots"]): ProductionRunView {
  return {
    characterCount: 1,
    characters: [{ hasPortrait: true, hasThreeView: true, id: "c1", rev: 0 }],
    filmRendered: false,
    hasScript: true,
    scriptDigest: "d",
    shots,
  };
}

function draftRun(over: Partial<ProductionRun> = {}): ProductionRun {
  return {
    ...DEFAULT_PRODUCTION_RUN,
    approvalMode: "auto",
    draftFirst: true,
    imageWorkflowId: "wf-img",
    status: "running",
    ...over,
  };
}

describe("低清草稿 → 批准 → 高清正式档", () => {
  it("草稿档先出全部镜头，草稿齐停在 shots 审批停点", () => {
    const scenes = view([
      { approved: true, hasClip: true, hasImage: false, id: "a", rev: 0 },
      { hasClip: true, hasImage: false, id: "b", rev: 0 },
    ]);
    const action = planNextRunAction(scenes, draftRun());
    expect(action).toEqual({ imageTier: "draft", kind: "render_images", shotIds: ["a", "b"] });

    const afterDraft = markActionProcessed(draftRun(), scenes, action);
    expect(afterDraft.draftShotRev).toEqual({ a: 0, b: 0 });
    expect(afterDraft.processedShotRev).toEqual({});
    expect(afterDraft.draftApproved).toBe(false);
    expect(planNextRunAction(scenes, afterDraft)).toEqual({
      kind: "await_approval",
      reason: "草稿档已全部生成，等待批准镜头后生成正式档",
      stage: "shots",
    });
  });

  it("approve 草稿停点置 draftApproved；正式档只对 approved===true 的镜头出图", () => {
    const scenes = view([
      { approved: true, hasClip: true, hasImage: false, id: "a", rev: 0 },
      { approved: false, hasClip: true, hasImage: false, id: "b", rev: 0 },
      { hasClip: true, hasImage: false, id: "c", rev: 0 },
    ]);
    const stopped = {
      ...draftRun({ awaitingReason: "草稿档已全部生成，等待批准镜头后生成正式档" }),
      awaitingStage: "shots" as const,
      draftShotRev: { a: 0, b: 0, c: 0 },
      status: "awaiting_approval" as const,
    };
    const approved = runControlDecision("approve", stopped);
    if (approved.noop) {
      throw new Error("草稿停点 approve 不应 noop");
    }
    expect(approved.next.draftApproved).toBe(true);
    expect(approved.next.status).toBe("running");
    expect(planNextRunAction(scenes, approved.next)).toEqual({
      imageTier: "final",
      kind: "render_images",
      shotIds: ["a"],
    });
  });

  it("正式档已完成且 rev 未变时不重出；改 rev 后重新出草稿并要求重新批准", () => {
    const scenes = view([{ approved: true, hasClip: true, hasImage: true, id: "a", rev: 2 }]);
    const run = draftRun({
      draftApproved: true,
      draftShotRev: { a: 2 },
      processedShotRev: { a: 2 },
      videoShotRev: { a: 2 },
    });
    expect(planNextRunAction({ ...scenes, filmRendered: true }, run)).toEqual({ kind: "done" });

    const stale = draftRun({
      draftApproved: true,
      draftShotRev: { a: 1 },
      processedShotRev: { a: 1 },
    });
    const action = planNextRunAction(scenes, stale);
    expect(action).toEqual({ imageTier: "draft", kind: "render_images", shotIds: ["a"] });
    const after = markActionProcessed(stale, scenes, action);
    expect(after.draftShotRev).toEqual({ a: 2 });
    expect(after.draftApproved).toBe(false);
  });
});
