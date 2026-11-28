/** 结构化参考配方：形状守卫与「只取什么」提示词组装（ISSUE #5311）。 */
import { describe, expect, it } from "vitest";

import { isReferenceRecipe, referencePromptOf, type ReferenceRecipe } from "./reference-recipe";

const recipe: ReferenceRecipe = {
  slots: [
    {
      role: "portrait",
      label: "短发正脸",
      localPath: "/api/generated/assets/p/file.webp",
      take: "脸和发型",
    },
    { role: "costume", label: "白底蓝纹道服", localPath: "/api/generated/assets/c/file.webp" },
    {
      role: "pose",
      label: "出端面・正面",
      localPath: "/api/generated/assets/d/file.webp",
      useDepth: true,
    },
  ],
  style: "2D 手绘赛璐璐",
};

describe("referenceRecipe 形状守卫", () => {
  it("合法配方可读，缺字段的形状不读", () => {
    expect(isReferenceRecipe(recipe)).toBe(true);
    expect(isReferenceRecipe({ slots: [{ role: "bad", label: "x", localPath: "y" }] })).toBe(false);
    expect(isReferenceRecipe({ slots: [{ role: "pose", label: "x" }] })).toBe(false);
    expect(isReferenceRecipe({ slots: "not-array" })).toBe(false);
    expect(isReferenceRecipe(null)).toBe(false);
  });
});

describe("参考提示词组装", () => {
  it("每个槽位写明只取什么，Depth 位不取外观", () => {
    const { positive, negative } = referencePromptOf(recipe);
    expect(positive).toContain("@人像 短发正脸：只取脸和发型");
    expect(positive).toContain("@服装 白底蓝纹道服：只取款式和颜色");
    expect(positive).toContain("@姿势 出端面・正面：只取动作与位置（只取深度与空间，不取外观）");
    expect(positive).toContain("画风：2D 手绘赛璐璐");
    expect(negative).toContain("背景、文字或其它角色");
  });

  it("空配方不产句子（不给下游留假提示词）", () => {
    expect(referencePromptOf({ slots: [] }).positive).toBe("");
  });
});
