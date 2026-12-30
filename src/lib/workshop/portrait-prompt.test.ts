import { describe, expect, it } from "vitest";

import { PORTRAIT_CONSTRAINTS, appendPortraitConstraints } from "./prompt-builder";
import { compileCharacterPortraitPrompt, PORTRAIT_SIZE } from "./portrait-prompt";
import type { Character } from "./types";

const character = (over: Partial<Character> = {}): Character => ({
  id: "c1",
  name: "小满",
  ageGender: "女，20岁",
  appearance: "银白色长发，金色瞳孔",
  appearanceEn: "silver long hair, golden eyes",
  costume: "白色连衣裙",
  costumeEn: "white dress",
  personality: "冷静",
  temperament: "清冷",
  styleTags: ["anime"],
  positivePrompt: "",
  negativePrompt: "",
  params: {},
  ...over,
});

describe("portrait-prompt 定妆照口径", () => {
  it("定妆照提示词必含单人 / 全身站姿 / 正面 / 纯色背景 / 角色设定图约束，且不带 mood 词", () => {
    const prompt = compileCharacterPortraitPrompt({ character: character(), dialect: "natural" });
    for (const constraint of PORTRAIT_CONSTRAINTS) {
      expect(prompt).toContain(constraint);
    }
    expect(prompt).toContain("single character only");
    expect(prompt).toContain("full-body standing pose");
    expect(prompt).toContain("front view");
    expect(prompt).toContain("plain solid color background");
    expect(prompt).toContain("character design sheet");
    expect(prompt).not.toContain("mood:");
    expect(prompt).not.toContain("冷静");
    expect(prompt).not.toContain("清冷");
  });

  it("tag / video 方言同样补立绘约束", () => {
    for (const dialect of ["tag", "video"] as const) {
      const prompt = compileCharacterPortraitPrompt({ character: character(), dialect });
      for (const constraint of PORTRAIT_CONSTRAINTS) {
        expect(prompt).toContain(constraint);
      }
      expect(prompt).not.toContain("mood:");
    }
  });

  it("旧 positivePrompt 回落时去掉 mood 段并补齐约束，已有约束不重复追加", () => {
    const legacy = character({
      appearance: "",
      appearanceEn: "",
      costume: "",
      costumeEn: "",
      styleTags: [],
      positivePrompt: "短发红裙, mood: 冷静, 清冷, 复古胶片",
    });
    const prompt = compileCharacterPortraitPrompt({ character: legacy, dialect: "natural" });
    expect(prompt).toContain("短发红裙");
    expect(prompt).toContain("复古胶片");
    expect(prompt).not.toContain("mood:");
    expect(prompt).not.toContain("冷静");
    expect(prompt).not.toContain("清冷");
    for (const constraint of PORTRAIT_CONSTRAINTS) {
      expect(prompt.split(constraint).length - 1).toBe(1);
    }
    const again = appendPortraitConstraints(prompt);
    expect(again).toBe(prompt);
  });

  it("定妆照默认尺寸是竖版 2:3，不跟成片画幅", () => {
    expect(PORTRAIT_SIZE).toEqual({ ratio: "2:3", clarity: "1M", multiple: 64 });
  });

  it("没有身份信息的空角色保持空提示词，不被立绘约束伪装成可生成", () => {
    const empty = character({
      ageGender: "",
      appearance: "",
      appearanceEn: "",
      costume: "",
      costumeEn: "",
      styleTags: [],
      positivePrompt: "",
    });
    expect(compileCharacterPortraitPrompt({ character: empty, dialect: "natural" })).toBe("");
    expect(appendPortraitConstraints("")).toBe("");
  });
});
