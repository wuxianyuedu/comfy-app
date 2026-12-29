/**
 * Prompt / Style Lint（ISSUE #5517 / G-AI-GOV / #5486）：可配置规则的可读判据纯函数层。
 *
 * `promptLintIssues` 按规则表检查镜头 prompt / negativePrompt，给出「规则 + 镜头 + 定位 + 建议」；
 * 规则表由调用方按项目 / 系列绑定（复用 skill / 风格库与术语表），本模块只判不改数据。
 *
 * 纯函数口径：只吃镜头只读快照与规则表，吐问题清单；变更单与权限判据由后续切片接既有审计通道。
 */
/** 规则种类：禁词 / 必含项 / 角色名绑定 / 镜头术语 / 负面词策略。 */
export const PROMPT_LINT_RULE_KINDS = [
  "banned",
  "required",
  "character",
  "terminology",
  "negative",
] as const;

export type PromptLintRuleKind = (typeof PROMPT_LINT_RULE_KINDS)[number];

export type PromptLintRule = {
  /** 规则标识（用于定位与建议）。 */
  code: string;
  /** 规则种类。 */
  kind: PromptLintRuleKind;
  /** 词表（禁词 / 必含项 / 角色名 / 术语 / 负面词）。 */
  terms: ReadonlyArray<string>;
};

/** 被检查的镜头形状（从既有 Shot 只读快照归一）。 */
export type PromptLintShot = {
  /** 角色名（从角色卡解析，缺省即不核角色名绑定）。 */
  characterNames?: ReadonlyArray<string>;
  /** 镜头 id（定位用）。 */
  id: string;
  /** 负面提示词（负面词策略在它上面核）。 */
  negativePrompt?: string;
  /** 提示词正文。 */
  prompt?: string;
};

export type PromptLintIssue = {
  /** 规则标识。 */
  code: string;
  /** 可读问题与建议。 */
  message: string;
  /** 镜头 id。 */
  shotId: string;
};

/** 单条规则对单个镜头的检查；命中写进 issues。 */
function lintShotRule(
  shot: PromptLintShot,
  rule: PromptLintRule,
  issues: Array<PromptLintIssue>,
): void {
  const prompt = shot.prompt ?? "";
  const negative = shot.negativePrompt ?? "";
  const names = shot.characterNames ?? [];
  const terms = rule.terms.filter((term) => term !== "");
  if (rule.kind === "banned") {
    for (const term of terms) {
      if (prompt.includes(term)) {
        issues.push({
          code: rule.code,
          message: `禁词「${term}」出现在提示词里，请替换`,
          shotId: shot.id,
        });
      }
    }
  } else if (rule.kind === "negative") {
    for (const term of terms) {
      if (!negative.includes(term)) {
        issues.push({
          code: rule.code,
          message: `负面词「${term}」未写入负面提示词`,
          shotId: shot.id,
        });
      }
    }
  } else if (rule.kind === "character") {
    for (const name of names) {
      if (!prompt.includes(name)) {
        issues.push({
          code: rule.code,
          message: `角色名「${name}」未绑定进提示词`,
          shotId: shot.id,
        });
      }
    }
  } else if (rule.kind === "terminology") {
    if (terms.length > 0 && !terms.some((term) => prompt.includes(term))) {
      issues.push({
        code: rule.code,
        message: `镜头术语缺失：请包含 ${terms.join(" / ")} 之一`,
        shotId: shot.id,
      });
    }
  } else {
    for (const term of terms) {
      if (!prompt.includes(term)) {
        issues.push({ code: rule.code, message: `必含项「${term}」缺失`, shotId: shot.id });
      }
    }
  }
}

/** 从项目元信息推导确定性规则：与提示词编译器逐字追加 visualBible / negativeExtra 的契约对齐。 */
export type PromptLintMeta = {
  negativeExtra?: string | null | undefined;
  visualBible?: string | null | undefined;
};

export function promptLintRulesOf(meta?: PromptLintMeta | null): Array<PromptLintRule> {
  const rules: Array<PromptLintRule> = [];
  const visualBible = meta?.visualBible?.trim() ?? "";
  if (visualBible !== "") {
    rules.push({ code: "VISUAL_BIBLE", kind: "required", terms: [visualBible] });
  }
  const negativeExtra = meta?.negativeExtra?.trim() ?? "";
  if (negativeExtra !== "") {
    rules.push({ code: "NEGATIVE_EXTRA", kind: "negative", terms: [negativeExtra] });
  }
  return rules;
}

/** 按规则表逐镜检查；命中给可读问题（规则 + 镜头 + 词 + 建议），不改写任何数据。 */
export function promptLintIssues(
  shots: ReadonlyArray<PromptLintShot>,
  rules: ReadonlyArray<PromptLintRule>,
): Array<PromptLintIssue> {
  const issues: Array<PromptLintIssue> = [];
  for (const shot of shots) {
    for (const rule of rules) {
      lintShotRule(shot, rule, issues);
    }
  }
  return issues;
}
