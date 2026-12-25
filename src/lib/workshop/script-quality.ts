/**
 * 剧本质量确定性分析（FR-QA-01）：在模型评审之外给出可复现的篇幅、重复与可拍性读数，
 * 并判断剧本能否拆出可用场景（场数 >= 1、每场有动作描述）。
 * 纯函数：不碰 IO / DB / 时钟；供服务端评审与 run 规划器共用。
 */
import { clamp } from "~/lib/clamp";
import { ceilDiv } from "~/lib/page-window";
import { matchSceneHeading, splitScriptScenes } from "./script-parser";
import { analyzeScriptRepetition } from "./script-quality-repetition";
import {
  isDialogueLine,
  normalizeText,
  VISIBLE_TEXT_RE,
  visibleLength,
} from "./script-quality-text";
import { isProjectType, type ProjectType } from "./types";

export const SCRIPT_QUALITY_DIMENSION_KEYS = ["lengthPacing", "repetition", "filmability"] as const;
export type ScriptQualityDimensionKey = (typeof SCRIPT_QUALITY_DIMENSION_KEYS)[number];

export type ScriptQualityFinding = {
  key: ScriptQualityDimensionKey;
  note: string;
  score: number;
};

export type SceneSplitCheck = {
  /** 每场是否找到动作行（与 scenes 同序）。 */
  hasActionByScene: Array<boolean>;
  issues: Array<string>;
  ok: boolean;
  sceneCount: number;
};

export type ScriptQualityAnalysis = {
  findings: Record<ScriptQualityDimensionKey, ScriptQualityFinding>;
  /** 确定性检查出的可读缺陷（并入评审判定 issues，进入定向改写）。 */
  issues: Array<string>;
  sceneCheck: SceneSplitCheck;
  /** 给评审提示词的确定性检查摘要。 */
  summary: string;
  /** 按项目类型 / 集目标时长推得的目标片长（秒），用于篇幅预算。 */
  targetDurationSec: number;
};

export type ScriptQualityOptions = {
  targetDurationSec?: number | null;
  tone?: string;
  type?: string;
};

type ScriptTypeProfile = {
  defaultTargetSec: number;
  maxChars: number;
  maxScenes: number;
};

const TYPE_PROFILES: Record<ProjectType, ScriptTypeProfile> = {
  short_video: { defaultTargetSec: 60, maxChars: 8000, maxScenes: 8 },
  ad: { defaultTargetSec: 30, maxChars: 4000, maxScenes: 5 },
  micro_film: { defaultTargetSec: 300, maxChars: 16_000, maxScenes: 24 },
  animation: { defaultTargetSec: 180, maxChars: 12_000, maxScenes: 15 },
  comic: { defaultTargetSec: 180, maxChars: 12_000, maxScenes: 15 },
  other: { defaultTargetSec: 120, maxChars: 10_000, maxScenes: 12 },
};

function positiveNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

function profileOf(type: string | undefined): ScriptTypeProfile {
  return TYPE_PROFILES[isProjectType(type) ? type : "other"];
}

function bodyLinesOf(text: string, heading: string): Array<string> {
  const headingKey = normalizeText(heading);
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  const headingIndex = lines.findIndex((line) => {
    const info = matchSceneHeading(line);
    return info !== null && normalizeText(info.heading) === headingKey;
  });
  const scoped = headingIndex === -1 ? lines : lines.slice(headingIndex + 1);
  return scoped.filter((line) => {
    const info = matchSceneHeading(line);
    return info === null || normalizeText(info.heading) !== headingKey;
  });
}

function actionTextOf(lines: Array<string>): string {
  const parts: Array<string> = [];
  for (const line of lines) {
    if (isDialogueLine(line)) {
      continue;
    }
    const cleaned = line
      .replace(/^[*\-•\s]*[Δ△▲]?\s*/u, "")
      .replace(/^#{1,6}\s*/u, "")
      .trim();
    if (visibleLength(cleaned) > 0) {
      parts.push(cleaned);
    }
  }
  return parts.join(" ");
}

function validateChunks(chunks: ReturnType<typeof splitScriptScenes>): SceneSplitCheck {
  if (chunks.length === 0) {
    return {
      hasActionByScene: [],
      issues: ["未能拆分出任何场景"],
      ok: false,
      sceneCount: 0,
    };
  }
  const issues: Array<string> = [];
  const hasActionByScene = chunks.map((chunk, index) => {
    const lines = bodyLinesOf(chunk.text, chunk.heading);
    const hasAction = VISIBLE_TEXT_RE.test(actionTextOf(lines));
    if (!hasAction) {
      const dialogueOnly = lines.some(isDialogueLine);
      issues.push(
        `场景 ${index + 1}（${chunk.heading}）${dialogueOnly ? "只有台词" : "为空"}，缺少可视觉化的动作描述`,
      );
    }
    return hasAction;
  });
  return { hasActionByScene, issues, ok: issues.length === 0, sceneCount: chunks.length };
}

/** 拆场景最小判据：至少 1 场，且每场都有可视觉化的动作描述。 */
export function validateScriptScenes(script: string): SceneSplitCheck {
  return validateChunks(splitScriptScenes(script));
}

function analyzeLengthPacing(
  script: string,
  chunks: ReturnType<typeof splitScriptScenes>,
  profile: ScriptTypeProfile,
  targetDurationSec: number,
  hasExplicitTarget: boolean,
): { issues: Array<string>; note: string; score: number } {
  const reasons: Array<string> = [];
  let score = 5;
  const totalChars = visibleLength(script);
  const maxChars = hasExplicitTarget
    ? clamp(Math.round(targetDurationSec * 120), 2500, profile.maxChars)
    : profile.maxChars;
  const maxScenes = Math.max(profile.maxScenes, ceilDiv(targetDurationSec, 12));
  const expectedScenes = Math.max(1, Math.round(targetDurationSec / 30));
  const minScenes = targetDurationSec >= 120 ? Math.max(1, Math.floor(expectedScenes * 0.4)) : 1;
  const maxSceneChars = clamp(Math.round(maxChars * 0.4), 1200, 3000);
  const sceneChars = chunks.map((chunk) => visibleLength(chunk.text));
  const maxSceneLength = sceneChars.reduce((max, length) => Math.max(max, length), 0);

  if (totalChars > maxChars * 1.5) {
    score = Math.min(score, 1);
    reasons.push(
      `篇幅失控：剧本约 ${totalChars} 字，超过建议上限 ${maxChars} 字（目标片长约 ${targetDurationSec} 秒）`,
    );
  } else if (totalChars > maxChars) {
    score = Math.min(score, 2);
    reasons.push(
      `篇幅偏长：剧本约 ${totalChars} 字，超过建议上限 ${maxChars} 字（目标片长约 ${targetDurationSec} 秒）`,
    );
  } else if (totalChars > maxChars * 0.8) {
    score = Math.min(score, 4);
    reasons.push(`篇幅接近上限（${totalChars}/${maxChars} 字）`);
  }

  if (chunks.length > maxScenes * 2) {
    score = Math.min(score, 1);
    reasons.push(`场数失控：共 ${chunks.length} 场，超过建议上限 ${maxScenes} 场`);
  } else if (chunks.length > maxScenes) {
    score = Math.min(score, 2);
    reasons.push(`场数偏多：共 ${chunks.length} 场，建议不超过 ${maxScenes} 场`);
  } else if (chunks.length < minScenes) {
    score = Math.min(score, 2);
    reasons.push(
      `场数偏少：共 ${chunks.length} 场，目标片长约 ${targetDurationSec} 秒建议至少 ${minScenes} 场`,
    );
  }

  if (maxSceneLength > maxSceneChars) {
    const sceneIndex = sceneChars.indexOf(maxSceneLength) + 1;
    score = Math.min(score, maxSceneLength > maxSceneChars * 1.5 ? 1 : 2);
    reasons.push(
      `单场过长：第 ${sceneIndex} 场约 ${maxSceneLength} 字，超过单场建议上限 ${maxSceneChars} 字`,
    );
  }

  if (reasons.length === 0) {
    return {
      issues: [],
      note: `篇幅与场次分布合理（${totalChars} 字 / ${chunks.length} 场）`,
      score,
    };
  }
  const note = reasons.join("；");
  return {
    issues: score <= 3 ? [`篇幅与节奏：${note}，请压缩或重排场次`] : [],
    note,
    score,
  };
}

function analyzeFilmability(
  chunks: ReturnType<typeof splitScriptScenes>,
  check: SceneSplitCheck,
): { issues: Array<string>; note: string; score: number } {
  if (!check.ok) {
    const score =
      check.sceneCount === 0 || check.hasActionByScene.every((hasAction) => !hasAction) ? 1 : 2;
    return {
      issues: check.issues.map((issue) => `可拍性：${issue}`),
      note: check.issues.join("；"),
      score,
    };
  }
  const actionLengths = chunks.map((chunk) => {
    const lines = bodyLinesOf(chunk.text, chunk.heading);
    return visibleLength(actionTextOf(lines));
  });
  const average =
    actionLengths.length === 0
      ? 0
      : actionLengths.reduce((sum, length) => sum + length, 0) / actionLengths.length;
  return {
    issues: [],
    note:
      average >= 12
        ? `每场都有可视觉化的动作描述（平均 ${Math.round(average)} 字）`
        : `每场有动作描述但偏短（平均约 ${Math.round(average)} 字），建议补具体动作与画面`,
    score: average >= 12 ? 5 : 4,
  };
}

/**
 * 汇总三类确定性读数（维度 key 与 script-v2 量表一致）与可拆场景判据。
 * 模型评审可叠加更低分；确定性分数作为上限，防止重复 / 篇幅问题被模型忽略。
 */
export function analyzeScriptQuality(
  script: string,
  options: ScriptQualityOptions = {},
): ScriptQualityAnalysis {
  const profile = profileOf(options.type);
  const explicitTarget = positiveNumber(options.targetDurationSec);
  const targetDurationSec = explicitTarget ?? profile.defaultTargetSec;
  const chunks = splitScriptScenes(script);
  const sceneCheck = validateChunks(chunks);
  const length = analyzeLengthPacing(
    script,
    chunks,
    profile,
    targetDurationSec,
    explicitTarget !== null,
  );
  const repetition = analyzeScriptRepetition(script);
  const filmability = analyzeFilmability(chunks, sceneCheck);
  const findings: Record<ScriptQualityDimensionKey, ScriptQualityFinding> = {
    lengthPacing: { key: "lengthPacing", note: length.note, score: length.score },
    repetition: { key: "repetition", note: repetition.note, score: repetition.score },
    filmability: { key: "filmability", note: filmability.note, score: filmability.score },
  };
  const issues = [...new Set([...length.issues, ...repetition.issues, ...filmability.issues])];
  const summary = [
    `篇幅与节奏（lengthPacing）：${length.score}/5 — ${length.note}`,
    `重复度（repetition）：${repetition.score}/5 — ${repetition.note}`,
    `可拍性（filmability）：${filmability.score}/5 — ${filmability.note}`,
    `场景拆分：${sceneCheck.sceneCount} 场${sceneCheck.ok ? "，每场均有动作描述" : `；问题：${sceneCheck.issues.join("；")}`}`,
  ].join("\n");
  return {
    findings,
    issues,
    sceneCheck,
    summary,
    targetDurationSec,
  };
}

/**
 * 合并模型评分与确定性评分：三个确定性维度取两者较低分（模型更低保留模型依据，
 * 否则落到确定性上限与依据）；模型未给的确定性维度补上确定性分。
 */
export function mergeScriptQualityScores(
  modelScores: Readonly<Record<string, { note: string; score: number }>> | undefined,
  findings: Readonly<Record<ScriptQualityDimensionKey, ScriptQualityFinding>>,
): Record<string, { note: string; score: number }> {
  const merged: Record<string, { note: string; score: number }> = { ...modelScores };
  for (const key of SCRIPT_QUALITY_DIMENSION_KEYS) {
    const deterministic = findings[key];
    const model = modelScores?.[key];
    if (model !== undefined && model.score <= deterministic.score) {
      merged[key] = model;
    } else {
      merged[key] = { note: deterministic.note, score: deterministic.score };
    }
  }
  return merged;
}

/** 确定性缺陷对应的改写方向（判定没有模型 suggestion 时兜底）。 */
export function scriptQualitySuggestion(
  findings: Readonly<Record<ScriptQualityDimensionKey, ScriptQualityFinding>>,
): string {
  const parts: Array<string> = [];
  if (findings.repetition.score <= 2) {
    parts.push("删除或合并重复段落 / 台词，补新的动作或信息");
  }
  if (findings.lengthPacing.score <= 2) {
    parts.push("压缩篇幅与过长单场，按目标片长重排场次");
  }
  if (findings.filmability.score <= 2) {
    parts.push("每场补具体可拍的动作描述，不能只有标题或台词");
  }
  return parts.join("；");
}
