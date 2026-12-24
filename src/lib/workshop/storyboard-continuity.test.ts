// 分镜连续性收口：同场景继承五锚、场景切换采用模型新值、逐镜补齐五锚与接力来源。
import { describe, expect, it } from "vitest";

import { CONTINUITY_ANCHORS } from "./segments";
import { applyStoryboardContinuity } from "./storyboard-continuity";

const ANCHORS_A = {
  ambience: "雨声与远处车流",
  geography: "旧城区天台",
  light: "冷蓝侧逆光",
  timeOfDay: "黄昏",
  wardrobe: "小满：红外套",
};
const ANCHORS_B = {
  ambience: "街道车流与霓虹电流",
  geography: "商业街",
  light: "霓虹顶光",
  timeOfDay: "夜晚",
  wardrobe: "小满：风衣",
};

describe("applyStoryboardContinuity", () => {
  it("同场景相邻镜逐字继承上一镜五锚，场景切换采用模型新值，并按镜序写接力来源", () => {
    const out = applyStoryboardContinuity([
      {
        anchors: ANCHORS_A,
        characterIds: ["c1"],
        id: "s1",
        sceneHeading: "场景1 · 天台（黄昏）",
      },
      {
        anchors: { ...ANCHORS_A, light: "模型改过的光" },
        characterIds: ["c1"],
        id: "s2",
        sceneHeading: "场景1 · 天台（黄昏）",
      },
      {
        anchors: ANCHORS_B,
        characterIds: ["c1"],
        id: "s3",
        sceneHeading: "场景2 · 商业街（夜晚）",
      },
    ]);
    expect(out[0]?.anchors).toEqual(ANCHORS_A);
    expect(out[1]?.anchors).toEqual(ANCHORS_A);
    expect(out[2]?.anchors).toEqual(ANCHORS_B);
    expect(out[0]?.continuityFromShotId).toBeUndefined();
    expect(out[1]?.continuityFromShotId).toBe("s1");
    expect(out[2]?.continuityFromShotId).toBeUndefined();
  });

  it("不同角色 / 非硬切转场 / relay=off 不自动串尾帧接力", () => {
    const shots = [
      { characterIds: ["c1"], id: "s1", sceneHeading: "场景1 · 天台（黄昏）" },
      { characterIds: ["c1", "c2"], id: "s2", sceneHeading: "场景1 · 天台（黄昏）" },
      { characterIds: ["c1", "c2"], id: "s3", sceneHeading: "场景1 · 天台（黄昏）" },
      { characterIds: ["c1", "c2"], id: "s4", sceneHeading: "场景1 · 天台（黄昏）" },
    ];
    const out = applyStoryboardContinuity([
      { ...shots[0]!, transition: "dissolve" },
      shots[1]!,
      shots[2]!,
      shots[3]!,
    ]);
    expect(out[1]?.continuityFromShotId).toBeUndefined();
    expect(out[2]?.continuityFromShotId).toBe("s2");
    expect(out[3]?.continuityFromShotId).toBe("s3");
    const off = applyStoryboardContinuity([shots[2]!, shots[3]!], { relay: "off" });
    expect(off[1]?.continuityFromShotId).toBeUndefined();
  });

  it("模型缺五锚时由场景标题 / 光线 / 角色服装补齐，每个键都非空", () => {
    const out = applyStoryboardContinuity(
      [
        {
          characterIds: ["c1"],
          id: "s1",
          promptHints: { light: "暖黄顶光" },
          sceneHeading: "场景1 · 天台（黄昏）",
        },
      ],
      { characters: [{ costume: "白裙", id: "c1", name: "小满" }] },
    );
    const anchors = out[0]?.anchors;
    expect(anchors).toBeDefined();
    for (const key of CONTINUITY_ANCHORS) {
      expect(typeof anchors?.[key]).toBe("string");
      expect((anchors?.[key] ?? "").length).toBeGreaterThan(0);
    }
    expect(anchors).toMatchObject({
      geography: "场景1 · 天台（黄昏）",
      light: "暖黄顶光",
      timeOfDay: "黄昏",
      wardrobe: "小满：白裙",
    });
  });
});
