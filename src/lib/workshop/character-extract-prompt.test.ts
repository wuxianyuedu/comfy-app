import { describe, expect, it } from "vitest";

import { extractCharacterTags } from "~/lib/character/tag-extract";

import {
  buildCharacterExtractSystemPrompt,
  buildExtractCharactersMessages,
  characterExtractListSchema,
  characterExtractSchema,
  normalizeExtractedCharacter,
} from "./character-extract-prompt";
import { parseExtractedCharacters } from "./script-parse";

const SCHEMA_KEYS = [
  "name",
  "ageGender",
  "appearance",
  "appearanceEn",
  "costume",
  "costumeEn",
  "personality",
  "temperament",
  "styleTags",
];

const SAMPLE = {
  name: "小满",
  ageGender: "女，25 岁",
  appearance: "银白色长发，金色瞳孔，纤细体型，白色连衣裙",
  appearanceEn: "silver long hair, golden eyes, slender build, white dress",
  costume: "白色连衣裙，棉质",
  costumeEn: "white cotton dress",
  personality: "冷静，温柔",
  temperament: "清冷，沉静",
  styleTags: ["日系动漫", "厚涂"],
};

describe("角色提取 schema 与提示词单一出处", () => {
  it("schema 字段齐全，包含 temperament 与 styleTags", () => {
    expect(Object.keys(characterExtractSchema.shape).sort()).toEqual([...SCHEMA_KEYS].sort());
  });

  it("提示词由 schema 生成，列出每个字段与字段说明", () => {
    const prompt = buildCharacterExtractSystemPrompt();
    for (const key of SCHEMA_KEYS) {
      expect(prompt).toContain(`"${key}"`);
      expect(prompt).toContain(`- ${key}：`);
    }
    expect(prompt).toContain("temperament");
    expect(prompt).toContain("styleTags");
  });

  it("动画项目追加外貌口径，要求写清发色 / 发型 / 瞳色 / 体型 / 标志性服饰", () => {
    const animation = buildCharacterExtractSystemPrompt({ projectType: "animation" });
    expect(animation).toContain("动画类型专属指引");
    expect(animation).toContain("发色");
    expect(animation).toContain("发型");
    expect(animation).toContain("瞳色");
    expect(animation).toContain("体型");
    expect(animation).toContain("标志性服饰");
    expect(buildCharacterExtractSystemPrompt({ projectType: "micro_film" })).not.toContain(
      "动画类型专属指引",
    );
  });

  it("抽取消息带项目类型与完整剧本（不再硬切）", () => {
    const script = "x".repeat(9000);
    const [system, user] = buildExtractCharactersMessages(script, {
      projectType: "animation",
    });
    expect(system?.role).toBe("system");
    expect(system?.content).toContain("动画类型专属指引");
    expect(user?.content).toContain("项目类型：动画");
    expect(user?.content).toContain(script);
  });

  it("Skill 风格约束片段同时进系统提示词与用户消息", () => {
    const [system, user] = buildExtractCharactersMessages("场景内容", {
      stylePrompt: "classic TV cel animation",
    });
    expect(system?.content).toContain("Skill 风格约束：classic TV cel animation");
    expect(user?.content).toContain("Skill 风格约束：classic TV cel animation");
  });

  it("分批提示词带批次范围与上一场前情摘要", () => {
    const [, user] = buildExtractCharactersMessages("第一场内容", {
      partLabel: "第 2 场",
      previousSummary: "场景1：前情一句。",
    });
    expect(user?.content).toContain("本批范围：第 2 场");
    expect(user?.content).toContain("前情摘要（上一场）：场景1：前情一句。");
  });
});

describe("角色提取结果归一与两条通道字段一致", () => {
  it("字段缺失 / 非字符串时补空，styleTags 过滤非字符串并去空白", () => {
    expect(
      normalizeExtractedCharacter({
        name: " 小满 ",
        temperament: null,
        styleTags: [" 厚涂 ", 3, "", "日系动漫"],
      }),
    ).toEqual({
      name: "小满",
      ageGender: "",
      appearance: "",
      appearanceEn: "",
      costume: "",
      costumeEn: "",
      personality: "",
      temperament: "",
      styleTags: ["厚涂", "日系动漫"],
    });
    expect(normalizeExtractedCharacter({ name: "  " })).toBeNull();
    expect(normalizeExtractedCharacter("not object")).toBeNull();
  });

  it("同一份角色数据经界面解析器与 run 引擎 schema 得到的字段集合一致", () => {
    const uiDraft = parseExtractedCharacters(JSON.stringify([SAMPLE]))[0];
    const runResult = characterExtractListSchema.parse([SAMPLE])[0];
    expect(uiDraft).toBeDefined();
    expect(runResult).toBeDefined();
    expect(Object.keys(uiDraft ?? {}).sort()).toEqual([...SCHEMA_KEYS].sort());
    expect(Object.keys(runResult ?? {}).sort()).toEqual([...SCHEMA_KEYS].sort());
    expect(uiDraft).toMatchObject(SAMPLE);
    expect(runResult).toMatchObject(SAMPLE);
  });

  it("动画角色卡 appearance 可被特征标签提取器解析出发色与瞳色", () => {
    const runResult = characterExtractListSchema.parse([SAMPLE])[0];
    const tags = extractCharacterTags(runResult?.appearance ?? "");
    expect(tags).toContain("银发");
    expect(tags).toContain("金瞳");
  });
});
