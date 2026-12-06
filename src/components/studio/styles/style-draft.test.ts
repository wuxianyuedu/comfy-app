import { describe, expect, it } from "vitest";

import {
  deriveStyleSlug,
  STYLE_DIRECTION_OPTIONS,
  STYLE_PROMPT_PLACEHOLDER,
  STYLE_PURPOSE_OPTIONS,
  styleTagDefaults,
} from "./style-draft";

describe("deriveStyleSlug（画风标识由用途与名称派生，#6107）", () => {
  it("拉丁名：小写、非字母数字折成连字符、首尾不留连字符", () => {
    expect(deriveStyleSlug("character", "Watercolor Storybook")).toBe(
      "character-watercolor-storybook",
    );
    expect(deriveStyleSlug("scene", "  Ink -- Wash!! ")).toBe("scene-ink-wash");
    expect(deriveStyleSlug("effect", "Neon")).toBe("effect-neon");
  });

  it("中文名：确定性短哈希兜底（同名同用途 → 同标识，不同名不同标识）", () => {
    const a = deriveStyleSlug("character", "水彩童书风");
    expect(a).toMatch(/^character-s[0-9a-z]+$/);
    expect(deriveStyleSlug("character", "水彩童书风")).toBe(a);
    expect(deriveStyleSlug("character", "水墨国风")).not.toBe(a);
    expect(deriveStyleSlug("scene", "水彩童书风")).not.toBe(a);
  });

  it("派生结果永远满足服务端校验的形状（^[a-z0-9-]+$）", () => {
    for (const name of ["abc", "水彩", "Mixed 中文 Name", "---", ""]) {
      for (const purpose of ["character", "scene", "effect"] as const) {
        expect(deriveStyleSlug(purpose, name)).toMatch(/^[a-z0-9-]+$/);
      }
    }
  });
});

describe("第一步选项表", () => {
  it("用途与方向各有自己的档，且标签默认值两者都带", () => {
    expect(STYLE_PURPOSE_OPTIONS.map((option) => option.value)).toEqual([
      "character",
      "scene",
      "effect",
    ]);
    expect(STYLE_DIRECTION_OPTIONS.length).toBeGreaterThan(0);
    expect(styleTagDefaults("scene", "guofeng")).toBe("场景,国风");
    for (const direction of STYLE_DIRECTION_OPTIONS) {
      expect(STYLE_PROMPT_PLACEHOLDER[direction.value]).toContain("{subject}");
    }
  });
});
