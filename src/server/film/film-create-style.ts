/** 建片的风格锚与项目提示词附加项解析（从 film-create 拆出，守住文件行数上限）。 */
import { skillRepository } from "~/lib/core/repository";

export type StyleInput = {
  negativeExtra?: string | null | undefined;
  styleSlug?: string | null | undefined;
  visualBible?: string | null | undefined;
};

/** 风格锚（skill slug）→ 提示词 / 负面；查不到只保留 slug 不报错。 */
export async function resolveStyleAnchor(styleSlug?: string | null): Promise<{
  negative?: string | undefined;
  prompt?: string | undefined;
}> {
  if (styleSlug === undefined || styleSlug === null || styleSlug === "") {
    return {};
  }
  const skill = await skillRepository.findBySlug(styleSlug);
  if (!skill) {
    return {};
  }
  return { prompt: skill.promptTemplate || undefined, negative: skill.negativePrompt ?? undefined };
}

/** 风格锚 + 视觉圣经 / 负面清单 → 剧本分镜提示词附加项。 */
export async function resolveCreateFilmStyle(
  input: StyleInput,
): Promise<{ styleNegative?: string | undefined; stylePrompt?: string | undefined }> {
  const anchor = await resolveStyleAnchor(input.styleSlug);
  const visualBible = input.visualBible?.trim() ?? "";
  const negativeExtra = input.negativeExtra?.trim() ?? "";
  return {
    stylePrompt: [anchor.prompt, visualBible].filter(Boolean).join(", ") || undefined,
    styleNegative: [anchor.negative, negativeExtra].filter(Boolean).join(", ") || undefined,
  };
}

/** 项目建片的提示词附加项：入参优先，缺省沿用 production 同名列。 */
export async function resolveProjectPromptExtras(
  input: StyleInput,
  row: { negativeExtra?: string | null; visualBible?: string | null } | null,
): Promise<{ negativeExtra: string; visualBible: string }> {
  const base = {
    visualBible: input.visualBible ?? row?.visualBible ?? "",
    negativeExtra: input.negativeExtra ?? row?.negativeExtra ?? "",
  };
  const style = await resolveStyleAnchor(input.styleSlug);
  return {
    visualBible: [style.prompt, base.visualBible.trim()].filter(Boolean).join(", "),
    negativeExtra: [style.negative, base.negativeExtra.trim()].filter(Boolean).join(", "),
  };
}
