/**
 * Skill 策略（Policy）绑定纯函数（ISSUE #5516 / G-AG / #5486）：版本化 Policy 按项目 / 系列绑定。
 *
 *   ① `skillPolicyFor`：按「项目 + 系列 > 单维 > 全局默认」的优先级解析生效策略，同级取最高版本；
 *   ② `skillPolicyChain`：返回命中的策略链（同优先级排序），用于变更追溯；
 *   ③ `skillPolicyForSkill` / `stageSkillPolicy`：把 `skill` 记录解析成阶段级策略
 *      （提示词片段 / 负向词 / 参数 / 评审阈值 / 候选与定妆照张数 / 模型），阶段未覆盖时
 *      逐级回落到 skill 根配置或项目默认，并在 `source` / `fallbackReason` 里明示。
 *
 * 纯函数口径：只吃只读策略表与范围，吐生效策略 / 命中链；Policy 复用既有 Skill 体系，不新建第二套，
 * run 状态流转仍以现有 run 引擎为唯一事实源（MCP 只做薄适配）。
 */

/** 可版本化的 Skill 策略快照（风格 / 镜头策略 / 质量阈值 / 模型选择）。 */
export type SkillPolicy = {
  /** 模型选择快照（阶段 → 模型）。 */
  modelSelection?: Record<string, string>;
  /** 绑定项目 id；空串 = 不限项目（全局 / 系列级）。 */
  projectId: string;
  /** 质量阈值快照（阈值名 → 数值）。 */
  qualityThresholds?: Record<string, number>;
  /** 绑定系列 id；空串 = 不限系列（全局 / 项目级）。 */
  seriesId: string;
  /** 镜头策略 Skill。 */
  shotStrategySkill?: string;
  /** 风格 Skill。 */
  styleSkill?: string;
  /** 策略版本号（单调递增；变更不改既有 run）。 */
  version: number;
};

/** 解析范围（项目 / 系列 id 缺省 = 空串，命中全局默认策略）。 */
export type SkillPolicyScope = {
  projectId?: string;
  seriesId?: string;
};

function bindingScore(policy: SkillPolicy): number {
  return (policy.projectId === "" ? 0 : 1) + (policy.seriesId === "" ? 0 : 1);
}

function comparePolicies(a: SkillPolicy, b: SkillPolicy): number {
  return bindingScore(b) - bindingScore(a) || b.version - a.version;
}

/**
 * 命中链：projectId / seriesId 空串 = 不限该维度；同优先级按版本降序（便于追溯变更）。
 */
export function skillPolicyChain(
  policies: ReadonlyArray<SkillPolicy>,
  scope: SkillPolicyScope,
): Array<SkillPolicy> {
  const projectId = scope.projectId ?? "";
  const seriesId = scope.seriesId ?? "";
  return policies
    .filter(
      (policy) =>
        (policy.projectId === "" || policy.projectId === projectId) &&
        (policy.seriesId === "" || policy.seriesId === seriesId),
    )
    .sort(comparePolicies);
}

/** 生效策略：命中链里的第一条（最具体 + 最高版本）；无命中返回 null 交给调用方用默认口径。 */
export function skillPolicyFor(
  policies: ReadonlyArray<SkillPolicy>,
  scope: SkillPolicyScope,
): SkillPolicy | null {
  return skillPolicyChain(policies, scope)[0] ?? null;
}
