// 逐镜视频重试计数在 run 上的归一与收口（独立小文件，避免撑大存量 run-types.test）。
import { describe, expect, it } from "vitest";

import {
  DEFAULT_PRODUCTION_RUN,
  markActionProcessed,
  normalizeProductionRun,
  type ProductionRun,
  type ProductionRunView,
} from "./run-types";

function run(over: Partial<ProductionRun> = {}): ProductionRun {
  return { ...DEFAULT_PRODUCTION_RUN, videoShotRev: { a: 1 }, ...over };
}

function view(over: Partial<ProductionRunView> = {}): ProductionRunView {
  return {
    hasScript: true,
    scriptDigest: "",
    characterCount: 1,
    characters: [],
    shots: [
      { id: "a", rev: 2, hasImage: true, hasClip: true },
      { id: "b", rev: 1, hasImage: true, hasClip: true },
    ],
    filmRendered: false,
    ...over,
  };
}

describe("videoAttempts", () => {
  it("normalizeProductionRun 解析并保留非负整数次数，非法项忽略", () => {
    expect(normalizeProductionRun(null).videoAttempts).toEqual({});
    expect(
      normalizeProductionRun({ videoAttempts: { a: 2, b: 1, c: 0, d: "x", e: Number.NaN } })
        .videoAttempts,
    ).toEqual({ a: 2, b: 1, c: 0 });
  });

  it("markActionProcessed 只清掉已收口镜头的重试次数", () => {
    const next = markActionProcessed(run({ videoAttempts: { a: 2, b: 3 } }), view(), {
      kind: "render_videos",
      shotIds: ["a"],
    });
    expect(next.videoShotRev).toEqual({ a: 2 });
    expect(next.videoAttempts).toEqual({ b: 3 });
  });
});
