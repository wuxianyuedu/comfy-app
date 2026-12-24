// ── 角色提取提示词与输出 schema 的单一出处 ──
// 界面「从剧本提取角色」与自主 run 的剧本侧执行器共用本模块：
// 字段清单只在 `characterExtractSchema` 里声明一次，提示词示例与字段说明由它生成，
// 避免两条通道各写一份提示词 / 映射后字段漂移。

import { z } from "zod";

import { isRecord } from "~/lib/is-record";
import type { LLMMessage } from "~/lib/llm/types";
import { PROJECT_TYPE_LABELS, isProjectType } from "./types";

// 用 `.catch` 而不是 `z.unknown().transform`：缺键 / 脏值在 zod 侧直接回落空值，
// 也让 schema 推导出的 JSON Schema 把字段标成可缺省（同 `shotBaseSchema` 的景别口径）。
const textField = z
  .string()
  .catch("")
  .transform((value) => value.trim());
const styleTagsField = z
  .array(z.unknown())
  .catch([])
  .transform((value) => {
    const tags: Array<string> = [];
    for (const tag of value) {
      if (typeof tag === "string") {
        const trimmed = tag.trim();
        if (trimmed !== "") {
          tags.push(trimmed);
        }
      }
    }
    return tags;
  });

/** 角色提取结果 schema：两条提取通道与解析器共用，字段清单的唯一出处。 */
export const characterExtractSchema = z.object({
  name: textField,
  ageGender: textField,
  appearance: textField,
  costume: textField,
  personality: textField,
  temperament: textField,
  styleTags: styleTagsField,
});

export const characterExtractListSchema = z.array(characterExtractSchema);

export type ExtractedCharacter = z.infer<typeof characterExtractSchema>;

type CharacterFieldKey = keyof typeof characterExtractSchema.shape;

type CharacterFieldSpec = { example: string | Array<string>; hint: string };

/** 每个字段在提示词里的示例值与说明；键集合与 schema 强绑定，缺字段 / 多字段都过不了类型检查。 */
const CHARACTER_FIELD_SPECS: Record<CharacterFieldKey, CharacterFieldSpec> = {
  name: { example: "角色名", hint: "角色名（必填，剧本中实际出现的名字）" },
  ageGender: { example: "年龄/性别（未知填空字符串）", hint: "年龄 / 性别；未知时填空字符串" },
  appearance: {
    example: "外貌特征（逐项写发色、发型、瞳色、体型、标志性服饰）",
    hint: "外貌特征：逐项写明发色、发型、瞳色、体型、标志性服饰，具象可辨",
  },
  costume: { example: "服装（含颜色与材质）", hint: "服装，含颜色与材质" },
  personality: { example: "性格关键词，逗号分隔", hint: "性格关键词，逗号分隔，可空字符串" },
  temperament: { example: "气质关键词，逗号分隔", hint: "气质关键词，逗号分隔，可空字符串" },
  styleTags: { example: ["画面风格标签，可空数组"], hint: "画面风格标签字符串数组，可空数组" },
};

function isCharacterFieldKey(key: string): key is CharacterFieldKey {
  return key in CHARACTER_FIELD_SPECS;
}

const CHARACTER_FIELD_KEYS = Object.keys(characterExtractSchema.shape).filter(isCharacterFieldKey);

/** 角色提取的可选上下文。 */
export type CharacterExtractPromptOptions = {
  projectType?: string;
};

/** 动画类型专属的外貌口径：与角色库特征标签提取器（发色 / 瞳色 / 发型 / 服饰）对齐。 */
export function animeCharacterAppearanceGuidance(): string {
  return `【动画类型专属指引】
- appearance 必须逐项写明：发色（如「银白色长发」）、发型、瞳色（如「金色瞳孔」）、体型、标志性服饰。
- 用特征词而非「很漂亮」「很特别」这类概括词，确保能按角色库特征标签口径解析出发色 / 瞳色并用于一致性比对。`;
}

function projectTypeLabel(projectType: string | undefined): string {
  if (isProjectType(projectType)) {
    return PROJECT_TYPE_LABELS[projectType];
  }
  return projectType === undefined || projectType === "" ? "未指定" : projectType;
}

function jsonExampleFor(key: CharacterFieldKey): string {
  return JSON.stringify(CHARACTER_FIELD_SPECS[key].example);
}

/** 由 schema 字段生成系统提示词：新增字段只需改 schema 与字段说明，提示词自动跟上。 */
export function buildCharacterExtractSystemPrompt(
  options: CharacterExtractPromptOptions = {},
): string {
  const example = CHARACTER_FIELD_KEYS.map((key) => `"${key}": ${jsonExampleFor(key)}`).join(", ");
  const hints = CHARACTER_FIELD_KEYS.map(
    (key) => `- ${key}：${CHARACTER_FIELD_SPECS[key].hint}`,
  ).join("\n");
  const lines = [
    "你是剧本分析师。用户给出一段漫剧剧本 Markdown，请从中提取所有角色卡。",
    "只输出严格 JSON 数组，不要任何额外文字或代码围栏。每个元素：",
    `{ ${example} }`,
    "字段说明：",
    hints,
    "只提取剧本中实际出现或被描述的角色，顺序按出场先后，全程使用中文。",
  ];
  if (options.projectType === "animation") {
    lines.push("", animeCharacterAppearanceGuidance());
  }
  return lines.join("\n");
}

/** 默认系统提示词（未指定项目类型时）。 */
export const CHARACTER_EXTRACT_SYSTEM = buildCharacterExtractSystemPrompt();

/** 兼容既有导出名。 */
export const EXTRACT_CHARACTERS_SYSTEM = CHARACTER_EXTRACT_SYSTEM;

const SCRIPT_SLICE_LIMIT = 8000;

/** 角色提取消息：界面通道与自主 run 共用；超长剧本截断到 8000 字符。 */
export function buildExtractCharactersMessages(
  script: string,
  options: CharacterExtractPromptOptions = {},
): Array<LLMMessage> {
  const user = [`项目类型：${projectTypeLabel(options.projectType)}`, "", "剧本全文:"];
  return [
    { role: "system", content: buildCharacterExtractSystemPrompt(options) },
    {
      role: "user",
      content: `${user.join("\n")}\n${script.slice(0, SCRIPT_SLICE_LIMIT)}`,
    },
  ];
}

/** 按统一 schema 归一单条外来角色对象；缺名字返回 null。 */
export function normalizeExtractedCharacter(raw: unknown): ExtractedCharacter | null {
  if (!isRecord(raw)) {
    return null;
  }
  const parsed = characterExtractSchema.safeParse(raw);
  if (!parsed.success || parsed.data.name === "") {
    return null;
  }
  return parsed.data;
}
