/**
 * 轻量 NLE 时间线数据层（ISSUE #5511 / G-NLE / #5486）：时间轴段 / 区间过滤 / 区间合并的纯
 * 函数契约。
 */
import { describe, expect, it } from "vitest";

import { mergeNleSegments, nleSegmentsInRange, nleTimelineSegments } from "./nle-timeline";

describe("nleTimelineSegments", () => {
  it("按镜头顺序排布视频段；台词缺省的镜头只落视频段", () => {
    const segments = nleTimelineSegments([
      { dialogue: "雨，停。", duration: 2, id: "shot-1" },
      { duration: 3, id: "shot-2" },
    ]);
    expect(segments).toEqual([
      { end: 2, kind: "video", ref: "shot-1", start: 0 },
      { end: 2, kind: "dialogue", ref: "shot-1", start: 0, text: "雨，停。" },
      { end: 2, kind: "subtitle", ref: "shot-1", start: 0, text: "雨，停。" },
      { end: 5, kind: "video", ref: "shot-2", start: 2 },
    ]);
  });

  it("时长不合法的镜头不排布段", () => {
    const segments = nleTimelineSegments([{ dialogue: "没天理了", duration: 0, id: "shot-1" }]);
    expect(segments).toEqual([]);
  });
});

describe("nleSegmentsInRange", () => {
  it("按渲染区间过滤并钳在区间内", () => {
    const picked = nleSegmentsInRange(
      [
        { end: 2, kind: "video", ref: "shot-1", start: 0 },
        { end: 5, kind: "video", ref: "shot-2", start: 2 },
      ],
      1,
      4,
    );
    expect(picked).toEqual([
      { end: 2, kind: "video", ref: "shot-1", start: 1 },
      { end: 4, kind: "video", ref: "shot-2", start: 2 },
    ]);
  });

  it("区间非法返回空", () => {
    expect(nleSegmentsInRange([], 4, 4)).toEqual([]);
    expect(nleSegmentsInRange([], Number.NaN, 4)).toEqual([]);
  });
});

describe("mergeNleSegments", () => {
  it("同轨道片段重叠 / 相邻时合并", () => {
    const merged = mergeNleSegments([
      { end: 2, kind: "video", ref: "shot-1", start: 0 },
      { end: 5, kind: "video", ref: "shot-1", start: 1 },
    ]);
    expect(merged).toEqual([{ end: 5, kind: "video", ref: "shot-1", start: 0 }]);
  });

  it("跨轨道片段不合并", () => {
    const merged = mergeNleSegments([
      { end: 2, kind: "video", ref: "shot-1", start: 0 },
      { end: 2, kind: "dialogue", ref: "shot-1", start: 0 },
    ]);
    expect(merged).toHaveLength(2);
  });
});
