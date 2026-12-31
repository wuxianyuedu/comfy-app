/**
 * 分镜提示词的覆盖口径：`prompt` 默认由模板派生，但人 / AI
 * 显式写入后带 `promptOverridden: true`，重算时必须保留；只有影响提示词的
 * 基础字段（描述 / 景别 / 出场角色）变化时才清除覆盖并恢复派生。
 */
export type OverrideShot = { prompt: string; promptOverridden?: boolean | undefined };

const PROMPT_INVALIDATING_FIELDS = [
  "cameraAngle",
  "description",
  "shotType",
  "characterIds",
] as const;

/** 覆盖写入的补丁形状；`nextPromptOverride`（公开函数）的入参引用它 ⇒ 导出。 */
export type PromptPatch = Partial<{
  cameraAngle: string | undefined;
  characterIds: Array<string>;
  description: string;
  prompt: string;
  shotType: string;
}>;

/** 一次 patch 之后 `promptOverridden` 应取的值；无关字段的 patch 保持原标记。 */
export function nextPromptOverride(
  current: boolean | undefined,
  patch: PromptPatch,
): boolean | undefined {
  if (typeof patch.prompt === "string") {
    return true;
  }
  if (PROMPT_INVALIDATING_FIELDS.some((field) => patch[field] !== undefined)) {
    return false;
  }
  return current;
}

/** 重算时二选一：显式覆盖值优先，否则用模板刚派生出的 prompt。 */
export function resolveShotPrompt(shot: OverrideShot, derived: string): string {
  return shot.promptOverridden === true ? shot.prompt : derived;
}

/** MCP 写侧入参归一：仅显式 `promptOverridden:true` 且非空 `prompt` 才保留覆盖值。 */
export function normalizeShotPromptInput<
  T extends { prompt?: string | undefined; promptOverridden?: boolean | undefined },
>(
  shot: T,
): Omit<T, "prompt"> & { negativePrompt: string; prompt: string; promptOverridden: boolean } {
  const prompt = typeof shot.prompt === "string" ? shot.prompt : "";
  const keep = shot.promptOverridden === true && prompt.trim() !== "";
  return { ...shot, prompt: keep ? prompt : "", promptOverridden: keep, negativePrompt: "" };
}
