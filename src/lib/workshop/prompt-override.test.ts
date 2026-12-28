// 提示词覆盖口径：显式写入 prompt 置标记，改基础字段清标记，
// 重算时覆盖值优先；MCP 写侧 schema 只在显式覆盖时才保留 prompt。
import { describe, expect, it } from "vitest";

import { nextPromptOverride, resolveShotPrompt } from "~/lib/workshop/prompt-override";
import { shotInputSchema } from "~/lib/workshop/write-input";

describe("nextPromptOverride", () => {
  it("显式写 prompt → 置 true", () => {
    expect(nextPromptOverride(undefined, { prompt: "手改提示词" })).toBe(true);
    expect(nextPromptOverride(false, { prompt: "手改提示词" })).toBe(true);
  });

  it("改描述 / 景别 / 出场角色 → 清除覆盖", () => {
    expect(nextPromptOverride(true, { description: "新描述" })).toBe(false);
    expect(nextPromptOverride(true, { shotType: "close" })).toBe(false);
    expect(nextPromptOverride(true, { characterIds: ["c1"] })).toBe(false);
  });

  it("无关字段的 patch 保持原标记", () => {
    expect(nextPromptOverride(true, {})).toBe(true);
    expect(nextPromptOverride(undefined, {})).toBeUndefined();
  });
});

describe("resolveShotPrompt", () => {
  it("覆盖标记为 true 时保留显式 prompt，否则用模板派生值", () => {
    expect(resolveShotPrompt({ prompt: "手改", promptOverridden: true }, "模板")).toBe("手改");
    expect(resolveShotPrompt({ prompt: "手改", promptOverridden: false }, "模板")).toBe("模板");
    expect(resolveShotPrompt({ prompt: "手改" }, "模板")).toBe("模板");
  });
});

describe("shotInputSchema prompt 覆盖", () => {
  const base = {
    id: "s1",
    index: 0,
    sceneId: "sc1",
    shotType: "wide" as const,
    description: "描述",
  };

  it("显式 promptOverridden:true + 非空 prompt → 保留覆盖值", () => {
    const shot = shotInputSchema.parse({
      ...base,
      prompt: "人工提示词",
      promptOverridden: true,
    });
    expect(shot.prompt).toBe("人工提示词");
    expect(shot.promptOverridden).toBe(true);
  });

  it("未带覆盖标记 / 空 prompt → 不信任输入 prompt", () => {
    expect(shotInputSchema.parse({ ...base, prompt: "人工提示词" }).prompt).toBe("");
    expect(shotInputSchema.parse({ ...base, prompt: "", promptOverridden: true }).prompt).toBe("");
    expect(
      shotInputSchema.parse({ ...base, prompt: "人工提示词", promptOverridden: false }).prompt,
    ).toBe("");
  });
});
