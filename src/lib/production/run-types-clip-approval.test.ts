// 片段级审批与合成前停点的纯规划判据（从 run-types.test.ts 拆出，守住文件行数棘轮）。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRODUCTION_RUN,
  planNextRunAction,
  type ProductionRun,
  type ProductionRunView,
} from "./run-types";

function run(over: Partial<ProductionRun> = {}): ProductionRun {
  return { ...DEFAULT_PRODUCTION_RUN, ...over };
}
function view(over: Partial<ProductionRunView> = {}): ProductionRunView {
  return {
    hasScript: true,
    scriptDigest: "",
    characterCount: 1,
    characters: [],
    shots: [],
    filmRendered: false,
    ...over,
  };
}

describe("片段级审批与合成前停点", () => {
  const videoDoneView = view({
    hasScript: true,
    characterCount: 1,
    shots: [
      { id: "a", rev: 1, hasImage: true, hasClip: true },
      { id: "b", rev: 1, hasImage: true, hasClip: true },
      { id: "c", rev: 1, hasImage: true, hasClip: true },
    ],
  });
  const videoDoneRun = (over: Partial<ProductionRun> = {}) =>
    run({
      approvalMode: "stage",
      status: "running",
      videoShotRev: { a: 1, b: 1, c: 1 },
      ...over,
    });

  it("进入片段审批：有 pending 时停在 video，三镜全批后停在合成前 render", () => {
    expect(
      planNextRunAction(
        videoDoneView,
        videoDoneRun({
          clipDecisions: {
            a: { decision: "approved", reason: "" },
            b: { decision: "pending", reason: "" },
            c: { decision: "approved", reason: "" },
          },
        }),
      ),
    ).toMatchObject({ kind: "await_approval", stage: "video" });

    expect(
      planNextRunAction(
        videoDoneView,
        videoDoneRun({
          clipDecisions: {
            a: { decision: "approved", reason: "" },
            b: { decision: "approved", reason: "" },
            c: { decision: "approved", reason: "" },
          },
        }),
      ),
    ).toMatchObject({ kind: "await_approval", stage: "render" });
  });

  it("全部片段通过且合成前已确认 → render_film", () => {
    expect(
      planNextRunAction(
        videoDoneView,
        videoDoneRun({
          clipDecisions: {
            a: { decision: "approved", reason: "" },
            b: { decision: "approved", reason: "" },
            c: { decision: "approved", reason: "" },
          },
          composeApproved: true,
        }),
      ),
    ).toEqual({ kind: "render_film" });
  });

  it("有驳回 → 只把被驳回的那一镜交回 render_videos", () => {
    expect(
      planNextRunAction(
        videoDoneView,
        videoDoneRun({
          clipDecisions: {
            a: { decision: "approved", reason: "" },
            b: { decision: "rejected", reason: "手部变形" },
            c: { decision: "approved", reason: "" },
          },
        }),
      ),
    ).toEqual({ kind: "render_videos", shotIds: ["b"] });
  });

  it("全自动档跳过人工片段审批与合成前停点；被驳回仍只重出那一镜", () => {
    expect(
      planNextRunAction(
        videoDoneView,
        videoDoneRun({
          approvalMode: "auto",
          clipDecisions: {
            a: { decision: "pending", reason: "" },
            b: { decision: "pending", reason: "" },
            c: { decision: "pending", reason: "" },
          },
        }),
      ),
    ).toEqual({ kind: "render_film" });
    expect(
      planNextRunAction(
        videoDoneView,
        videoDoneRun({
          approvalMode: "auto",
          clipDecisions: {
            a: { decision: "approved", reason: "" },
            b: { decision: "rejected", reason: "手部变形" },
            c: { decision: "approved", reason: "" },
          },
        }),
      ),
    ).toEqual({ kind: "render_videos", shotIds: ["b"] });
  });
});
