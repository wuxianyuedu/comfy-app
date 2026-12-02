/**
 * Animatic 预览序列（ISSUE #5508 / G-ANIMATIC / #5486）：预览帧序列、总时长与临时音频
 * 挂接清单的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { animaticOverlayCues, animaticPlaybackFrames, animaticTotalDurationSec } from "./animatic";
import type { AnimaticFrame, AnimaticShotInput } from "./animatic";

function makeShot(patch: Partial<AnimaticShotInput> = {}): AnimaticShotInput {
  const shot: AnimaticShotInput = {
    id: "shot-1",
  };
  if (patch.id !== undefined) {
    shot.id = patch.id;
  }
  if (patch.previewUrl !== undefined) {
    shot.previewUrl = patch.previewUrl;
  }
  if (patch.duration !== undefined) {
    shot.duration = patch.duration;
  }
  if (patch.dialogue !== undefined) {
    shot.dialogue = patch.dialogue;
  }
  if (patch.audioUrl !== undefined) {
    shot.audioUrl = patch.audioUrl;
  }
  if (patch.transition !== undefined) {
    shot.transition = patch.transition;
  }
  return shot;
}

describe("animaticPlaybackFrames", () => {
  it("按顺序把可用镜头归一成预览帧；缺预览 / 缺时长镜头跳过并给原因", () => {
    const plan = animaticPlaybackFrames([
      makeShot({ id: "shot-1", previewUrl: "http://cdn/s1.png", duration: 2 }),
      makeShot({ id: "shot-2", duration: 3 }),
      makeShot({ id: "shot-3", previewUrl: "http://cdn/s3.png", duration: 0 }),
    ]);

    expect(plan.frames).toHaveLength(1);
    expect(plan.frames[0]).toEqual({
      durationSec: 2,
      id: "shot-1",
      previewUrl: "http://cdn/s1.png",
    });
    expect(plan.skipped).toEqual([
      { id: "shot-2", reason: "missing-preview" },
      { id: "shot-3", reason: "invalid-duration" },
    ]);
  });

  it("无可播放镜头时 frames 为空、skipped 全记录", () => {
    const plan = animaticPlaybackFrames([makeShot({ duration: 2 })]);
    expect(plan.frames).toEqual([]);
    expect(plan.skipped).toEqual([{ id: "shot-1", reason: "missing-preview" }]);
  });

  it("frame 回填 transition；末镜 / 无转场为缺省", () => {
    const withTransition = animaticPlaybackFrames([
      makeShot({ id: "shot-1", previewUrl: "http://cdn/s1.png", duration: 2, transition: "cut" }),
    ]);
    expect(withTransition.frames[0]?.transition).toBe("cut");

    const withoutTransition = animaticPlaybackFrames([
      makeShot({ id: "shot-1", previewUrl: "http://cdn/s1.png", duration: 2 }),
    ]);
    expect(withoutTransition.frames[0]?.transition).toBeUndefined();
  });
});

describe("animaticTotalDurationSec", () => {
  it("汇总帧时长之和", () => {
    const frames: Array<AnimaticFrame> = [
      { durationSec: 2, id: "shot-1", previewUrl: "http://cdn/s1.png" },
      { durationSec: 3, id: "shot-2", previewUrl: "http://cdn/s2.png" },
    ];
    expect(animaticTotalDurationSec(frames)).toBe(5);
    expect(animaticTotalDurationSec([])).toBe(0);
  });
});

describe("animaticOverlayCues", () => {
  it("带 dialogue / audioUrl 的镜头生成覆盖节拍；无覆盖的跳过", () => {
    const cues = animaticOverlayCues([
      makeShot({ id: "shot-1", dialogue: "雨，停。" }),
      makeShot({ id: "shot-2", audioUrl: "http://cdn/bgm.mp3" }),
      makeShot({ id: "shot-3" }),
    ]);
    expect(cues).toEqual([
      { dialogue: "雨，停。", shotId: "shot-1" },
      { audioUrl: "http://cdn/bgm.mp3", shotId: "shot-2" },
    ]);
  });

  it("dialogue 空白串不算覆盖", () => {
    const cues = animaticOverlayCues([makeShot({ id: "shot-1", dialogue: "   " })]);
    expect(cues).toEqual([]);
  });
});
