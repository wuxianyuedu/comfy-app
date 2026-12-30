// run 视频阶段质检执行器：写回实测读数 + 视觉评审，失败不冒充通过。
import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_PRODUCTION_RUN, type ProductionRun } from "~/lib/production/run-types";
import { isRecord } from "~/lib/is-record";

const mocks = vi.hoisted(() => ({
  filmRepository: { findById: vi.fn() },
  filmShotRepository: { listByFilm: vi.fn() },
  productionRepository: {
    getForUser: vi.fn(),
    patchContent:
      vi.fn<
        (
          userId: string,
          projectId: string,
          patch: { shots: Array<Record<string, unknown>> },
        ) => Promise<void>
      >(),
  },
  measureVideoQc: vi.fn(),
  scoreShotVideo: vi.fn(),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

vi.mock("~/lib/core/repository", () => ({
  filmRepository: mocks.filmRepository,
  filmShotRepository: mocks.filmShotRepository,
}));
vi.mock("~/lib/core/repository-production", () => ({
  productionRepository: mocks.productionRepository,
}));
vi.mock("~/lib/core/logger", () => ({ logger: mocks.logger }));
vi.mock("~/lib/production/content-write-lock", () => ({
  withProductionContentLock: async (_projectId: string, fn: () => Promise<void>) => {
    await fn();
  },
}));
vi.mock("~/server/film/video-qc-measure", () => ({
  expectedDurationOfShot: () => 4,
  hasAudioPlanOf: () => false,
  measureVideoQc: mocks.measureVideoQc,
}));
vi.mock("./review-video", () => ({ scoreShotVideo: mocks.scoreShotVideo }));

import { execReviewVideos } from "./run-video-review";

const VIEW = {
  characterCount: 0,
  characters: [],
  filmRendered: false,
  hasScript: true,
  scriptDigest: "",
  shots: [{ id: "a", rev: 1, hasImage: true, hasClip: false }],
};

const ROW = {
  id: "p1",
  type: "short_video",
  title: "T",
  tone: "",
  logline: "",
  scriptMarkdown: "",
  scenes: [],
  characters: [],
  shots: [{ id: "a", rev: 1, duration: 4, imageUrl: "/api/generated/a.png", prompt: "推镜头" }],
};

const RUN: ProductionRun = {
  ...DEFAULT_PRODUCTION_RUN,
  status: "running",
  videoFilmId: "film-1",
  videoShotRev: { a: 1 },
  clipDecisions: { a: { decision: "pending", reason: "" } },
};

function measured(): Record<string, unknown> {
  return {
    durationSec: 4,
    expectedSec: 4,
    firstFrameHammingDistance: 3,
    firstFrameHashMatches: true,
    flickerScore: 0.02,
    hasAudio: false,
    hasClip: true,
    measuredAt: "2026-12-29T00:00:00.000Z",
    sampledFrames: 8,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.filmRepository.findById.mockResolvedValue({ id: "film-1", status: "GENERATING" });
  mocks.filmShotRepository.listByFilm.mockResolvedValue([
    { id: "fs1", shotId: "a", status: "SUCCEEDED", videoPath: "/api/generated/clip-a.mp4" },
  ]);
  mocks.productionRepository.getForUser.mockResolvedValue(ROW);
  mocks.productionRepository.patchContent.mockResolvedValue(undefined);
  mocks.measureVideoQc.mockResolvedValue(measured());
  mocks.scoreShotVideo.mockResolvedValue({
    pass: true,
    issues: [],
    suggestion: "",
    scoredAt: "2026-12-29T00:00:00.000Z",
    scores: {
      characterConsistency: { score: 5, note: "一致" },
      faceIntegrity: { score: 5, note: "完整" },
      hands: { score: 5, note: "自然" },
      promptAlignment: { score: 5, note: "对齐" },
    },
  });
});

describe("execReviewVideos", () => {
  it("实测读数 + 视觉评审合并写回 videoQC / videoReview，并回写 clipUrl", async () => {
    const res = await execReviewVideos("u1", "p1", RUN, VIEW, ["a"]);

    expect(res.ok).toBe(true);
    expect(res.run?.videoReviewedRev).toEqual({ a: 1 });
    expect(res.summary).toContain("通过 1");
    expect(mocks.measureVideoQc).toHaveBeenCalledWith(
      expect.objectContaining({
        clipUrl: "/api/generated/clip-a.mp4",
        expectedSec: 4,
        hasAudioPlan: false,
        imageUrl: "/api/generated/a.png",
      }),
    );
    const patch = mocks.productionRepository.patchContent.mock.calls[0]?.[2];
    const shot = patch?.shots[0] ?? {};
    expect(shot["clipUrl"]).toBe("/api/generated/clip-a.mp4");
    expect(shot["clipStatus"]).toBe("done");
    expect(shot["videoQC"]).toMatchObject({
      durationSec: 4,
      firstFrameHammingDistance: 3,
      firstFrameHashMatches: true,
      flickerScore: 0.02,
      identityScore: 1,
      reviewPass: true,
      sampledFrames: 8,
    });
    expect(shot["videoReview"]).toMatchObject({ pass: true });
  });

  it("视觉评审失败：仍写实测读数、不把整轮判失败，摘要点名视觉评审失败", async () => {
    mocks.scoreShotVideo.mockRejectedValueOnce(new Error("视觉模型不可用"));
    const res = await execReviewVideos("u1", "p1", RUN, VIEW, ["a"]);

    expect(res.ok).toBe(true);
    expect(res.summary).toContain("视觉评审失败");
    const patch = mocks.productionRepository.patchContent.mock.calls[0]?.[2];
    const shot = patch?.shots[0] ?? {};
    const qcValue = shot["videoQC"];
    expect(isRecord(qcValue)).toBe(true);
    const qc = isRecord(qcValue) ? qcValue : {};
    expect(qc["durationSec"]).toBe(4);
    expect(qc["flickerScore"]).toBe(0.02);
    expect(qc["reviewPass"]).toBeUndefined();
    expect(shot["videoReview"]).toBeUndefined();
  });

  it("缺少已完成片段 / 影片不存在给可行动错误", async () => {
    mocks.filmShotRepository.listByFilm.mockResolvedValueOnce([
      { id: "fs1", shotId: "a", status: "FAILED", videoPath: null },
    ]);
    const missingClip = await execReviewVideos("u1", "p1", RUN, VIEW, ["a"]);
    expect(missingClip.ok).toBe(false);
    expect(missingClip.error).toContain("没有已完成的片段");

    mocks.filmRepository.findById.mockResolvedValueOnce(null);
    const missingFilm = await execReviewVideos("u1", "p1", RUN, VIEW, ["a"]);
    expect(missingFilm.ok).toBe(false);
    expect(missingFilm.error).toContain("影片不存在");
  });
});
