// 评分量表（rubric）注册表（FR-QA-07 地基）。
//
// 量表数据住在同目录 `./review-rubrics/*.json`：每份带 `version`、`appliesTo`
// 与可选的硬性阈值；本文件只留**加载、校验与查询**，改量表不必改代码。
// 版本号随口径演进：判定里的 `rubricVersion` 记「打分那一刻用的哪一版」，
// 旧分数永远可解释；改锚点 / 删维度必须升版本。
// 消费方：`src/server/agent/review.ts`（选量表、拼提示词、落 rubricVersion）。

import { z } from "zod";

import characterPortraitAnimeRubric from "./review-rubrics/characterPortrait-anime-v1.json";
import characterPortraitRubric from "./review-rubrics/characterPortrait-v1.json";
import characterAnimeRubric from "./review-rubrics/character-anime-v1.json";
import characterRubric from "./review-rubrics/character-v1.json";
import characterThreeViewAnimeRubric from "./review-rubrics/characterThreeView-anime-v1.json";
import characterThreeViewRubric from "./review-rubrics/characterThreeView-v1.json";
import scriptAnimeRubric from "./review-rubrics/script-anime-v1.json";
import scriptRubric from "./review-rubrics/script-v2.json";
import shotAnimeRubric from "./review-rubrics/shot-anime-v1.json";
import shotRubric from "./review-rubrics/shot-v1.json";
import shotImageAnimeRubric from "./review-rubrics/shotImage-anime-v1.json";
import shotImageRubric from "./review-rubrics/shotImage-v1.json";

/** 单个分值的锚点：这个分意味着什么（人读，中文）。 */
const reviewScoreAnchorSchema = z.object({
  1: z.string().trim().min(1),
  2: z.string().trim().min(1),
  3: z.string().trim().min(1),
  4: z.string().trim().min(1),
  5: z.string().trim().min(1),
});

export type ReviewScoreAnchor = z.output<typeof reviewScoreAnchorSchema>;

/** rubric 的一个评分维度。 */
const reviewRubricDimensionSchema = z.object({
  /** 分值锚点：1~5 每档一句「什么样子打这个分」。 */
  anchors: reviewScoreAnchorSchema,
  /** 一句话说明这个维度评什么。 */
  description: z.string().trim().min(1),
  /** 维度 key（进 `ReviewVerdict.scores` 的键，判据代码按它取分；定稿后不可改）。 */
  key: z.string().trim().min(1),
  /** 人读维度名（进提示词与展示）。 */
  label: z.string().trim().min(1),
});

export type ReviewRubricDimension = z.output<typeof reviewRubricDimensionSchema>;

/** 评审对象：剧本 / 角色卡 / 分镜镜头文本 / 生图（视觉评审 P8-2）。 */
export const REVIEW_RUBRIC_KINDS = [
  "script",
  "character",
  "characterPortrait",
  "characterThreeView",
  "shot",
  "shotImage",
] as const;
export type ReviewRubricKind = (typeof REVIEW_RUBRIC_KINDS)[number];

/** 一张评分量表：评审对象 + 版本 + 适用项目类型 + 维度集 + 可选硬性阈值。 */
const reviewRubricSchema = z.object({
  /** 适用项目类型（`default` = 其它类型回落用；`animation` = 动漫专属量表）。 */
  appliesTo: z.array(z.string().trim().min(1)).optional(),
  dimensions: z.array(reviewRubricDimensionSchema).min(1),
  /** 任一硬维度低于 `passThreshold` 即判不合格；缺省 = 沿用模型 pass 布尔。 */
  hardDimensions: z.array(z.string().trim().min(1)).optional(),
  /** 评审对象（与 `ReviewRubricKind` 同族）。 */
  kind: z.enum(REVIEW_RUBRIC_KINDS),
  /** 硬维度阈值（1~5）；有 `hardDimensions` 时必须给出。 */
  passThreshold: z.number().min(1).max(5).optional(),
  /** 版本号（进 `ReviewVerdict.rubricVersion`，旧分数可解释）。 */
  version: z.string().trim().min(1),
});

export type ReviewRubric = z.output<typeof reviewRubricSchema>;

function loadRubric(raw: unknown, fileName: string): ReviewRubric {
  const parsed = reviewRubricSchema.safeParse(raw);
  if (!parsed.success) {
    throw new Error(
      `评分量表 ${fileName} 校验失败：${parsed.error.issues[0]?.message ?? "未知错误"}`,
    );
  }
  const rubric = parsed.data;
  const keys = new Set(rubric.dimensions.map((dimension) => dimension.key));
  if (keys.size !== rubric.dimensions.length) {
    throw new Error(`评分量表 ${fileName} 的维度 key 有重复`);
  }
  if (rubric.hardDimensions !== undefined && rubric.hardDimensions.length > 0) {
    if (rubric.passThreshold === undefined) {
      throw new Error(`评分量表 ${fileName} 配了 hardDimensions 但缺 passThreshold`);
    }
    for (const key of rubric.hardDimensions) {
      if (!keys.has(key)) {
        throw new Error(`评分量表 ${fileName} 的 hardDimensions 引用了不存在的维度：${key}`);
      }
    }
  }
  return rubric;
}

/** 全部量表（按登记顺序；默认量表在前，动画等类型专属量表在后）。 */
export const REVIEW_RUBRIC_VARIANTS: ReadonlyArray<ReviewRubric> = [
  loadRubric(scriptRubric, "script-v2.json"),
  loadRubric(characterRubric, "character-v1.json"),
  loadRubric(characterPortraitRubric, "characterPortrait-v1.json"),
  loadRubric(characterThreeViewRubric, "characterThreeView-v1.json"),
  loadRubric(shotRubric, "shot-v1.json"),
  loadRubric(shotImageRubric, "shotImage-v1.json"),
  // 动漫专属量表（`appliesTo: ["animation"]`）：六个评审对象各一张，
  // 口径与共享的作画术语指引对齐（赛璐璐 / 线稿 / 关键姿态 / 轴线 / 张数节奏）。
  loadRubric(scriptAnimeRubric, "script-anime-v1.json"),
  loadRubric(characterAnimeRubric, "character-anime-v1.json"),
  loadRubric(characterPortraitAnimeRubric, "characterPortrait-anime-v1.json"),
  loadRubric(characterThreeViewAnimeRubric, "characterThreeView-anime-v1.json"),
  loadRubric(shotAnimeRubric, "shot-anime-v1.json"),
  loadRubric(shotImageAnimeRubric, "shotImage-anime-v1.json"),
];

/** 默认量表（按 kind 取 default 档；供旧调用方与界面维度名展示使用）。 */
export const REVIEW_RUBRICS: Record<ReviewRubricKind, ReviewRubric> = {
  script: defaultRubricFor("script"),
  character: defaultRubricFor("character"),
  characterPortrait: defaultRubricFor("characterPortrait"),
  characterThreeView: defaultRubricFor("characterThreeView"),
  shot: defaultRubricFor("shot"),
  shotImage: defaultRubricFor("shotImage"),
};

function defaultRubricFor(kind: ReviewRubricKind): ReviewRubric {
  const found = REVIEW_RUBRIC_VARIANTS.find(
    (rubric) =>
      rubric.kind === kind &&
      (rubric.appliesTo === undefined || rubric.appliesTo.includes("default")),
  );
  if (!found) {
    throw new Error(`评分量表缺少 ${kind} 的默认档`);
  }
  return found;
}

/** 取某评审对象的量表；给了项目类型时优先选专属量表（如 animation → 动漫量表）。 */
export function rubricFor(kind: string, projectType?: string): ReviewRubric | null {
  const typedKind = REVIEW_RUBRIC_KINDS.find((candidate) => candidate === kind);
  if (typedKind === undefined) {
    return null;
  }
  if (projectType !== undefined && projectType !== "") {
    const specific = REVIEW_RUBRIC_VARIANTS.find(
      (rubric) => rubric.kind === typedKind && rubric.appliesTo?.includes(projectType) === true,
    );
    if (specific) {
      return specific;
    }
  }
  return defaultRubricFor(typedKind);
}

/** 量表的硬性阈值；没有硬维度 / 未配阈值 → null（沿用模型 pass 布尔）。 */
export function passThresholdFor(rubric: ReviewRubric | null): number | null {
  if (
    rubric === null ||
    rubric.hardDimensions === undefined ||
    rubric.hardDimensions.length === 0
  ) {
    return null;
  }
  return rubric.passThreshold ?? null;
}

/**
 * 按量表硬性阈值判 pass：任一硬维度低于阈值（或模型漏给该维度分）→ false。
 * 量表没有硬性阈值时返回 true（不改变旧量表口径）。
 */
export function passesRubricThreshold(
  scores: Readonly<Record<string, { score: number }>> | undefined,
  rubric: ReviewRubric | null,
): boolean {
  const threshold = passThresholdFor(rubric);
  if (threshold === null) {
    return true;
  }
  if (scores === undefined || rubric === null) {
    return false;
  }
  return (rubric.hardDimensions ?? []).every((key) => (scores[key]?.score ?? 0) >= threshold);
}

/** 按量表硬性阈值改写判定 pass：模型说通过但硬维度低于阈值 / 缺失 → 压成不过。 */
export function applyRubricThreshold<
  T extends { pass: boolean; scores?: Readonly<Record<string, { score: number }>> },
>(verdict: T, rubric: ReviewRubric | null): T {
  if (!verdict.pass || passesRubricThreshold(verdict.scores, rubric)) {
    return verdict;
  }
  return { ...verdict, pass: false };
}

/**
 * 把 rubric 渲染成提示词里的「评分要求」块（纯字符串，prompts 层不 import 本域）。
 * 形如「维度名(key)：说明。1=锚点；…；5=锚点」；带硬维度时追加一条硬性判据说明。
 */
export function renderRubricForPrompt(rubric: ReviewRubric): string {
  if (rubric.dimensions.length === 0) {
    return "";
  }
  const lines = rubric.dimensions.map((dimension) => {
    /* SAFETY: 类型断言已复核 */
    const anchors = ([1, 2, 3, 4, 5] as const)
      .map((score) => `${score}=${dimension.anchors[score]}`)
      .join("；");
    return `- ${dimension.label}（${dimension.key}）：${dimension.description}。${anchors}`;
  });
  const threshold = passThresholdFor(rubric);
  if (threshold !== null) {
    const hardLabels = (rubric.hardDimensions ?? []).map(
      (key) => rubric.dimensions.find((dimension) => dimension.key === key)?.label ?? key,
    );
    lines.push(
      `- 硬性判据：${hardLabels.join(" / ")} 任一低于 ${threshold} 分即判不合格（pass=false）。`,
    );
  }
  return lines.join("\n");
}
