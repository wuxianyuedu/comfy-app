/* AI 操作卡不用品牌浅底当背景（#5405 后续 / #5426）：生成剧本、提取这类
 * 整块卡片此前用 bg-primary-soft/30 + border-primary-soft，整片染成紫色；
 * 品牌紫只应留在标题 / 图标 / 按钮 / 选中态，卡片底走中性表面 token。
 * 按源码读不渲染，避免为两个纯展示容器铺一层 Context 依赖。 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, test } from "vitest";

import { stripComments } from "../../../tests/helpers/strip-comments";

function readSource(rel: string): string {
  return stripComments(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8"));
}

const AI_PANELS = ["ScriptGenerator.tsx", "ExtractToolbar.tsx"] as const;

describe("AI 操作卡片背景中性（#5405 后续）", () => {
  test.for(AI_PANELS)("%s 的卡片底走中性表面、不用品牌浅底", (file) => {
    const source = readSource(file);
    expect(source).not.toContain("bg-primary-soft/30");
    expect(source).not.toContain("border-primary-soft");
    expect(source).toContain("bg-surface rounded-xl border");
  });

  it("标题与按钮的品牌紫保留（只去背景，不去强调）", () => {
    expect(readSource("ScriptGenerator.tsx")).toContain("text-primary");
    expect(readSource("ExtractToolbar.tsx")).toContain("text-primary");
    for (const file of AI_PANELS) {
      expect(readSource(file)).toContain('variant="primary-solid"');
    }
  });
});
