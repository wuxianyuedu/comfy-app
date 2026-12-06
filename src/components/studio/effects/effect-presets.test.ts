/**
 * 特效库纯函数用例（#5826）：预设 id 唯一、分类全覆盖、提示词统一前缀与负向词。
 */
import { describe, expect, it } from "vitest";

import { searchResearchPresets } from "~/components/studio/research/research-prompt";

import {
  buildEffectNegative,
  buildEffectPrompt,
  EFFECT_CATEGORIES,
  EFFECT_GROUPS,
  EFFECT_PRESETS,
  EFFECT_PREFIX,
  EFFECT_SUFFIX,
  effectMetadataLabel,
} from "./effect-presets";

describe("EFFECT_PRESETS", () => {
  it("144 条预设、12 类各 12 条，id 全库唯一", () => {
    const ids = EFFECT_PRESETS.map((preset) => preset.id);
    expect(EFFECT_PRESETS).toHaveLength(144);
    expect(EFFECT_CATEGORIES).toHaveLength(12);
    expect(new Set(ids).size).toBe(ids.length);
    for (const category of EFFECT_CATEGORIES) {
      expect(
        EFFECT_PRESETS.filter((preset) => preset.category === category.key),
        category.label,
      ).toHaveLength(12);
    }
  });

  it("每条都有合法且完整的结构化元数据", () => {
    const lifecycles = new Set([
      "anticipation",
      "active",
      "impact",
      "dissipate",
      "loop",
      "transition",
    ]);
    const motions = new Set([
      "expand",
      "rise",
      "fall",
      "spin",
      "flicker",
      "flow",
      "shatter",
      "pulse",
    ]);
    const particles = new Set(["sparks", "smoke", "debris", "liquid", "light", "none"]);
    for (const preset of EFFECT_PRESETS) {
      expect(lifecycles.has(preset.metadata.lifecycle), preset.id).toBe(true);
      expect(motions.has(preset.metadata.motion), preset.id).toBe(true);
      expect(particles.has(preset.metadata.particles), preset.id).toBe(true);
      expect(preset.metadata.durationSeconds).toBeGreaterThan(0);
      expect(preset.metadata.palette.length).toBeGreaterThanOrEqual(3);
      const label = effectMetadataLabel(preset);
      expect(label).toContain(`${String(preset.metadata.durationSeconds)}s`);
      expect(label, "卡片详情不再带配色（ISSUE #6158）").not.toContain("#");
    }
  });

  it("卡片详情省掉的长串配色仍留在 searchText 里（检索不丢能力）", () => {
    const sample = EFFECT_PRESETS.find((preset) => preset.metadata.palette.includes("#22d3ee"));
    expect(sample, "夹具里应该有一条带 #22d3ee 的特效").toBeDefined();
    if (sample === undefined) {
      return;
    }
    expect(effectMetadataLabel(sample)).not.toContain("#22d3ee");
    expect(sample.searchText).toContain("#22d3ee");
  });

  it("搜索可命中阶段 / 运动 / 粒子 / 时长 / 循环 / 配色元数据", () => {
    expect(searchResearchPresets("循环", EFFECT_PRESETS).length).toBeGreaterThan(0);
    expect(searchResearchPresets("消散", EFFECT_PRESETS).length).toBeGreaterThan(0);
    expect(searchResearchPresets("1.2s", EFFECT_PRESETS).length).toBeGreaterThan(0);
    expect(searchResearchPresets("#22d3ee", EFFECT_PRESETS).length).toBeGreaterThan(0);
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
