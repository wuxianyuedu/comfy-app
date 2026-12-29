/**
 * 生视频质检（ISSUE #5504）：可量化项按阈值判，缺读数落「没量到」不冒充通过；
 * 失败项进返修队列，只有人放行才进成片合成。判据纯函数，CLI / 视图共用。
 */
import { describe, expect, it } from "vitest";

import {
  evaluateVideoQc,
  hasQcFailure,
  reworkQueue,
  type VideoQcReading,
} from "~/lib/workshop/video-qc";

const reading = (over: Partial<VideoQcReading> = {}): VideoQcReading => ({
  durationSec: 3,
  expectedSec: 3,
  hasAudio: false,
  hasClip: true,
  ...over,
});

describe("视频质检阈值", () => {
  it("时长偏差、首帧、身份、闪烁、畸变、运动符合度逐项判", () => {
    const report = evaluateVideoQc(
      reading({
        firstFrameHashMatches: false,
        identityScore: 0.4,
        flickerScore: 0.8,
        distortionScore: 0.7,
        motionAlignment: 0.3,
      }),
    );
    expect(report.items.map((item) => item.code)).toEqual([
      "FIRST_FRAME_MISMATCH",
      "IDENTITY_DRIFT",
      "FLICKER",
      "DISTORTION",
      "MOTION_MISMATCH",
    ]);
    // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型已收窄为单一分支，保留字面量比较
    expect(report.items.every((item) => item.level === "error")).toBe(true);
    expect(hasQcFailure(report)).toBe(true);
  });

  it("全达标时报告为空，可进合成", () => {
    const report = evaluateVideoQc(
      reading({
        firstFrameHashMatches: true,
        identityScore: 0.95,
        flickerScore: 0.05,
        distortionScore: 0.02,
        motionAlignment: 0.9,
      }),
    );
    expect(report.items).toEqual([]);
    expect(hasQcFailure(report)).toBe(false);
  });

  it("缺读数 / 没出片段落「没量到」，不判通过也不判失败", () => {
    const report = evaluateVideoQc({ hasClip: false });
    expect(report.unmeasured.length).toBeGreaterThan(0);
    expect(report.items).toEqual([]);
    expect(hasQcFailure(report)).toBe(false);
  });

  it("视觉评审判定 pass=false 落 REVIEW_FAILED，不被缺分数漏掉", () => {
    const report = evaluateVideoQc(
      reading({
        firstFrameHashMatches: true,
        identityScore: 0.95,
        flickerScore: 0.05,
        distortionScore: 0.02,
        motionAlignment: 0.9,
        reviewPass: false,
        reviewIssues: ["手部多指"],
      }),
    );
    expect(report.items.map((item) => item.code)).toContain("REVIEW_FAILED");
    expect(report.items.find((item) => item.code === "REVIEW_FAILED")?.detail).toContain(
      "手部多指",
    );
    expect(hasQcFailure(report)).toBe(true);
  });

  it("带对白镜头才判口型：低分失败 / 缺读数没量到 / 无对白不要求（ISSUE #6262）", () => {
    const low = evaluateVideoQc(
      reading({
        hasAudio: true,
        firstFrameHashMatches: true,
        identityScore: 0.95,
        flickerScore: 0.05,
        distortionScore: 0.02,
        motionAlignment: 0.9,
        lipSyncScore: 0.4,
      }),
    );
    expect(low.items.map((item) => item.code)).toContain("LIP_SYNC_MISMATCH");
    expect(hasQcFailure(low)).toBe(true);

    const missing = evaluateVideoQc(reading({ hasAudio: true }));
    expect(missing.unmeasured).toContain("口型与对白");

    const noAudio = evaluateVideoQc(
      reading({
        firstFrameHashMatches: true,
        identityScore: 0.95,
        flickerScore: 0.05,
        distortionScore: 0.02,
        motionAlignment: 0.9,
      }),
    );
    expect(noAudio.items.map((item) => item.code)).not.toContain("LIP_SYNC_MISMATCH");
    expect(noAudio.unmeasured).not.toContain("口型与对白");
  });
});

describe("返修队列", () => {
  it("按镜头收集失败项，没量到也单列提示，不混成通过", () => {
    const rows = [
      {
        id: "a",
        reading: reading({ firstFrameHashMatches: false }),
      },
      {
        id: "b",
        reading: reading({
          distortionScore: 0.02,
          firstFrameHashMatches: true,
          flickerScore: 0.02,
          identityScore: 0.95,
          motionAlignment: 0.95,
        }),
      },
      { id: "c", reading: { hasClip: false } },
    ];
    const queue = reworkQueue(rows);
    expect(queue.failed.map((item) => item.shotId)).toEqual(["a"]);
    expect(queue.unmeasured).toEqual(["c"]);
    expect(queue.passed).toEqual(["b"]);
  });
});
