// 视频质检实测内核纯函数：dHash 汉明距离 / 帧间闪烁分 / 读不到文件时不冒充量到。
import { describe, expect, it } from "vitest";

import {
  computeFlickerScore,
  dHashBits,
  expectedDurationOfShot,
  hasAudioPlanOf,
  hammingDistance,
  measureVideoQc,
} from "./video-qc-measure";

function grayFrame(value: number, size = 9 * 8): Uint8Array {
  return new Uint8Array(size).fill(value);
}

describe("video-qc-measure", () => {
  it("dHash 相同帧距离为 0，单像素变化只翻一位", () => {
    const base = grayFrame(0);
    const changed = grayFrame(0);
    changed[1] = 1;
    const baseHash = dHashBits(base);
    expect(hammingDistance(baseHash, baseHash)).toBe(0);
    expect(hammingDistance(baseHash, dHashBits(changed))).toBe(1);
  });

  it("帧间差分闪烁分：全同帧 0，全黑白交替 1，单帧无法计算", () => {
    const empty = grayFrame(0, 32 * 18);
    const bright = grayFrame(255, 32 * 18);
    expect(computeFlickerScore([empty])).toBeUndefined();
    expect(computeFlickerScore([empty, empty])).toBe(0);
    expect(computeFlickerScore([empty, bright, empty])).toBe(1);
  });

  it("本地文件不存在时只回填已知字段，不伪造时长 / 闪烁读数", async () => {
    const reading = await measureVideoQc({
      clipUrl: "/api/generated/not-exist-7624.mp4",
      expectedSec: 4,
      hasAudioPlan: true,
      imageUrl: "/api/generated/not-exist-7624.png",
    });
    expect(reading).toEqual({ expectedSec: 4, hasAudio: true, hasClip: true });
    expect(reading.durationSec).toBeUndefined();
    expect(reading.flickerScore).toBeUndefined();
    expect(reading.firstFrameHammingDistance).toBeUndefined();
  });

  it("从镜头记录读取计划时长与对白 / 音轨判据", () => {
    expect(expectedDurationOfShot({ duration: 4 })).toBe(4);
    expect(expectedDurationOfShot({ duration: "4" })).toBeUndefined();
    expect(hasAudioPlanOf({ dialogue: "你好" })).toBe(true);
    expect(hasAudioPlanOf({ audioUrl: "/a.wav" })).toBe(true);
    expect(hasAudioPlanOf({})).toBe(false);
  });
});
