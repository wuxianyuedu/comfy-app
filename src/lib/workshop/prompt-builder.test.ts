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
});
