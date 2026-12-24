// 镜头有效时长（选段裁剪）纯函数契约：有选段取跨度、无选段回落整镜时长。
import { describe, expect, it } from "vitest";

import { MIN_SEGMENT_DURATION, effectiveShotDuration, shotTimingOf } from "./shot-timing";

const film = { fps: 16, framesPerShot: 48 };

describe("effectiveShotDuration", () => {
  it("有选段时取第一段跨度并给出偏移；忽略后续选段与脏项", () => {
    const shot = {
      duration: 5,
      params: {
        segments: [
          { end: 3.5, purpose: "开场", start: 1.5 },
          { end: 5, purpose: "备用", start: 0 },
        ],
      },
    };
    expect(effectiveShotDuration(shot, film)).toBe(2);
    expect(shotTimingOf(shot, film)).toMatchObject({ duration: 2, offset: 1.5 });
  });

  it("无选段时取整镜时长，缺失 / 非法时回落 framesPerShot / fps", () => {
    expect(effectiveShotDuration({ duration: 4, params: {} }, film)).toBe(4);
    expect(effectiveShotDuration({ duration: null, params: {} }, film)).toBe(3);
    expect(effectiveShotDuration({ duration: 0, params: null }, film)).toBe(3);
    expect(effectiveShotDuration({ params: {} }, { fps: 0, framesPerShot: 48 })).toBe(0);
  });

  it("成片 24 fps 时间轴下优先用镜头 params.fps（生成 16 fps）折算缺省时长", () => {
    const timeline = { fps: 24, framesPerShot: 49 };
    expect(effectiveShotDuration({ params: { fps: 16 } }, timeline)).toBeCloseTo(49 / 16);
    expect(effectiveShotDuration({ params: {} }, timeline)).toBeCloseTo(49 / 24);
  });

  it("选段过短时钳到最小合成时长，偏移仍取段起点", () => {
    const timing = shotTimingOf(
      { duration: 5, params: { segments: [{ end: 1.02, start: 1 }] } },
      film,
    );
    expect(timing.duration).toBe(MIN_SEGMENT_DURATION);
    expect(timing.offset).toBe(1);
  });

  it("选段形状非法视作无选段（不拿脏值裁剪）", () => {
    expect(
      effectiveShotDuration({ duration: 5, params: { segments: [{ end: 1, start: 3 }] } }, film),
    ).toBe(5);
  });
});
