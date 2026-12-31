import { describe, expect, it } from "vitest";

import {
  creationContextPrompt,
  existingCharactersPromptContext,
  visualBiblePromptContext,
} from "./prompt-context";

describe("创作提示词共享上下文", () => {
  it("视觉圣经段落带识别色 / 场景 / 时段 / 禁止项硬约束与额外负面清单", () => {
    const context = visualBiblePromptContext({
      visualBible:
        "人物识别色固定：炼=白底蓝纹道服+旧护具；场景：道场；时段：黄昏；禁止：照片写实。",
      negativeExtra: "文字水印",
    });
    expect(context).toContain("角色识别色");
    expect(context).toContain("场景");
    expect(context).toContain("时段");
    expect(context).toContain("禁止项");
    expect(context).toContain("炼=白底蓝纹道服+旧护具");
    expect(context).toContain("以圣经为准");
    expect(context).toContain("文字水印");
    expect(visualBiblePromptContext({})).toBe("");
  });

  it("已有角色卡段落列出姓名 / 外貌 / 服装，并声明与圣经冲突时以圣经为准", () => {
    const context = existingCharactersPromptContext([
      {
        name: "炼",
        ageGender: "男，18 岁",
        appearance: "黑色短发",
        costume: "白底蓝纹道服",
        temperament: "沉静",
      },
      { name: "" },
      null,
    ]);
    expect(context).toContain("已有角色卡");
    expect(context).toContain("炼");
    expect(context).toContain("黑色短发");
    expect(context).toContain("白底蓝纹道服");
    expect(context).toContain("与视觉圣经冲突时以圣经为准");
    expect(existingCharactersPromptContext([])).toBe("");
  });

  it("合并段落省略空块", () => {
    expect(
      creationContextPrompt({ visualBible: "统一暖色调" }, [
        { name: "小满", costume: "白色连衣裙" },
      ]),
    ).toContain("小满");
    expect(creationContextPrompt({}, [])).toBe("");
  });
});
