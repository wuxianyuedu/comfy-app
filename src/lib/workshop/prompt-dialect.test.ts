import { describe, expect, it } from "vitest";

import {
  inferPromptDialect,
  normalizePromptDialect,
  promptDialectNote,
  resolvePromptDialect,
} from "./prompt-dialect";

describe("prompt-dialect 方言解析", () => {
  it("normalize 收窄合法值，脏值与空值回落 null", () => {
    expect(normalizePromptDialect("tag")).toBe("tag");
    expect(normalizePromptDialect(" NATURAL ")).toBe("natural");
    expect(normalizePromptDialect("video")).toBe("video");
    expect(normalizePromptDialect("danbooru")).toBeNull();
    expect(normalizePromptDialect(null)).toBeNull();
  });

  it("底模族推断：Danbooru tag 系 → tag，自然语言系 → natural", () => {
    expect(inferPromptDialect({ baseModel: "SDXL" })).toMatchObject({
      dialect: "tag",
      source: "inferred",
    });
    expect(inferPromptDialect({ modelName: "animagineXL40_v4.safetensors" }).dialect).toBe("tag");
    expect(inferPromptDialect({ modelTags: ["Pony"] }).dialect).toBe("tag");
    expect(inferPromptDialect({ baseModel: "Flux" }).dialect).toBe("natural");
    expect(inferPromptDialect({ modelName: "gpt-image-2" }).dialect).toBe("natural");
  });

  it("视频任务 / 模式 → video，优先于底模族", () => {
    expect(inferPromptDialect({ baseModel: "SDXL", taskType: "I2V" })).toMatchObject({
      dialect: "video",
      source: "inferred",
    });
    expect(inferPromptDialect({ modes: ["T2I", "T2V"] }).dialect).toBe("video");
  });

  it("无法推断时回落通用英文短句，并在 reason 里说明", () => {
    const resolution = inferPromptDialect({});
    expect(resolution).toMatchObject({ dialect: "natural", source: "default" });
    expect(resolution.reason).toContain("通用英文短句");
  });

  it("显式声明优先于推断", () => {
    const resolution = resolvePromptDialect("tag", { baseModel: "Flux", taskType: "I2V" });
    expect(resolution).toMatchObject({ dialect: "tag", source: "declared" });
    expect(promptDialectNote(resolution)).toBe("英文 tag（条目/入参显式声明）");
  });
});
