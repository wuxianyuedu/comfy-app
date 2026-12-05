/** 参考素材库逻辑层：三库形状守卫与配方提示词（ISSUE #5331）。 */
import { describe, expect, it } from "vitest";

import {
  isReferenceRecipe,
  referencePromptOf,
  type ReferenceSlot,
} from "~/components/studio/assets/reference-recipe";
import { referenceLibraryEmptyState, referencePagination } from "./use-reference-library";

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

describe("参考素材库空态（#5812）", () => {
  it("搜索无结果与没导入数据文案 / 下一步不同", () => {
    const searching = referenceLibraryEmptyState("不存在");
    expect(searching.title).toContain("没有匹配");
    expect(searching.hint).toContain("清空搜索");

    const empty = referenceLibraryEmptyState("");
    expect(empty.title).toContain("还没有导入数据");
    expect(empty.hint).toContain("pose-gallery");
    expect(empty.hint).toContain("刷新");
  });
});

describe("参考资料分页派生（#6115）", () => {
  it("按总条数判末页：正好 60 条没有下一页", () => {
    expect(referencePagination(60, 0)).toEqual({ hasMore: false, totalPages: 1 });
    expect(referencePagination(0, 0)).toEqual({ hasMore: false, totalPages: 1 });
  });

  it("总条数超过本页容量才有下一页；末页禁用", () => {
    expect(referencePagination(61, 0)).toEqual({ hasMore: true, totalPages: 2 });
    expect(referencePagination(61, 1)).toEqual({ hasMore: false, totalPages: 2 });
    expect(referencePagination(121, 2)).toEqual({ hasMore: false, totalPages: 3 });
    expect(referencePagination(121, 1)).toEqual({ hasMore: true, totalPages: 3 });
  });
});
