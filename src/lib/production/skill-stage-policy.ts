/**
 * Skill 阶段策略解析（FR-AG-03）：把 `skill` 记录解析成阶段级策略
 * （提示词片段 / 负向词 / 参数 / 评审阈值 / 候选与定妆照张数 / 模型），
 * 阶段覆盖 > skill 根配置 > 项目默认，并在 `source` / `fallbackReason` 里明示回落。
 *
 * 纯函数口径：只吃只读策略源，不碰 DB / IO；run 侧加载见 `server/agent/run-skill-policy.ts`。
 */
import { asRecord } from "~/lib/is-record";
import { PRODUCTION_STAGES } from "./progress";
import { skillPolicyChain, type SkillPolicy, type SkillPolicyScope } from "./skill-policy";

/** 阶段策略覆盖的阶段词表：与工坊六阶段一致，另加 review（评审阈值 / 重试轮数）。 */
export const SKILL_POLICY_STAGES = [...PRODUCTION_STAGES, "review"] as const;
export type SkillPolicyStage = (typeof SKILL_POLICY_STAGES)[number];

/** skill.defaultParams.stages[stage] 的受控形状（全部可选；未给回落根配置）。 */
export type SkillStagePolicyConfig = {
  candidateCount?: number;
  maxRetry?: number;
  model?: string;
  negativePrompt?: string;
  params?: Record<string, unknown>;
  portraitCount?: number;
  promptFragment?: string;
  reviewThreshold?: number;
};

/** 解析策略所需的 Skill 记录最小形状（与 `skill` 表行结构兼容）。 */
export type SkillPolicySource = {
  defaultParams?: unknown;
  name?: string | null;
  negativePrompt?: string | null;
  promptTemplate?: string | null;
  recommendedModel?: string | null;
  slug?: string | null;
};

/** 解析后的阶段策略：缺省值明确标为 null / 空串，由调用方按既有默认口径回落。 */
export type StageSkillPolicy = {
  candidateCount: number | null;
  /** 为何落到当前来源（`stage` 为空串；`root` / `default` 写明回落原因）。 */
  fallbackReason: string;
  maxRetry: number | null;
  model: string | null;
  negativePrompt: string;
  params: Record<string, unknown>;
  portraitCount: number | null;
  promptFragment: string;
  reviewThreshold: number | null;
  skillName: string;
  skillSlug: string;
  source: "default" | "root" | "stage";
  stage: SkillPolicyStage;
};

const STAGE_ALIASES: Record<string, SkillPolicyStage> = {
  characters: "character",
  film: "render",
  images: "shots",
  videos: "video",
};

const CONTROL_PARAM_KEYS = new Set([
  "candidateCount",
  "candidates",
  "maxRetry",
  "modelSelection",
  "negativePrompt",
  "params",
  "portraitCount",
  "promptFragment",
  "qualityThresholds",
  "reviewThreshold",
  "shotStrategySkill",
  "stages",
  "stylePrompt",
  "threshold",
]);

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function positiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function nonNegativeInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : null;
}

/** 阶段名归一：兼容复数 / film 等别名；认不出返回 null。 */
export function resolveSkillPolicyStage(stage: string): SkillPolicyStage | null {
  const normalized = stage.trim().toLowerCase();
  if (Object.hasOwn(STAGE_ALIASES, normalized)) {
    return STAGE_ALIASES[normalized] ?? null;
  }
  return SKILL_POLICY_STAGES.find((candidate) => candidate === normalized) ?? null;
}

/** 把画风模板里的 `{subject}` 占位与脏逗号收成可读片段（提示词里作为风格约束注入）。 */
export function stylePromptFragment(promptTemplate: unknown): string {
  const template = textOf(promptTemplate);
  if (template === "") {
    return "";
  }
  return template
    .replaceAll("{subject}", " ")
    .split(/[,，]/)
    .map((piece) => piece.replaceAll(/\s+/g, " ").trim())
    .filter((piece) => piece !== "")
    .join(", ");
}

function readStringMap(raw: unknown): Record<string, string> | undefined {
  const rec = asRecord(raw);
  if (!rec) {
    return undefined;
  }
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(rec)) {
    const text = textOf(value);
    if (key.trim() !== "" && text !== "") {
      out[key.trim()] = text;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function readNumberMap(raw: unknown): Record<string, number> | undefined {
  const rec = asRecord(raw);
  if (!rec) {
    return undefined;
  }
  const out: Record<string, number> = {};
  for (const [key, value] of Object.entries(rec)) {
    const number = positiveNumber(value);
    if (key.trim() !== "" && number !== null) {
      out[key.trim()] = number;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function firstText(rec: Record<string, unknown>, keys: Array<string>): string {
  for (const key of keys) {
    const text = textOf(rec[key]);
    if (text !== "") {
      return text;
    }
  }
  return "";
}

function firstPositive(...values: Array<unknown>): number | null {
  for (const value of values) {
    const number = positiveNumber(value);
    if (number !== null) {
      return number;
    }
  }
  return null;
}

function firstNonNegative(...values: Array<unknown>): number | null {
  for (const value of values) {
    const number = nonNegativeInteger(value);
    if (number !== null) {
      return number;
    }
  }
  return null;
}

function readStageTextConfig(rec: Record<string, unknown>): SkillStagePolicyConfig {
  const prompt = firstText(rec, ["promptFragment", "prompt", "stylePrompt"]);
  const negative = firstText(rec, ["negativePrompt", "negative"]);
  const model = textOf(rec["model"]);
  return {
    ...(prompt === "" ? {} : { promptFragment: prompt }),
    ...(negative === "" ? {} : { negativePrompt: negative }),
    ...(model === "" ? {} : { model }),
  };
}

function readStageNumberConfig(rec: Record<string, unknown>): SkillStagePolicyConfig {
  const reviewThreshold = firstPositive(rec["reviewThreshold"], rec["threshold"]);
  const maxRetry = nonNegativeInteger(rec["maxRetry"]);
  const candidateCount = firstNonNegative(rec["candidateCount"], rec["candidates"]);
  const portraitCount = nonNegativeInteger(rec["portraitCount"]);
  return {
    ...(reviewThreshold === null ? {} : { reviewThreshold }),
    ...(maxRetry === null ? {} : { maxRetry }),
    ...(candidateCount === null ? {} : { candidateCount }),
    ...(portraitCount === null ? {} : { portraitCount }),
  };
}

function readStageConfig(raw: unknown): SkillStagePolicyConfig | null {
  const rec = asRecord(raw);
  if (!rec) {
    return null;
  }
  const params = asRecord(rec["params"]);
  const config: SkillStagePolicyConfig = {
    ...readStageTextConfig(rec),
    ...readStageNumberConfig(rec),
    ...(params === null ? {} : { params }),
  };
  return Object.keys(config).length > 0 ? config : null;
}

function readStagePolicies(
  defaults: Record<string, unknown>,
): Partial<Record<SkillPolicyStage, SkillStagePolicyConfig>> {
  const rawStages = asRecord(defaults["stages"]);
  if (!rawStages) {
    return {};
  }
  const out: Partial<Record<SkillPolicyStage, SkillStagePolicyConfig>> = {};
  for (const [key, value] of Object.entries(rawStages)) {
    const stage = resolveSkillPolicyStage(key);
    const config = readStageConfig(value);
    if (stage !== null && config !== null) {
      out[stage] = config;
    }
  }
  return out;
}

function rootGenerationParams(defaults: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(defaults)) {
    if (CONTROL_PARAM_KEYS.has(key) || value === undefined) {
      continue;
    }
    out[key] = value;
  }
  return out;
}

/**
 * 把一个 Skill 记录包成 `SkillPolicy` 并走 `skillPolicyChain` 解析生效策略
 * （当前仅一条全局绑定；项目 / 系列级策略表接入时沿用同一优先级）。
 */
export function skillPolicyForSkill(
  skill: SkillPolicySource | null | undefined,
  scope: SkillPolicyScope = {},
): SkillPolicy | null {
  const slug = textOf(skill?.slug);
  if (skill === null || skill === undefined || slug === "") {
    return null;
  }
  const defaults = asRecord(skill.defaultParams) ?? {};
  const modelSelection = readStringMap(defaults["modelSelection"]);
  const qualityThresholds = readNumberMap(defaults["qualityThresholds"]);
  const shotStrategySkill = textOf(defaults["shotStrategySkill"]);
  const policy: SkillPolicy = {
    projectId: "",
    seriesId: "",
    version: 1,
    styleSkill: slug,
    ...(shotStrategySkill === "" ? {} : { shotStrategySkill }),
    ...(modelSelection === undefined ? {} : { modelSelection }),
    ...(qualityThresholds === undefined ? {} : { qualityThresholds }),
  };
  return skillPolicyChain([policy], scope)[0] ?? null;
}

function emptyStagePolicy(stage: SkillPolicyStage, reason: string): StageSkillPolicy {
  return {
    candidateCount: null,
    fallbackReason: reason,
    maxRetry: null,
    model: null,
    negativePrompt: "",
    params: {},
    portraitCount: null,
    promptFragment: "",
    reviewThreshold: null,
    skillName: "",
    skillSlug: "",
    source: "default",
    stage,
  };
}

type RootStageConfig = {
  candidateCount: number | null;
  maxRetry: number | null;
  model: string | null;
  negativePrompt: string;
  params: Record<string, unknown>;
  portraitCount: number | null;
  promptFragment: string;
  reviewThreshold: number | null;
};

function rootModelOf(
  skill: SkillPolicySource,
  modelSelection: Record<string, string> | undefined,
  stage: SkillPolicyStage,
): string | null {
  const selected = modelSelection?.[stage] ?? modelSelection?.["default"] ?? null;
  if (selected !== null) {
    return selected;
  }
  const recommended = textOf(skill.recommendedModel);
  return recommended === "" ? null : recommended;
}

function rootThresholdOf(
  defaults: Record<string, unknown>,
  thresholds: Record<string, number> | undefined,
): number | null {
  return firstPositive(
    defaults["reviewThreshold"],
    defaults["threshold"],
    thresholds?.["scriptScore"],
    thresholds?.["reviewThreshold"],
    thresholds?.["threshold"],
  );
}

function buildRootStageConfig(
  skill: SkillPolicySource,
  defaults: Record<string, unknown>,
  policy: SkillPolicy,
  stage: SkillPolicyStage,
): RootStageConfig {
  return {
    candidateCount: firstNonNegative(defaults["candidateCount"], defaults["candidates"]),
    maxRetry: nonNegativeInteger(defaults["maxRetry"]),
    model: rootModelOf(skill, policy.modelSelection, stage),
    negativePrompt: textOf(skill.negativePrompt),
    params: rootGenerationParams(defaults),
    portraitCount: nonNegativeInteger(defaults["portraitCount"]),
    promptFragment: stylePromptFragment(skill.promptTemplate),
    reviewThreshold: rootThresholdOf(defaults, policy.qualityThresholds),
  };
}

function hasRootConfig(root: RootStageConfig): boolean {
  if (root.promptFragment !== "") {
    return true;
  }
  if (root.negativePrompt !== "") {
    return true;
  }
  if (Object.keys(root.params).length > 0) {
    return true;
  }
  if (root.reviewThreshold !== null || root.maxRetry !== null) {
    return true;
  }
  if (root.candidateCount !== null || root.portraitCount !== null) {
    return true;
  }
  return root.model !== null;
}

function fallbackReasonOf(
  source: StageSkillPolicy["source"],
  skillName: string,
  stage: SkillPolicyStage,
): string {
  if (source === "stage") {
    return "";
  }
  if (source === "root") {
    return `skill ${skillName} 未配置 ${stage} 阶段覆盖，沿用 skill 根提示词 / 负向词 / 默认参数`;
  }
  return `skill ${skillName} 未提供 ${stage} 阶段配置，使用项目默认口径`;
}

function buildStagePolicyResult(input: {
  root: RootStageConfig;
  skillName: string;
  slug: string;
  source: StageSkillPolicy["source"];
  stage: SkillPolicyStage;
  stageConfig: SkillStagePolicyConfig | undefined;
}): StageSkillPolicy {
  const { root, skillName, slug, source, stage, stageConfig } = input;
  return {
    candidateCount: stageConfig?.candidateCount ?? root.candidateCount,
    fallbackReason: fallbackReasonOf(source, skillName, stage),
    maxRetry: stageConfig?.maxRetry ?? root.maxRetry,
    model: stageConfig?.model ?? root.model,
    negativePrompt: stageConfig?.negativePrompt ?? root.negativePrompt,
    params: { ...root.params, ...stageConfig?.params },
    portraitCount: stageConfig?.portraitCount ?? root.portraitCount,
    promptFragment: stageConfig?.promptFragment ?? root.promptFragment,
    reviewThreshold: stageConfig?.reviewThreshold ?? root.reviewThreshold,
    skillName,
    skillSlug: slug,
    source,
    stage,
  };
}

/**
 * 解析某阶段的生效 Skill 策略：阶段覆盖 > Skill 根配置 > 项目默认。
 * 未指定 skill / skill 未覆盖该阶段时 `source` 与 `fallbackReason` 明示回落原因。
 */
export function stageSkillPolicy(
  skill: SkillPolicySource | null | undefined,
  stage: string,
  scope: SkillPolicyScope = {},
): StageSkillPolicy {
  const resolvedStage = resolveSkillPolicyStage(stage) ?? "review";
  const slug = textOf(skill?.slug);
  if (skill === null || skill === undefined || slug === "") {
    return emptyStagePolicy(resolvedStage, "未指定 skill，使用项目默认口径");
  }
  const policy = skillPolicyForSkill(skill, scope);
  if (policy === null) {
    return emptyStagePolicy(resolvedStage, `skill ${slug} 无命中策略，使用项目默认口径`);
  }
  const skillName = textOf(skill.name) || slug;
  const defaults = asRecord(skill.defaultParams) ?? {};
  const stageConfig = readStagePolicies(defaults)[resolvedStage];
  const root = buildRootStageConfig(skill, defaults, policy, resolvedStage);
  const source: StageSkillPolicy["source"] =
    stageConfig === undefined ? (hasRootConfig(root) ? "root" : "default") : "stage";
  return buildStagePolicyResult({
    root,
    skillName,
    slug,
    source,
    stage: resolvedStage,
    stageConfig,
  });
}
