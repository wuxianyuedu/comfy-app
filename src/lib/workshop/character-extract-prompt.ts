// ── 角色提取提示词与输出 schema 的单一出处 ──
// 界面「从剧本提取角色」与自主 run 的剧本侧执行器共用本模块：
// 字段清单只在 `characterExtractSchema` 里声明一次，提示词示例与字段说明由它生成，
// 避免两条通道各写一份提示词 / 映射后字段漂移。

import { z } from "zod";

import { isRecord } from "~/lib/is-record";
import type { LLMMessage } from "~/lib/llm/types";
import { existingCharactersPromptContext } from "./prompt-context";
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
  appearanceEn: textField,
  costume: textField,
  costumeEn: textField,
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
  ageGender: {
    example: "女，25 岁",
    hint: "年龄 / 性别（必填，如「女，25 岁」；剧本未写明时按角色形象推断）",
  },
  appearance: {
    example: "银白色长发，金色瞳孔，纤细体型，白色连衣裙",
    hint: "外貌特征：逐项写明具体发色、发型、瞳色、体型、标志性服饰（填具体特征，不要照抄字段名或本说明）",
  },
  appearanceEn: {
    example: "silver long hair, golden eyes, slender build",
    hint: "英文外貌描述（英文 tag / 短语，逐项对应 appearance：发色、发型、瞳色、体型等，给模型用）",
  },
  costume: {
    example: "白色棉质连衣裙，腰系深蓝缎带",
    hint: "服装：具体颜色、材质与款式（填具体内容，不要照抄字段名或本说明）",
  },
  costumeEn: {
    example: "white blouse, dark pleated skirt",
    hint: "英文服装描述（英文 tag / 短语，含颜色与材质，给模型用）",
  },
  personality: { example: "性格关键词，逗号分隔", hint: "性格关键词，逗号分隔，可空字符串" },
  temperament: { example: "气质关键词，逗号分隔", hint: "气质关键词，逗号分隔，可空字符串" },
  styleTags: { example: ["画面风格标签，可空数组"], hint: "画面风格标签字符串数组，可空数组" },
};

function isCharacterFieldKey(key: string): key is CharacterFieldKey {
  return key in CHARACTER_FIELD_SPECS;
}

const CHARACTER_FIELD_KEYS = Object.keys(characterExtractSchema.shape).filter(isCharacterFieldKey);

const CHARACTER_PLACEHOLDER_WORDS = [
  "发色",
  "发型",
  "瞳色",
  "体型",
  "标志性服饰",
  "外貌特征",
  "服装",
  "年龄",
  "性别",
  "年龄/性别",
  "未知",
  "待补充",
  "待定",
];

const TOKEN_SPLIT_RE = /[\s,，、;；/|()（）【】[\]]+/;
const NON_WORD_RE = /[^\p{L}\p{N}]/gu;

function normalizeForCompare(value: string): string {
  return value.replaceAll(NON_WORD_RE, "");
}

function fieldHintValues(): Set<string> {
  const values = new Set<string>();
  for (const key of CHARACTER_FIELD_KEYS) {
    values.add(normalizeForCompare(key));
    const spec = CHARACTER_FIELD_SPECS[key];
    values.add(normalizeForCompare(spec.hint));
  }
  for (const word of CHARACTER_PLACEHOLDER_WORDS) {
    values.add(normalizeForCompare(word));
  }
  return values;
}

const FIELD_HINT_VALUES = fieldHintValues();

function placeholderTokensOf(value: string): Array<string> {
  const found: Array<string> = [];
  for (const token of value.split(TOKEN_SPLIT_RE)) {
    const trimmed = token.trim();
    if (trimmed !== "" && CHARACTER_PLACEHOLDER_WORDS.includes(trimmed)) {
      found.push(trimmed);
    }
  }
  return found;
}

function meaningfulLengthOf(value: string): number {
  let stripped = value;
  for (const word of CHARACTER_PLACEHOLDER_WORDS) {
    stripped = stripped.replaceAll(word, "");
  }
  return normalizeForCompare(stripped).length;
}

/** 单张角色卡的最低信息量问题清单（空数组 = 达标）。 */
export function characterCardIssues(card: ExtractedCharacter): Array<string> {
  const issues: Array<string> = [];
  const ageGender = card.ageGender.trim();
  if (ageGender === "") {
    issues.push("ageGender 缺失（必填）");
  } else if (
    FIELD_HINT_VALUES.has(normalizeForCompare(ageGender)) ||
    placeholderTokensOf(ageGender).length > 0
  ) {
    issues.push("ageGender 是占位词或字段说明，未填实际年龄 / 性别");
  }
  for (const field of ["appearance", "costume"] as const) {
    const value = card[field].trim();
    if (value === "") {
      issues.push(`${field} 缺失`);
      continue;
    }
    if (FIELD_HINT_VALUES.has(normalizeForCompare(value))) {
      issues.push(`${field} 等于字段说明，未填实际内容`);
      continue;
    }
    const placeholders = placeholderTokensOf(value);
    if (placeholders.length > 0) {
      const unique = [...new Set(placeholders)];
      issues.push(`${field} 含占位词「${unique.join("、")}」`);
      continue;
    }
    if (meaningfulLengthOf(value) < 2) {
      issues.push(`${field} 信息量不足（至少需要具体特征描述）`);
    }
  }
  return issues;
}

export type ExtractedCharacterInspection = {
  character: ExtractedCharacter | null;
  issues: Array<string>;
  name: string;
};

/** 检查单条外来角色对象：返回归一后的角色（仅达标时）与逐字段问题。 */
export function inspectExtractedCharacter(raw: unknown): ExtractedCharacterInspection {
  if (!isRecord(raw)) {
    return { character: null, issues: ["角色条目不是对象"], name: "" };
  }
  const rawName = typeof raw["name"] === "string" ? raw["name"].trim() : "";
  const parsed = characterExtractSchema.safeParse(raw);
  if (!parsed.success) {
    return { character: null, issues: ["角色字段形状不合法"], name: rawName };
  }
  if (parsed.data.name === "") {
    return { character: null, issues: ["name 缺失（必填）"], name: "" };
  }
  const issues = characterCardIssues(parsed.data);
  return {
    character: issues.length === 0 ? parsed.data : null,
    issues,
    name: parsed.data.name,
  };
}

export type CharacterCardIssue = { issues: Array<string>; name: string };

/** 批量校验归一后的角色卡：返回有问题的角色及其问题清单（空数组 = 全部达标）。 */
export function checkExtractedCharacters(
  items: ReadonlyArray<ExtractedCharacter>,
): Array<CharacterCardIssue> {
  const issues: Array<CharacterCardIssue> = [];
  for (const item of items) {
    const itemIssues = characterCardIssues(item);
    if (itemIssues.length > 0) {
      issues.push({ name: item.name.trim() || "(未命名)", issues: itemIssues });
    }
  }
  return issues;
}

/** 把逐角色问题清单拼成可回给模型 / 用户的文本。 */
export function formatCharacterIssues(issues: ReadonlyArray<CharacterCardIssue>): string {
  return issues.map((item) => `${item.name}：${item.issues.join("；")}`).join("；");
}

/** 带反馈重试一次：首次不达标时把问题字段点名回给模型，仍不达标则拒绝入库并列出问题。 */
export async function runCharacterExtractionWithRetry<T>(input: {
  attempt: (feedback?: string) => Promise<{ issues: Array<CharacterCardIssue>; items: Array<T> }>;
}): Promise<Array<T>> {
  const first = await input.attempt();
  if (first.issues.length === 0) {
    return first.items;
  }
  const second = await input.attempt(formatCharacterIssues(first.issues));
  if (second.issues.length === 0) {
    return second.items;
  }
  throw new Error(
    `角色卡提取未通过最低信息量校验，已拒绝入库：${formatCharacterIssues(second.issues)}`,
  );
}

/** 角色提取的可选上下文。 */
export type CharacterExtractPromptOptions = {
  /** 已有角色卡（姓名 / 外貌 / 服装 / 气质）；提取时沿用，避免另创冲突设定。 */
  characters?: ReadonlyArray<unknown> | undefined;
  /** 上一次提取未通过校验时的逐角色问题清单；有值时要求模型只修正这些问题后重试。 */
  feedback?: string | undefined;
  /** 分批提取时的批次范围说明（如「第 1-2 场」）。 */
  partLabel?: string;
  /** 上一场两句话梗概，帮助跨批保持人物设定连贯。 */
  previousSummary?: string;
  projectType?: string | undefined;
  /** Skill 风格约束片段：角色外貌 / 服装 / 风格标签须体现该风格。 */
  stylePrompt?: string;
  /** 视觉圣经（已知设定，含角色识别色）；提取时作为已知设定喂给模型，不得凭空编造。 */
  visualBible?: string | undefined;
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
    "只提取剧本中实际出现或被描述的角色，顺序按出场先后。中文字段（name / ageGender / appearance / costume / personality / temperament）全程使用中文；appearanceEn / costumeEn 用英文，与对应中文字段逐项对齐。",
  ];
  if (options.projectType === "animation") {
    lines.push("", animeCharacterAppearanceGuidance());
  }
  if (options.stylePrompt !== undefined && options.stylePrompt.trim() !== "") {
    lines.push(
      "",
      `Skill 风格约束：${options.stylePrompt.trim()}（外貌 / 服装 / 气质需体现该风格）`,
    );
  }
  const visualBible = options.visualBible?.trim() ?? "";
  if (visualBible !== "") {
    lines.push(
      "",
      `视觉圣经（已知设定，含角色识别色；提取角色卡时须沿用角色识别色、服装、场景、时段与禁止项，与剧本冲突时以圣经为准，不得编造与圣经冲突的识别色）：${visualBible}`,
    );
  }
  const existingCharacters = existingCharactersPromptContext(options.characters);
  if (existingCharacters !== "") {
    lines.push("", existingCharacters);
  }
  const feedback = options.feedback?.trim() ?? "";
  if (feedback !== "") {
    lines.push(
      "",
      "上次输出未通过最低信息量校验。请只修正以下问题后重新输出完整 JSON 数组（不要解释）：",
      feedback,
      "要求：每个角色必须有 name、ageGender、appearance、costume；ageGender 必填；appearance / costume 必须写具体特征，不得等于字段说明，不得包含「发色 / 发型 / 瞳色 / 体型」这类占位词。",
    );
  }
  return lines.join("\n");
}

/** 默认系统提示词（未指定项目类型时）。 */
export const CHARACTER_EXTRACT_SYSTEM = buildCharacterExtractSystemPrompt();

/** 兼容既有导出名。 */
export const EXTRACT_CHARACTERS_SYSTEM = CHARACTER_EXTRACT_SYSTEM;

/** 角色提取消息：界面通道与自主 run 共用；超长剧本由 `script-parser` 按场景装批，不再静默截断。 */
export function buildExtractCharactersMessages(
  script: string,
  options: CharacterExtractPromptOptions = {},
): Array<LLMMessage> {
  const header = [`项目类型：${projectTypeLabel(options.projectType)}`];
  if (options.partLabel) {
    header.push(`本批范围：${options.partLabel}`);
  }
  if (options.previousSummary) {
    header.push(`前情摘要（上一场）：${options.previousSummary}`);
  }
  if (options.stylePrompt !== undefined && options.stylePrompt.trim() !== "") {
    header.push(`Skill 风格约束：${options.stylePrompt.trim()}`);
  }
  const visualBible = options.visualBible?.trim() ?? "";
  if (visualBible !== "") {
    header.push(`视觉圣经（已知设定，含角色识别色；冲突时以圣经为准）：${visualBible}`);
  }
  const existingCharacters = existingCharactersPromptContext(options.characters);
  if (existingCharacters !== "") {
    header.push(existingCharacters);
  }
  const feedback = options.feedback?.trim() ?? "";
  if (feedback !== "") {
    header.push(`上次提取未通过校验，请修正以下问题：${feedback}`);
  }
  header.push("", options.partLabel ? "本批剧本:" : "剧本全文:");
  return [
    { role: "system", content: buildCharacterExtractSystemPrompt(options) },
    {
      role: "user",
      content: `${header.join("\n")}\n${script}`,
    },
  ];
}

/** 按统一 schema 归一单条外来角色对象；缺名字或未过最低信息量闸返回 null。 */
export function normalizeExtractedCharacter(raw: unknown): ExtractedCharacter | null {
  return inspectExtractedCharacter(raw).character;
}

/** 合并多批提取结果：同名角色只留一条，后出现的批次只补前批为空的字段并合并风格标签。 */
export function mergeExtractedCharacters(
  items: ReadonlyArray<ExtractedCharacter>,
): Array<ExtractedCharacter> {
  const byName = new Map<string, ExtractedCharacter>();
  for (const item of items) {
    const name = item.name.trim();
    if (name === "") {
      continue;
    }
    const existing = byName.get(name);
    if (existing === undefined) {
      byName.set(name, { ...item, name });
      continue;
    }
    byName.set(name, {
      name,
      ageGender: existing.ageGender || item.ageGender,
      appearance: existing.appearance || item.appearance,
      appearanceEn: existing.appearanceEn || item.appearanceEn,
      costume: existing.costume || item.costume,
      costumeEn: existing.costumeEn || item.costumeEn,
      personality: existing.personality || item.personality,
      temperament: existing.temperament || item.temperament,
      styleTags: [...new Set([...existing.styleTags, ...item.styleTags])],
    });
  }
  return [...byName.values()];
}
