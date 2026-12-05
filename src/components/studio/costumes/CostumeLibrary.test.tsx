// 服饰库分类筛选的行为契约（#5934）：108 条预设归一到内置六类，
// 每条都能被分类 chip 命中，不产生六个分类之外的孤儿档。
import { describe, expect, it } from "vitest";

import { costumeCategoryOf, COSTUME_CATEGORIES, COSTUME_PRESETS } from "./costume-presets";

describe("服饰库分类分组（#5934）", () => {
  it("每条预设都归一到六个内置分类之一，没有孤儿档", () => {
    for (const preset of COSTUME_PRESETS) {
      expect(COSTUME_CATEGORIES).toContain(costumeCategoryOf(preset));
    }
  });

  it("细类 tag 归到正确的大类：日式 / 韩式 → 日韩，科幻 → 奇幻", () => {
    const first = (tag: string) => COSTUME_PRESETS.find((preset) => preset.tags[0] === tag);
    const japanese = first("日式");
    const korean = first("韩式");
    const scifi = first("科幻");
    if (japanese === undefined || korean === undefined || scifi === undefined) {
      throw new Error("夹具缺少细类样本");
    }
    expect(costumeCategoryOf(japanese)).toBe("日韩");
    expect(costumeCategoryOf(korean)).toBe("日韩");
    expect(costumeCategoryOf(scifi)).toBe("奇幻");
  });

  it("六个内置分类都至少有一条预设", () => {
    const groups = new Set(COSTUME_PRESETS.map(costumeCategoryOf));
    for (const category of COSTUME_CATEGORIES) {
      expect(groups.has(category)).toBe(true);
    }
  });
});
