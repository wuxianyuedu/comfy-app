/**
 * 自主 run 的 Skill 阶段策略加载（server-only）：
 *   按 run 选定的 skillSlug（兼容旧 styleSlug）查 skill 记录，再经纯函数 `stageSkillPolicy`
 *   解析该阶段策略。查不到 skill 时不静默：返回明确 `fallbackReason` 与默认口径。
 */
import "server-only";

import { logger } from "~/lib/core/logger";
import { skillRepository } from "~/lib/core/repository";
import type { SkillPolicyScope } from "~/lib/production/skill-policy";
import {
  stageSkillPolicy,
  type SkillPolicyStage,
  type StageSkillPolicy,
} from "~/lib/production/skill-stage-policy";
import type { ProductionRun } from "~/lib/production/run-types";

/** run 请求的 skill slug：新字段优先，旧 run 的 styleSlug 作为兼容回落。 */
export function runRequestedSkillSlug(run: Pick<ProductionRun, "skillSlug" | "styleSlug">): string {
  const explicit = run.skillSlug.trim();
  return explicit === "" ? run.styleSlug.trim() : explicit;
}

/** 把阶段策略拼成可注入 LLM 文本的风格约束块（空策略返回空串）。 */
export function skillPromptBlock(policy: StageSkillPolicy): string {
  if (policy.promptFragment === "") {
    return "";
  }
  const name = policy.skillName || policy.skillSlug;
  return `\n\n【Skill 风格约束（${name}）】\n${policy.promptFragment}`;
}

/** 解析本次 run 在某阶段的生效策略；skill 缺失 / 未覆盖时回落并写明原因。 */
export async function resolveRunStagePolicy(
  run: Pick<ProductionRun, "skillSlug" | "styleSlug">,
  stage: SkillPolicyStage,
  scope: SkillPolicyScope = {},
): Promise<StageSkillPolicy> {
  const requested = runRequestedSkillSlug(run);
  if (requested === "") {
    return stageSkillPolicy(null, stage, scope);
  }
  const skill = await skillRepository.findBySlug(requested);
  if (!skill) {
    logger.warn(`[run] skill ${requested} 不存在或已停用，${stage} 阶段回落项目默认口径`);
    const fallback = stageSkillPolicy(null, stage, scope);
    return {
      ...fallback,
      fallbackReason: `skill ${requested} 不存在或已停用，使用项目默认口径`,
      skillName: requested,
      skillSlug: requested,
    };
  }
  return stageSkillPolicy(skill, stage, scope);
}
