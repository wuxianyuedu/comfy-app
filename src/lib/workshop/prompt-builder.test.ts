import { describe, expect, it } from "vitest";

import { resolveCameraAngle, type Character, type Scene } from "./types";
import {
  appendPromptOnce,
  buildCharacterNegative,
  buildCharacterPrompt,
  buildShotNegative,
  buildShotPrompt,
} from "./prompt-builder";

const character = (): Character => ({
  ageGender: "女, 20岁",
  appearance: "短发",
  costume: "红裙",
  id: "c1",
  name: "小满",
  negativePrompt: "low quality",
  params: {},
  personality: "活泼",
  positivePrompt: "",
  styleTags: [],
  temperament: "",
});

const scene: Scene = {
  action: "走进咖啡馆",
  dialogue: "",
  heading: "场景1 · 咖啡馆",
  id: "sc1",
  location: "街角咖啡馆",
  shotCount: 1,
  time: "清晨",
};

describe("prompt-builder 视觉圣经与负面尾巴", () => {
  it("appendPromptOnce 只在缺失时追加，空尾巴不改变原文", () => {
    expect(appendPromptOnce("base", "")).toBe("base");
    expect(appendPromptOnce("base", "  ")).toBe("base");
    expect(appendPromptOnce("base", "film grain")).toBe("base, film grain");
    expect(appendPromptOnce("base, film grain", "film grain")).toBe("base, film grain");
    expect(appendPromptOnce("", "film grain")).toBe("film grain");
  });

  it("角色定妆照提示词含单人 / 全身立绘 / 纯背景约束，不带性格气质 mood 词", () => {
    const cp = buildCharacterPrompt(character(), undefined, {
      negativeExtra: "extra limbs",
      visualBible: "统一暖色调胶片",
    });
    expect(cp).toContain("统一暖色调胶片");
    for (const term of [
      "character design sheet",
      "single character only",
      "full-body standing pose",
      "front view",
      "plain solid color background",
    ]) {
      expect(cp).toContain(term);
    }
    expect(cp).not.toContain("mood:");
    expect(cp).not.toContain("活泼");
  });

  it("角色与镜头提示词带视觉圣经且不重复，角色子提示不重复注入", () => {
    const meta = { negativeExtra: "extra limbs", visualBible: "统一暖色调胶片" };
    const cp = buildCharacterPrompt(character(), undefined, meta);
    expect(cp).toContain("统一暖色调胶片");
    expect(cp.split("统一暖色调胶片").length - 1).toBe(1);

    const sp = buildShotPrompt(
      { description: "镜头特写", shotType: "close" },
      scene,
      [character()],
      undefined,
      meta,
    );
    expect(sp).toContain("统一暖色调胶片");
    expect(sp.split("统一暖色调胶片").length - 1).toBe(1);

    expect(buildCharacterNegative(character(), undefined, meta)).toContain("extra limbs");
    expect(buildShotNegative([character()], undefined, meta)).toContain("extra limbs");
  });

  it("景别与机位角度正交：低角度特写同时带「特写」与「仰拍」", () => {
    const prompt = buildShotPrompt(
      { cameraAngle: "low_angle", description: "仰视小满", shotType: "close" },
      scene,
      [character()],
    );
    expect(prompt).toContain("close-up shot");
    expect(prompt).toContain("low angle shot, looking up");
    expect(prompt).toContain("景别与机位：仰拍");
  });

  it("老数据 poi / pod 拆回机位角度（不丢原意）", () => {
    expect(resolveCameraAngle(undefined, "poi")).toBe("low_angle");
    expect(resolveCameraAngle(undefined, "pod")).toBe("high_angle");
    expect(resolveCameraAngle("dutch", "wide")).toBe("dutch");
    expect(resolveCameraAngle("胡说", "wide")).toBeUndefined();
  });

  it("类型与基调作为固定前缀进镜头提示词：同剧本不同基调产出不同提示词", () => {
    const shot = { description: "小满推门而入", shotType: "medium" as const };
    const hot = buildShotPrompt(shot, scene, [character()], undefined, {
      type: "short_video",
      tone: "热血",
    });
    const daily = buildShotPrompt(shot, scene, [character()], undefined, {
      type: "short_video",
      tone: "日常",
    });
    expect(hot).not.toBe(daily);
    expect(hot.split("\n")[0]).toBe("风格基调 | 类型：短视频；基调：热血");
    expect(daily.split("\n")[0]).toBe("风格基调 | 类型：短视频；基调：日常");
    expect(hot).toContain("画幅 | 按成片画幅统一");
  });

  it("正向提示词不含「避免」段与任何负面词，负面词只走负向口", () => {
    const shot = {
      description: "小满推门而入",
      negativeHints: ["extra fingers"],
      shotType: "medium" as const,
    };
    const prompt = buildShotPrompt(shot, scene, [character()], undefined, {
      negativeExtra: "watermark",
      visualBible: "统一暖色调胶片",
    });
    expect(prompt).not.toContain("避免");
    expect(prompt).not.toContain("low quality");
    expect(prompt).not.toContain("extra fingers");
    expect(prompt).not.toContain("watermark");
    expect(buildShotNegative([character()], undefined, { negativeExtra: "watermark" })).toContain(
      "watermark",
    );
  });

  it("视觉圣经按出场角色 / 全局段 / 禁止段分流：定妆照不含其他角色与光线，镜头内联外貌", () => {
    const lian: Character = {
      ...character(),
      ageGender: "女，25 岁",
      appearance: "银白色长发，金色瞳孔",
      costume: "白色棉布连衣裙",
      id: "c1",
      name: "炼",
    };
    const bible =
      "赛璐璐二分阴影，干净线稿。人物识别色固定：炼=白底蓝纹道服；九条=深蓝道服。光线：道场暖黄顶灯。禁止：照片写实、赛博霓虹。";
    const meta = { visualBible: bible };

    const characterPrompt = buildCharacterPrompt(lian, undefined, meta);
    expect(characterPrompt).toContain("炼=白底蓝纹道服");
    expect(characterPrompt).toContain("赛璐璐二分阴影");
    expect(characterPrompt).not.toContain("九条");
    expect(characterPrompt).not.toContain("深蓝道服");
    expect(characterPrompt).not.toContain("暖黄顶灯");
    expect(characterPrompt).not.toContain("照片写实");
    expect(characterPrompt).not.toContain("赛博霓虹");

    const shotPrompt = buildShotPrompt(
      { description: "炼一个人起势", shotType: "wide" },
      scene,
      [lian],
      undefined,
      meta,
    );
    expect(shotPrompt).toContain("炼=白底蓝纹道服");
    expect(shotPrompt).toContain("女，25 岁");
    expect(shotPrompt).toContain("银白色长发");
    expect(shotPrompt).toContain("白色棉布连衣裙");
    expect(shotPrompt).toContain("道场暖黄顶灯");
    expect(shotPrompt).not.toContain("九条");
    expect(shotPrompt).not.toContain("深蓝道服");
    expect(shotPrompt).not.toContain("照片写实");
    expect(shotPrompt).not.toContain("赛博霓虹");

    const negative = buildShotNegative([lian], undefined, meta);
    expect(negative).toContain("照片写实");
    expect(negative).toContain("赛博霓虹");
  });

  it("五锚进入空间 / 光线 / 服装段：相邻镜锚一致时三段逐字一致", () => {
    const anchors = {
      ambience: "雨声与霓虹电流声",
      geography: "天台东北角",
      light: "冷蓝霓虹顶光，湿地面反光",
      timeOfDay: "雨夜",
      wardrobe: "小满：湿透的深色风衣",
    };
    const first = buildShotPrompt(
      { anchors, description: "小满推门上天台", shotType: "wide" },
      scene,
      [character()],
    );
    const second = buildShotPrompt(
      { anchors, description: "小满回头看向远处", shotType: "close" },
      scene,
      [character()],
    );
    expect(first).toContain("连续性锚｜地理锚：天台东北角；时段锚：雨夜；氛围锚：雨声与霓虹电流声");
    expect(first).toContain("光线 | 冷蓝霓虹顶光，湿地面反光");
    expect(first).toContain("服装锚：小满：湿透的深色风衣");
    const crossShotSections = (prompt: string): Array<string> =>
      prompt.split("\n").filter((line) => /^(?:参考|空间|光线) \|/.test(line));
    expect(crossShotSections(first)).toEqual(crossShotSections(second));
  });

  it("负向词逐项去重：角色负向词里的重复默认项不再整串叠加", () => {
    const repeated: Character = {
      ...character(),
      negativePrompt: "ugly, deformed, ugly, extra fingers",
    };
    const negative = buildShotNegative([repeated], undefined, { negativeExtra: "ugly, watermark" });
    expect(negative.match(/\bugly\b/g)).toHaveLength(1);
    expect(negative.match(/\bdeformed\b/g)).toHaveLength(1);
    expect(negative.match(/\bextra fingers\b/g)).toHaveLength(1);
    expect(negative).toContain("watermark");
  });
});
