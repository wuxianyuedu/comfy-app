// ── 创作提示词共享上下文：视觉圣经与已有角色卡 ──
// 剧本 / 角色提取 / 分镜三段的 LLM 入参都要带同一份硬约束，避免各通道各拼一份漂移。
import { asRecord } from "~/lib/is-record";

export type CreationContextMeta = {
  negativeExtra?: string | null | undefined;
  visualBible?: string | null | undefined;
};

/** 视觉圣经与额外负面清单的提示词段落；冲突时一律以圣经为准。 */
export function visualBiblePromptContext(meta: CreationContextMeta | undefined): string {
  const bible = meta?.visualBible?.trim() ?? "";
  const negative = meta?.negativeExtra?.trim() ?? "";
  if (bible === "" && negative === "") {
    return "";
  }
  const lines: Array<string> = [];
  if (bible !== "") {
    lines.push(
      "视觉圣经（硬约束：角色识别色、场景、时段、禁止项均以圣经为准；与剧本或已有角色卡冲突时覆盖）：",
      bible,
    );
  }
  if (negative !== "") {
    lines.push(`额外负面清单（不得出现在画面与设定中）：${negative}`);
  }
  return lines.join("\n");
}

function fieldText(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value.trim() : "";
}

/** 已有角色卡的精简提示词段落；与视觉圣经冲突时以圣经为准。 */
export function existingCharactersPromptContext(
  characters: ReadonlyArray<unknown> | undefined,
): string {
  if (characters === undefined || characters.length === 0) {
    return "";
  }
  const lines: Array<string> = [];
  for (const raw of characters) {
    const record = asRecord(raw);
    if (record === null) {
      continue;
    }
    const name = fieldText(record, "name");
    if (name === "") {
      continue;
    }
    const fields: Array<string> = [];
    const ageGender = fieldText(record, "ageGender");
    if (ageGender !== "") {
      fields.push(`年龄/性别：${ageGender}`);
    }
    const appearance = fieldText(record, "appearance");
    if (appearance !== "") {
      fields.push(`外貌：${appearance}`);
    }
    const costume = fieldText(record, "costume");
    if (costume !== "") {
      fields.push(`服装：${costume}`);
    }
    const personality = fieldText(record, "personality");
    if (personality !== "") {
      fields.push(`性格：${personality}`);
    }
    const temperament = fieldText(record, "temperament");
    if (temperament !== "") {
      fields.push(`气质：${temperament}`);
    }
    lines.push(fields.length === 0 ? `- ${name}` : `- ${name}（${fields.join("；")}）`);
  }
  if (lines.length === 0) {
    return "";
  }
  return ["已有角色卡（姓名、外貌、服装必须沿用；与视觉圣经冲突时以圣经为准）：", ...lines].join(
    "\n",
  );
}

/** 合并视觉圣经与已有角色卡段落，空段落自动省略。 */
export function creationContextPrompt(
  meta: CreationContextMeta | undefined,
  characters?: ReadonlyArray<unknown>,
): string {
  return [visualBiblePromptContext(meta), existingCharactersPromptContext(characters)]
    .filter((part) => part !== "")
    .join("\n\n");
}
