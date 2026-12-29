import { describe, expect, it } from "vitest";

import {
  linkedCharacterNames,
  parseVisualBible,
  visualBibleForCharacter,
  visualBibleForShot,
  visualBibleForbidden,
} from "./visual-bible";

describe("视觉圣经结构化解析", () => {
  const bible =
    "赛璐璐二分阴影，干净线稿，2D 手绘赛璐璐动画。人物识别色固定：炼=白底蓝纹道服+旧护具+第四圈胶布；九条=深蓝道服+三道旧磨痕；佐伯=红袖章+秒表。光线：道场暖黄顶灯单光源。禁止：照片写实、赛博霓虹、青橙调、镜头光晕。";

  it("拆出全局画风、逐角色识别色、光线规则与禁止清单", () => {
    const parsed = parseVisualBible(bible);
    expect(parsed.globalStyle).toContain("赛璐璐二分阴影");
    expect(parsed.globalStyle).not.toContain("人物识别色");
    expect(parsed.globalStyle).not.toContain("光线");
    expect(parsed.globalStyle).not.toContain("禁止");
    expect(parsed.characterColors).toEqual({
      九条: "深蓝道服+三道旧磨痕",
      佐伯: "红袖章+秒表",
      炼: "白底蓝纹道服+旧护具+第四圈胶布",
    });
    expect(parsed.lighting).toBe("道场暖黄顶灯单光源");
    expect(parsed.forbidden).toEqual(["照片写实", "赛博霓虹", "青橙调", "镜头光晕"]);
  });

  it("角色提示词只含全局画风与自己的识别色；镜头提示词含光线规则与出场角色识别色", () => {
    const meta = { visualBible: bible };
    const lian = visualBibleForCharacter(meta, "炼");
    expect(lian).toContain("赛璐璐二分阴影");
    expect(lian).toContain("炼=白底蓝纹道服");
    expect(lian).not.toContain("九条");
    expect(lian).not.toContain("佐伯");
    expect(lian).not.toContain("暖黄顶灯");
    expect(lian).not.toContain("照片写实");

    const shot = visualBibleForShot(meta, ["炼"]);
    expect(shot).toContain("炼=白底蓝纹道服");
    expect(shot).toContain("暖黄顶灯");
    expect(shot).not.toContain("九条");
    expect(shot).not.toContain("佐伯");
    expect(shot).not.toContain("照片写实");
    expect(visualBibleForbidden(meta)).toContain("赛博霓虹");
  });

  it("无段标题的旧数据原样作为全局画风保留", () => {
    expect(parseVisualBible("统一暖色调胶片").globalStyle).toBe("统一暖色调胶片");
    expect(visualBibleForCharacter({ visualBible: "统一暖色调胶片" }, "小满")).toBe(
      "统一暖色调胶片",
    );
  });

  it("按 characterIds 过滤出场角色名；未给 ids 时保留全部", () => {
    const chars = [
      { id: "c1", name: "炼" },
      { id: "c2", name: "九条" },
    ];
    expect(linkedCharacterNames(chars, ["c1"])).toEqual(["炼"]);
    expect(linkedCharacterNames(chars, [])).toEqual(["炼", "九条"]);
  });
});
