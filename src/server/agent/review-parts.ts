import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { productionRepository } from "~/lib/core/repository-production";
import { asRecord } from "~/lib/is-record";
import { shotLabel } from "~/lib/workshop/shot-label";
import { completeLLMStructured, getLLMConfig, getVisionLLMConfig } from "~/lib/llm/server";
import { buildCharacterAssetReviewMessages } from "~/lib/llm/character-asset-prompts";
import {
  buildReviewMessages,
  buildShotImageReviewMessages,
  buildShotRepromptMessages,
} from "~/lib/llm/prompts";
import type { ContentReviewContext } from "~/lib/llm/prompts";
import { promptLintIssues, promptLintRulesOf } from "~/lib/production/prompt-lint";
import {
  applyImageReview,
  applyReview,
  normalizeReviewVerdict,
} from "~/lib/production/review-types";
import type { CharacterAssetKind } from "~/lib/production/character-asset-review";
import type { ReviewVerdict } from "~/lib/production/review-types";
import {
  applyRubricThreshold,
  renderRubricForPrompt,
  rubricFor,
} from "~/lib/production/review-rubrics";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { findScriptSceneByHeading, splitScriptScenes } from "~/lib/workshop/script-parser";
import type { Production } from "~/server/db/schema";
import { characterRefsOf } from "./review-refs";

/** 评审目标实体类型。文本评审当前覆盖镜头（分镜）与角色卡。 */
export type ReviewKind = "shot" | "character";

export const KIND_LABEL: Record<ReviewKind, string> = {
  shot: "分镜镜头",
  character: "角色卡",
};

/** 模型评审输出：`issues` / `suggestion` 容忍缺省（部分模型会漏字段）；
 *  `scores` 是维度评分（FR-QA-07，rubric 在提示词里给了锚点才要求）——模型漏给时
 *  仍是有效判定（scores 缺省 undefined = 未评分），单维度畸形分由归一层夹取。 */
export const VERDICT_SCHEMA = z.object({
  pass: z.boolean(),
  issues: z.array(z.string()).default([]),
  suggestion: z.string().default(""),
  scores: z
    .record(z.string(), z.object({ score: z.number(), note: z.string().default("") }))
    .optional(),
});

/** reprompt 输出：改进后的镜头提示词。 */
export const REPROMPT_SCHEMA = z.object({ prompt: z.string() });

export const nowIso = () => new Date().toISOString();

export function str(rec: Record<string, unknown>, key: string): string {
  const v = rec[key];
  return typeof v === "string" ? v : "";
}

/** 视觉评审没有可用多模态模型时的可行动错误文案（配置入口 + 模型例子）。 */
export const VISION_MODEL_UNAVAILABLE_MESSAGE =
  "未配置具备图像输入能力的多模态模型，无法做视觉评审。请到「设置 → 模型适配」把支持图片输入的模型（如 gpt-4o / Claude / Gemini / llava 等）的输入类型勾选「图片」并启用后重试。";

export async function visionConfigOrThrow() {
  const cfg = await getVisionLLMConfig({ taskType: "review" });
  if (cfg === null) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: VISION_MODEL_UNAVAILABLE_MESSAGE,
    });
  }
  return cfg;
}

/** 创作上下文（判一致性用）：项目元信息 + 按当前实体筛出的剧本节选（不再硬切前 4000 字）。 */
export type ReviewContextTarget = {
  characterName?: string;
  sceneHeading?: string;
};

/** 评审上下文 / 提示词改写只依赖这些项目字段，调用方可传轻量行对象。 */
export type ReviewContextRow = Pick<
  Production,
  "title" | "type" | "tone" | "logline" | "scriptMarkdown" | "scenes"
>;

function reviewScriptExcerpt(row: ReviewContextRow, target: ReviewContextTarget): string {
  const heading = target.sceneHeading?.trim() ?? "";
  if (heading !== "") {
    return findScriptSceneByHeading(row.scriptMarkdown, heading)?.text ?? "";
  }
  const name = target.characterName?.trim() ?? "";
  if (name !== "") {
    const matches = splitScriptScenes(row.scriptMarkdown).filter((scene) =>
      scene.text.includes(name),
    );
    if (matches.length > 0) {
      return matches.map((scene) => scene.text).join("\n\n");
    }
  }
  return row.scriptMarkdown;
}

export function reviewContext(
  row: ReviewContextRow,
  target: ReviewContextTarget = {},
): ContentReviewContext {
  return {
    title: row.title,
    type: row.type,
    tone: row.tone,
    logline: row.logline,
    scriptExcerpt: reviewScriptExcerpt(row, target),
  };
}

/** 镜头记录所属场景标题：优先 sceneHeading，缺失时按 sceneId 反查 scenes。 */
function shotSceneHeading(row: ReviewContextRow, rec: Record<string, unknown>): string {
  const direct = str(rec, "sceneHeading").trim();
  if (direct !== "") {
    return direct;
  }
  const sceneId = str(rec, "sceneId");
  if (sceneId === "") {
    return "";
  }
  const scenes = Array.isArray(row.scenes) ? row.scenes : [];
  for (const raw of scenes) {
    const scene = asRecord(raw);
    if (scene?.["id"] === sceneId && typeof scene["heading"] === "string") {
      return scene["heading"];
    }
  }
  return "";
}

/** 从镜头记录提炼可评审文本（景别 / 机位角度 / 场景 / 画面 / 提示词）。 */
export function shotReviewText(rec: Record<string, unknown>): string {
  // 镜号是数字：只在它是 number/string 基元时拼进模板，避免对 unknown 做隐式字符串化。
  const indexText =
    typeof rec["index"] === "number" || typeof rec["index"] === "string"
      ? `镜号 ${shotLabel(rec["index"])}`
      : "";
  const parts = [
    indexText,
    str(rec, "sceneHeading") ? `场景：${str(rec, "sceneHeading")}` : "",
    str(rec, "shotType") ? `景别：${str(rec, "shotType")}` : "",
    str(rec, "cameraAngle") ? `机位角度：${str(rec, "cameraAngle")}` : "",
    str(rec, "description") ? `画面：${str(rec, "description")}` : "",
    str(rec, "prompt") ? `提示词：${str(rec, "prompt")}` : "",
  ];
  return parts.filter(Boolean).join("\n") || "（空镜头）";
}

/** 从角色记录提炼可评审文本（名字 / 外貌 / 服装 / 性格）。 */
export function characterReviewText(rec: Record<string, unknown>): string {
  const parts = [
    str(rec, "name") ? `名字：${str(rec, "name")}` : "",
    str(rec, "appearance") ? `外貌：${str(rec, "appearance")}` : "",
    str(rec, "costume") ? `服装：${str(rec, "costume")}` : "",
    str(rec, "personality") ? `性格：${str(rec, "personality")}` : "",
  ];
  return parts.filter(Boolean).join("\n") || "（空角色卡）";
}

export function reviewTextOf(kind: ReviewKind, rec: Record<string, unknown>): string {
  return kind === "shot" ? shotReviewText(rec) : characterReviewText(rec);
}

export function listForKind(row: Production, kind: ReviewKind): Array<unknown> {
  const raw = kind === "shot" ? row.shots : row.characters;
  return Array.isArray(raw) ? raw : [];
}

/** 在记录数组里按 id 找到目标记录（宽松对象视图）；找不到 → null。 */
export function findRecord(list: Array<unknown>, id: string): Record<string, unknown> | null {
  for (const raw of list) {
    const rec = asRecord(raw);
    if (rec?.["id"] === id) {
      return rec;
    }
  }
  return null;
}

export async function loadRow(userId: string, projectId: string): Promise<Production> {
  const row = await productionRepository.getForUser(userId, projectId);
  if (!row) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "该项目还没有生产数据（先在工坊产出内容再评审）",
    });
  }
  return row;
}

/**
 * 评审一条内容（分镜镜头 / 角色卡）：调模型给判定 → 归一 → 写回 `entity.review` → 返回。
 * 目标 id 不存在时抛可行动错误（不静默，避免「点了评审但内容没评」）。
 */
export async function reviewContent(
  userId: string,
  projectId: string,
  kind: ReviewKind,
  targetId: string,
): Promise<ReviewVerdict> {
  const row = await loadRow(userId, projectId);
  const list = listForKind(row, kind);
  const rec = findRecord(list, targetId);
  if (!rec) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `找不到要评审的${KIND_LABEL[kind]}（id=${targetId}）`,
    });
  }

  const cfg = await getLLMConfig({ taskType: "review" });
  // 评审温度走 temperatureByTask 的 review 档（FR-QA-07 ③）：用户覆盖 → review 推荐
  // 默认（0.1）→ 全局。判定类任务要低温可复现，不再吃全局温度。
  const rubric = rubricFor(kind, row.type);
  const context =
    kind === "shot"
      ? reviewContext(row, { sceneHeading: shotSceneHeading(row, rec) })
      : reviewContext(row, { characterName: str(rec, "name") });
  const raw = await completeLLMStructured(
    cfg,
    buildReviewMessages(
      KIND_LABEL[kind],
      reviewTextOf(kind, rec),
      context,
      rubric ? renderRubricForPrompt(rubric) : undefined,
    ),
    VERDICT_SCHEMA,
  );
  // scores 畸形分夹取复用归一层；rubricVersion 记「打分那一刻的量表版本」。
  const verdict = normalizeReviewVerdict({
    pass: raw.pass,
    issues: raw.issues,
    suggestion: raw.suggestion,
    scoredAt: nowIso(),
    ...(raw.scores ? { scores: raw.scores } : {}),
    ...(rubric ? { rubricVersion: rubric.version } : {}),
  });
  if (!verdict) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "模型评审返回缺 pass 判据（无法归一成判定）",
    });
  }
  /* 分镜叠加确定性提示词合规（与 MCP / 一致性共用同一把尺）。 */
  // oxfmt-ignore
  const lintIssues = kind === "shot" ? promptLintIssues([{ id: targetId, negativePrompt: str(rec, "negativePrompt"), prompt: str(rec, "prompt") }], promptLintRulesOf({ negativeExtra: row.negativeExtra, visualBible: row.visualBible })).map((issue) => issue.message) : [];
  // oxfmt-ignore
  const reviewed: ReviewVerdict = { ...verdict, issues: [...new Set([...verdict.issues, ...lintIssues])], pass: verdict.pass && lintIssues.length === 0 };
  const gated = applyRubricThreshold(reviewed, rubric);
  /* 写回收进 per-project 内容写锁（相关记录）：锁内重读最新列表，把判定落到
   * 最新数据上——评审的模型调用（秒~分钟级）留在锁外，不占其它写者的路。 */
  await withProductionContentLock(projectId, async () => {
    const fresh = await loadRow(userId, projectId);
    const freshList = listForKind(fresh, kind);
    const nextList = applyReview(freshList, targetId, gated);
    await productionRepository.patchContent(
      userId,
      projectId,
      kind === "shot" ? { shots: nextList } : { characters: nextList },
    );
  });
  return gated;
}

/**
 * 视觉评审一条镜头的生图（P8-2 多模态）：看图 + 角色定妆照，按 rubric（提示词对齐 / 角色一致性 /
 * 构图景别 / 画面瑕疵）打分，写回 `shot.imageReview`（与文本 `shot.review` 分开存）。
 * 输入 = 产物图 + 提示词 + 定妆照 + 景别；没图 / 找不到镜头 → 抛可行动错误（不静默）。
 */
/**
 * 评审内核（相关记录 自动优选抽出）：给定镜头上下文与**任意一张**图 → 判定。
 * 无写副作用——调用方决定判定落到哪（原入口写 `shot.imageReview`，优选只取分）。
 */
export async function scoreShotImage(
  row: Pick<Production, "characters" | "type">,
  rec: Record<string, unknown>,
  imageUrl: string,
): Promise<ReviewVerdict> {
  const { characterNames, portraitUrls } = characterRefsOf(row, rec);
  const cfg = await visionConfigOrThrow();
  const rubric = rubricFor("shotImage", row.type);
  const raw = await completeLLMStructured(
    cfg,
    buildShotImageReviewMessages(
      {
        imageUrl,
        portraitUrls,
        prompt: str(rec, "prompt") || str(rec, "description"),
        shotType: str(rec, "shotType"),
        cameraAngle: str(rec, "cameraAngle"),
        characterNames,
      },
      rubric ? renderRubricForPrompt(rubric) : undefined,
    ),
    VERDICT_SCHEMA,
  );
  const verdict = normalizeReviewVerdict({
    pass: raw.pass,
    issues: raw.issues,
    suggestion: raw.suggestion,
    scoredAt: nowIso(),
    ...(raw.scores ? { scores: raw.scores } : {}),
    ...(rubric ? { rubricVersion: rubric.version } : {}),
  });
  if (!verdict) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "模型视觉评审返回缺 pass 判据（无法归一成判定）",
    });
  }
  return applyRubricThreshold(verdict, rubric);
}

/** 角色资产（定妆照 / 三视图）视觉评审内核：无写副作用，调用方决定判定落到哪。 */
export async function scoreCharacterAssetImage(
  row: Pick<Production, "type">,
  rec: Record<string, unknown>,
  assetKind: CharacterAssetKind,
): Promise<ReviewVerdict> {
  const imageUrl = str(rec, assetKind === "portrait" ? "portraitUrl" : "threeViewUrl").trim();
  if (imageUrl === "") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message:
        assetKind === "portrait"
          ? "该角色还没有定妆照（先生成或导入定妆照，再做视觉评审）"
          : "该角色还没有三视图（先生成三视图，再做视觉评审）",
    });
  }
  const cfg = await visionConfigOrThrow();
  const rubricKind = assetKind === "portrait" ? "characterPortrait" : "characterThreeView";
  const rubric = rubricFor(rubricKind, row.type);
  const profileText = [
    str(rec, "ageGender") ? `年龄/性别：${str(rec, "ageGender")}` : "",
    str(rec, "appearance") ? `外貌：${str(rec, "appearance")}` : "",
    str(rec, "costume") ? `服装：${str(rec, "costume")}` : "",
    str(rec, "personality") ? `性格：${str(rec, "personality")}` : "",
    str(rec, "temperament") ? `气质：${str(rec, "temperament")}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const raw = await completeLLMStructured(
    cfg,
    buildCharacterAssetReviewMessages(
      {
        assetKind,
        characterName: str(rec, "name"),
        profileText,
        imageUrl,
        portraitUrl: str(rec, "portraitUrl") || undefined,
      },
      rubric ? renderRubricForPrompt(rubric) : undefined,
    ),
    VERDICT_SCHEMA,
  );
  const verdict = normalizeReviewVerdict({
    pass: raw.pass,
    issues: raw.issues,
    suggestion: raw.suggestion,
    scoredAt: nowIso(),
    ...(raw.scores ? { scores: raw.scores } : {}),
    ...(rubric ? { rubricVersion: rubric.version } : {}),
  });
  if (!verdict) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "模型视觉评审返回缺 pass 判据（无法归一成判定）",
    });
  }
  return applyRubricThreshold(verdict, rubric);
}

export async function reviewShotImage(
  userId: string,
  projectId: string,
  shotId: string,
): Promise<ReviewVerdict> {
  const row = await loadRow(userId, projectId);
  const shots = listForKind(row, "shot");
  const rec = findRecord(shots, shotId);
  if (!rec) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `找不到要评审的镜头（id=${shotId}）`,
    });
  }
  const imageUrl = str(rec, "imageUrl");
  if (!imageUrl.trim()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "该镜头还没有生成图（先在工坊生图，再视觉评审）",
    });
  }

  /* 打分是慢 IO，按 content-write-lock 的纪律留在锁外；落判定收进锁内重读最新
   * shots 再叠加（相关记录）：此前这里锁外拿旧快照整列写回，评审期间持锁写者
   * （自动保存 / 生图回写 / 成片回写）写入的内容会被旧快照静默回滚。 */
  const verdict = await scoreShotImage(row, rec, imageUrl);
  await withProductionContentLock(projectId, async () => {
    const fresh = listForKind(await loadRow(userId, projectId), "shot");
    if (!findRecord(fresh, shotId)) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `要评审的镜头已不存在（id=${shotId}）`,
      });
    }
    await productionRepository.patchContent(userId, projectId, {
      shots: applyImageReview(fresh, shotId, verdict),
    });
  });
  return verdict;
}

/** 从一条已存判定里提取可读缺陷与建议（缺字段 / 畸形值宽容回落为空）。 */
function repromptFeedbackOf(raw: unknown): { issues: Array<string>; suggestion: string } {
  const rec = asRecord(raw);
  const issues: Array<string> = [];
  if (Array.isArray(rec?.["issues"])) {
    for (const item of rec["issues"]) {
      if (typeof item !== "string") {
        continue;
      }
      const issue = item.trim();
      if (issue !== "") {
        issues.push(issue);
      }
    }
  }
  const suggestion = rec && typeof rec["suggestion"] === "string" ? rec["suggestion"].trim() : "";
  return { issues, suggestion };
}

/** 据镜头上已存的评审判定（视觉优先 + 文本兜底）让模型产出一版改进提示词。 */
export async function revisePrompt(
  row: ReviewContextRow,
  rec: Record<string, unknown>,
): Promise<string> {
  const imageFeedback = repromptFeedbackOf(rec["imageReview"]);
  const textFeedback = repromptFeedbackOf(rec["review"]);
  const issues = [...new Set([...imageFeedback.issues, ...textFeedback.issues])];
  const suggestion = [
    ...new Set([imageFeedback.suggestion, textFeedback.suggestion].filter((item) => item !== "")),
  ].join("；");
  const cfg = await getLLMConfig({ taskType: "review" });
  const { prompt } = await completeLLMStructured(
    cfg,
    buildShotRepromptMessages(
      str(rec, "prompt") || str(rec, "description"),
      { issues, suggestion },
      reviewContext(row, { sceneHeading: shotSceneHeading(row, rec) }),
    ),
    REPROMPT_SCHEMA,
  );
  const trimmed = prompt.trim();
  // 模型空返回时兜底回原提示词，避免把镜头提示词抹空（退回语义已由 applyReprompt 负责）。
  return trimmed || str(rec, "prompt") || str(rec, "description");
}
