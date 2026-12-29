/**
 * 角色定妆照（身份参考图）的统一生成口径：方言编译 + 固定立绘约束 + 竖版画幅。
 * 界面定妆照、自主 run 的定妆照、工坊媒体服务角色生图三处共用，避免各自漂移。
 */
import type { SizeSpec } from "~/lib/media/size-presets";
import { appendPortraitConstraints, PORTRAIT_CONSTRAINTS } from "./prompt-builder";
import { compileCharacterModelPrompt, type CharacterModelPromptInput } from "./prompt-compiler";
import type { Character } from "./types";

export { appendPortraitConstraints, PORTRAIT_CONSTRAINTS };

/** 定妆照默认尺寸：竖版 2:3、1M 像素、64 对齐；不跟成片画幅（16:9）走。 */
export const PORTRAIT_SIZE: SizeSpec = {
  ratio: "2:3",
  clarity: "1M",
  multiple: 64,
};

type PortraitCharacter = Partial<Pick<Character, "personality" | "temperament">>;

/** 旧数据里的 `positivePrompt` 可能带 `mood: 性格, 气质`：按当前角色卡字段精确摘掉整段。 */
function withoutMoodClause(prompt: string, character: PortraitCharacter): string {
  const mood = [character.personality, character.temperament]
    .map((value) => (typeof value === "string" ? value.trim() : ""))
    .filter((value) => value !== "")
    .join(", ");
  if (mood === "") {
    return prompt;
  }
  const clause = `mood: ${mood}`;
  return prompt.replace(`${clause}, `, "").replace(`, ${clause}`, "").replace(clause, "");
}

/** 角色定妆照模型提示词：身份/风格按方言编译 + 固定立绘约束，且不含 mood 词。 */
export function compileCharacterPortraitPrompt(input: CharacterModelPromptInput): string {
  const compiled = withoutMoodClause(compileCharacterModelPrompt(input), input.character);
  return appendPortraitConstraints(compiled);
}
