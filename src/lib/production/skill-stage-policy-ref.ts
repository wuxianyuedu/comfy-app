/**
 * 阶段策略到既有 `StyleRef` / 尺寸表达的适配（从 skill-stage-policy.ts 拆出，
 * 守住 max-lines 400 行预算；只做形状转换，不重新解析）。
 */
import { sizeSpecFromDims, type SizeSpec } from "~/lib/media/size-presets";
import type { StageSkillPolicy } from "./skill-stage-policy";

/** 把阶段策略转成 `StyleRef` 形状（供 `buildShotPrompt` / `buildCharacterPrompt` 复用风格模板）。 */
export function stagePolicyAsStyleRef(policy: StageSkillPolicy): {
  defaultParams?: Record<string, unknown>;
  icon: string;
  name: string;
  negativePrompt?: string;
  promptTemplate: string;
  slug: string;
} | null {
  if (policy.skillSlug === "" || (policy.promptFragment === "" && policy.negativePrompt === "")) {
    return null;
  }
  return {
    icon: "sparkles",
    name: policy.skillName || policy.skillSlug,
    slug: policy.skillSlug,
    promptTemplate: policy.promptFragment,
    ...(policy.negativePrompt === "" ? {} : { negativePrompt: policy.negativePrompt }),
    ...(Object.keys(policy.params).length === 0 ? {} : { defaultParams: policy.params }),
  };
}

/** 阶段参数里的宽高（若给了 width / height）转成统一的 SizeSpec；缺项返回 null。 */
export function stagePolicySize(policy: StageSkillPolicy): SizeSpec | null {
  const { width, height } = policy.params;
  if (
    typeof width !== "number" ||
    typeof height !== "number" ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return null;
  }
  return sizeSpecFromDims(width, height);
}
