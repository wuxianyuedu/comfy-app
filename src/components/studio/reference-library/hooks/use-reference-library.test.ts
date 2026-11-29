/** 参考素材库逻辑层：三库形状守卫与配方提示词（ISSUE #5331）。 */
import { describe, expect, it } from "vitest";

import {
  isReferenceRecipe,
  referencePromptOf,
  type ReferenceSlot,
} from "~/components/studio/assets/reference-recipe";

const slots: Array<ReferenceSlot> = [
  {
    role: "portrait",
    label: "黑发少年正脸",
    localPath: "/api/generated/reference-library/portrait/a.webp",
  },
  {
    role: "costume",
    label: "白底蓝纹道服",
    localPath: "/api/generated/reference-library/costume/b.webp",
  },
  {
    role: "pose",
    label: "拔刀起手",
    localPath: "/api/generated/reference-library/pose/c.jpg",
    useDepth: true,
  },
];

describe("三槽参考配方", () => {
  it("三库槽位组装出带「只取什么」的提示词，Depth 位不取外观", () => {
    const recipe = { slots };
    expect(isReferenceRecipe(recipe)).toBe(true);
    const { positive, negative } = referencePromptOf(recipe);
    expect(positive).toContain("@人像 黑发少年正脸：只取脸和发型");
    expect(positive).toContain("@服装 白底蓝纹道服：只取款式和颜色");
    expect(positive).toContain("@姿势 拔刀起手：只取动作与位置（只取深度与空间，不取外观）");
    expect(negative).toContain("背景、文字或其它角色");
  });

  it("形状不合法的槽位被守卫拒绝（缺 role / label / localPath）", () => {
    expect(isReferenceRecipe({ slots: [{ role: "bad", label: "x", localPath: "y" }] })).toBe(false);
    expect(isReferenceRecipe({ slots: [{ role: "pose", label: "x" }] })).toBe(false);
    expect(isReferenceRecipe({ slots: [] })).toBe(true);
  });
});
