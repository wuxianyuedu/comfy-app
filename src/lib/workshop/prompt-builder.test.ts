import { describe, expect, it } from "vitest";

import type { Character, Scene } from "./types";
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

  it("正向提示词不含任何负面词（避免段不进 prompt）：negativeHints / 角色负向词只出现在负向输出", () => {
    const shot = { description: "镜头特写", shotType: "close" as const, negativeHints: ["水印"] };
    const c = { ...character(), negativePrompt: "low quality" };
    const sp = buildShotPrompt(shot, scene, [c], undefined, { negativeExtra: "extra limbs" });
    expect(sp).not.toContain("避免");
    expect(sp).not.toContain("low quality");
    expect(sp).not.toContain("水印");
    expect(sp).not.toContain("extra limbs");
    const neg = buildShotNegative([c], undefined, { negativeExtra: "extra limbs" });
    expect(neg).toContain("low quality");
    expect(neg).toContain("extra limbs");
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
});
