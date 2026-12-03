/**
 * 特效库纯函数用例（#5826）：预设 id 唯一、分类全覆盖、提示词统一前缀与负向词。
 */
import { describe, expect, it } from "vitest";

import {
  buildEffectNegative,
  buildEffectPrompt,
  EFFECT_CATEGORIES,
  EFFECT_GROUPS,
  EFFECT_PRESETS,
  EFFECT_PREFIX,
  EFFECT_SUFFIX,
} from "./effect-presets";

describe("EFFECT_PRESETS", () => {
  it("每个分类都有预设，id 全库唯一", () => {
    const ids = EFFECT_PRESETS.map((preset) => preset.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const category of EFFECT_CATEGORIES) {
      expect(
        EFFECT_PRESETS.some((preset) => preset.category === category.key),
        category.label,
      ).toBe(true);
    }
  });

  it("分类筛选标签覆盖全部分类并保留「全部」", () => {
    expect(EFFECT_GROUPS[0]).toEqual({ key: "all", label: "全部" });
    expect(EFFECT_GROUPS).toHaveLength(EFFECT_CATEGORIES.length + 1);
  });

  it("提示词统一带 2D 特效前缀 / 收尾词，负向词非空", () => {
    const first = EFFECT_PRESETS[0];
    expect(first).toBeDefined();
    if (first === undefined) {
      return;
    }
    const prompt = buildEffectPrompt(first);
    expect(prompt.startsWith(EFFECT_PREFIX)).toBe(true);
    expect(prompt.endsWith(EFFECT_SUFFIX)).toBe(true);
    expect(buildEffectNegative()).toContain("watermark");
  });
});
