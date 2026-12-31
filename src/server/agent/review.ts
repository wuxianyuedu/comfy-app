/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// 服务端 AI 评审执行器（Phase 8 · P8-1a）：消费 `review-types` 判定模型与 `llm/prompts` 构建器，把
// 「对分镜镜头 / 角色卡给过/不过判定」落成可测调用：读 `production` → 提炼文本 → 结构化补全 → 归一判定
// → 写回 `shot.review` / `character.review`。重生成：gacha 走 `applyShotRedo`（清产物 + 换新随机 seed + rev 自增，
// 换种子重出）；reprompt 先据意见产出提示词再 `applyReprompt`（同样换新随机 seed）。只写内容列（`patchContent`），不碰 run / progress。
// 视觉评审（镜头图/成片）依赖多模态地基，留待 P8-2。
import "server-only";

import { TRPCError } from "@trpc/server";
import { asRecord } from "~/lib/is-record";

import { taskRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { scriptRevisionRepository } from "~/lib/core/repository-script-revision";
import { completeLLM, completeLLMStructured, getLLMConfig } from "~/lib/llm/server";
import { buildScriptReviewMessages, buildScriptRevisionMessages } from "~/lib/llm/prompts";
import {
  applyCharacterAssetReview,
  type CharacterAssetKind,
} from "~/lib/production/character-asset-review";
import {
  applyImageReview,
  applyScriptReview,
  normalizeReviewVerdict,
  normalizeScriptReviewState,
  reviewScoreMean,
  weakScoreEntries,
  type ReviewVerdict,
} from "~/lib/production/review-types";
import { normalizeQcReading, videoQcReadingFromReview } from "~/lib/workshop/video-qc";
import { parseIdeaToScenesDetailed } from "~/lib/workshop/script-parser";
import {
  analyzeScriptQuality,
  mergeScriptQualityScores,
  scriptQualitySuggestion,
} from "~/lib/workshop/script-quality";
import {
  applyRubricThreshold,
  renderRubricForPrompt,
  rubricFor,
} from "~/lib/production/review-rubrics";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import type { ProductionRun } from "~/lib/production/run-types";
import { writeAiContentPatch } from "~/server/lib/change-request";
import {
  VERDICT_SCHEMA,
  findRecord,
  listForKind,
  loadRow,
  nowIso,
  reviewContext,
  str,
  scoreCharacterAssetImage,
  scoreShotImage,
} from "./review-parts";
import { scoreShotVideo } from "./review-video";
import { targetDurationSecOfProject } from "./review-script-target";
import { projectMeta } from "./run-engine-execs-shared";
import {
  expectedDurationOfShot,
  hasAudioPlanOf,
  measureVideoQc,
} from "~/server/film/video-qc-measure";

export { reviewContent, reviewShotImage } from "./review-parts";
export type { ReviewKind } from "./review-parts";
export { regenerateShot } from "./review-regenerate";

/** 一次剧本评审的产出：判定 + 完整分数曲线（旧→新，含本轮；FR-QA-07「每轮分数可回看」）。 */
export type ScriptReviewOutcome = {
  history: Array<ReviewVerdict>;
  verdict: ReviewVerdict;
};

// ── 自动优选：抽卡 N 选 1（FR-QA-04④ · #2612）──────────────────

/** 单个候选的评分记录；verdict 为 null = 该候选没有产物可评（跳过）。 */
export type AutoselectCandidate = {
  imageUrl: string | null;
  taskId: string;
  verdict: ReviewVerdict | null;
};

export type AutoselectResult = {
  candidates: Array<AutoselectCandidate>;
  winnerImageUrl: string;
  winnerTaskId: string;
  winnerVerdict: ReviewVerdict;
};

/**
 * 抽卡优选：同镜头 2~4 个候选逐张打分（评审内核），均分最高者胜（平分取提交序在先）。
 * **不写 production**：赢家 imageUrl / taskId 由客户端经镜头草稿回写（草稿是内容真值，服务端直写会被反向覆盖）；
 * 赢家判定经 `applyImageReview` 落 `shot.imageReview`（与原入口同落点，同受 #2615 工坊覆盖隐患约束）。
 */
export async function autoselectShotImage(
  userId: string,
  projectId: string,
  shotId: string,
  taskIds: Array<string>,
): Promise<AutoselectResult> {
  if (taskIds.length < 2 || taskIds.length > 4) {
    throw new TRPCError({
      code: "BAD_REQUEST",
      message: "抽卡候选数量须在 2~4 张",
    });
  }
  const row = await loadRow(userId, projectId);
  const shots = listForKind(row, "shot");
  const rec = findRecord(shots, shotId);
  if (!rec) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `找不到要优选的镜头（id=${shotId}）`,
    });
  }

  /* 候选任务一趟批量取回（#5149）：只把「读任务」批量化，打分仍按候选顺序
   * 串行（LLM / IO 的既有语义不变）。 */
  const tasks = await taskRepository.findByIdsWithImages(taskIds);
  const byId = new Map(tasks.map((taskRow) => [taskRow.id, taskRow]));
  const seen = new Set<string>();
  const candidates: Array<AutoselectCandidate> = [];
  for (const taskId of taskIds) {
    if (seen.has(taskId)) {
      continue;
    }
    seen.add(taskId);
    const task = byId.get(taskId);
    /* 等价形态：`userId` 是必填 string，不存在「task 为 null 而 userId 也是
     * undefined」那一支（`prefer-optional-chain` 要的就是这一句）。 */
    if (task?.userId !== userId) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `候选任务不存在或不属于当前用户：${taskId}`,
      });
    }
    const image = task.images.find((i) => i.isCover) ?? task.images[0];
    if (!image) {
      candidates.push({ taskId, imageUrl: null, verdict: null });
      continue;
    }
    const verdict = await scoreShotImage(row, rec, image.localPath);
    candidates.push({ taskId, imageUrl: image.localPath, verdict });
  }
  // 判定与图地址在同一步收窄（predicate），后续消费点不再需要非空断言。
  const scored = candidates.filter(
    (
      c,
    ): c is AutoselectCandidate & {
      imageUrl: string;
      verdict: ReviewVerdict;
    } => c.verdict !== null && c.imageUrl !== null,
  );
  if (scored.length === 0) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "所有候选都没有产物可评审（先生成，再优选）",
    });
  }
  const winner = scored.reduce((best, c) =>
    (reviewScoreMean(c.verdict) ?? 0) > (reviewScoreMean(best.verdict) ?? 0) ? c : best,
  );
  /* 赢家判定落到镜头（与 reviewShotImage 同一落点；字段所有权见 #2615）。
   * 落判定收进内容写锁、锁内重读最新 shots（#4019，理由同 reviewShotImage）——
   * 逐候选打分的慢 IO 已在锁外完成。 */
  await withProductionContentLock(projectId, async () => {
    const fresh = listForKind(await loadRow(userId, projectId), "shot");
    if (!findRecord(fresh, shotId)) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `要优选的镜头已不存在（id=${shotId}）`,
      });
    }
    const nextShots = applyImageReview(fresh, shotId, winner.verdict);
    await productionRepository.patchContent(userId, projectId, {
      shots: nextShots,
    });
  });
  return {
    winnerTaskId: winner.taskId,
    winnerImageUrl: winner.imageUrl,
    winnerVerdict: winner.verdict,
    candidates,
  };
}

/**
 * 评审整份剧本（FR-QA-07 ② · #2477 地基）：调模型给判定 → 写回 `production.scriptReview`
 * 列（含轮次历史，`applyScriptReview`）→ 返回判定与完整分数曲线（`[...history, review]`，
 * 供 UI「每轮分数可回看」）。剧本是项目级内容，没有实体 id；路由形态见 `run.reviewScript`。
 * 确定性质量分析先算篇幅 / 重复 / 可拍性上限，并作为评分低分项进入定向改写。
 */
export async function reviewScript(
  userId: string,
  projectId: string,
): Promise<ScriptReviewOutcome> {
  const row = await loadRow(userId, projectId);
  if (!row.scriptMarkdown.trim()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "该项目还没有剧本（先在工坊产出剧本再评审）",
    });
  }

  const cfg = await getLLMConfig({ taskType: "review" });
  const rubric = rubricFor("script", row.type);
  const targetDurationSec = await targetDurationSecOfProject(projectId);
  const quality = analyzeScriptQuality(row.scriptMarkdown, {
    type: row.type,
    tone: row.tone,
    targetDurationSec,
  });
  const raw = await completeLLMStructured(
    cfg,
    buildScriptReviewMessages(
      row.scriptMarkdown,
      // 剧本本身就是评审对象：上下文里不再带剧本节选（避免同一段文本进两遍）。
      { ...reviewContext(row), scriptExcerpt: "" },
      rubric ? renderRubricForPrompt(rubric) : undefined,
      quality.summary,
    ),
    VERDICT_SCHEMA,
  );
  const modelVerdict = normalizeReviewVerdict(raw);
  if (!modelVerdict) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "模型评审返回缺 pass 判据（无法归一成判定）",
    });
  }
  const verdict: ReviewVerdict = {
    ...modelVerdict,
    issues: [...new Set([...modelVerdict.issues, ...quality.issues])],
    suggestion:
      modelVerdict.suggestion.trim() === ""
        ? scriptQualitySuggestion(quality.findings)
        : modelVerdict.suggestion,
    scoredAt: nowIso(),
    scores: mergeScriptQualityScores(modelVerdict.scores, quality.findings),
    ...(rubric ? { rubricVersion: rubric.version } : {}),
  };
  const gated = applyRubricThreshold(verdict, rubric);
  /* 写回收进 per-project 内容写锁（ISSUE #3864）：锁内重读最新剧本评审位，
   * 叠加本轮判定——评审的模型调用（秒~分钟级）留在锁外。 */
  let history: Array<ReviewVerdict> = [];
  await withProductionContentLock(projectId, async () => {
    const fresh = await loadRow(userId, projectId);
    const next = applyScriptReview(fresh.scriptReview, gated);
    history = [...next.history, next.review ?? gated];
    await productionRepository.patchContent(userId, projectId, {
      scriptReview: next,
    });
  });
  return {
    verdict: gated,
    history,
  };
}

/**
 * 按评审判定定向改写剧本（FR-QA-07 ④ · #2478）：消费上一轮低分维度与逐条缺陷产出改进版；旧版压进
 * `scriptReview.revisions` 留档（人可回看/接管，AI 下轮从人改的版本继续）。没评过就拒改 ——
 * 「定向」来自评审意见，凭空改会退化成整篇重生成。
 */
export async function reviseScript(
  userId: string,
  projectId: string,
  actor?: { run: Pick<ProductionRun, "approvalMode" | "runId"> },
): Promise<string> {
  const row = await loadRow(userId, projectId);
  if (!row.scriptMarkdown.trim()) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "该项目还没有剧本（先在工坊产出剧本再改写）",
    });
  }
  const state = normalizeScriptReviewState(row.scriptReview);
  if (!state.review) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "这份剧本还没有评审判定（先评审、拿到低分维度再定向改写）",
    });
  }

  const cfg = await getLLMConfig({ taskType: "review" });
  const rubric = rubricFor("script", row.type);
  const dimensionLabels = new Map(
    (rubric?.dimensions ?? []).map((dimension) => [dimension.key, dimension.label]),
  );
  const md = (
    await completeLLM(
      cfg,
      buildScriptRevisionMessages(
        row.scriptMarkdown,
        {
          issues: state.review.issues,
          suggestion: state.review.suggestion,
          lowScores: weakScoreEntries(state.review).map((entry) => ({
            ...entry,
            key: dimensionLabels.get(entry.key) ?? entry.key,
          })),
        },
        { ...reviewContext(row), scriptExcerpt: "" },
      ),
    )
  ).trim();
  if (!md) {
    throw new TRPCError({
      code: "UNPROCESSABLE_CONTENT",
      message: "模型未返回改写后的剧本（保留原剧本，可重试）",
    });
  }

  /* 写回收进 per-project 内容写锁（ISSUE #3864）：锁内重读最新剧本与评审位，
   * 旧版留档基于**当前**剧本（不是读行时的旧快照）；改写的模型调用留在锁外。
   * 留档落独立 `scriptRevision` 行，不再挤 JSON 列的 3 条上限。 */
  await withProductionContentLock(projectId, async () => {
    const fresh = await loadRow(userId, projectId);
    const freshState = normalizeScriptReviewState(fresh.scriptReview);
    const nextReview = {
      review: freshState.review,
      history: freshState.history,
      humanVerdict: freshState.humanVerdict,
      revisions: [],
      ...(freshState.invalidatedAt === undefined
        ? {}
        : { invalidatedAt: freshState.invalidatedAt }),
    };
    const scenes = parseIdeaToScenesDetailed(md, projectMeta(fresh)).scenes;
    if (actor === undefined) {
      await productionRepository.patchContent(userId, projectId, {
        scriptMarkdown: md,
        scriptReview: nextReview,
        scenes,
      });
    } else {
      const result = await writeAiContentPatch({
        userId,
        projectId,
        run: actor.run,
        patch: { scriptMarkdown: md, scriptReview: nextReview, scenes },
        reason: "run.revise_script：AI 按评审意见改写剧本",
      });
      if (result.status === "pending") {
        return;
      }
    }
    await scriptRevisionRepository.migrateLegacyRevisions(userId, projectId, fresh);
    await scriptRevisionRepository.snapshot({
      projectId,
      userId,
      reason: "ai-revise",
      markdown: fresh.scriptMarkdown,
      reviewSnapshot: {
        review: freshState.review,
        history: freshState.history,
        humanVerdict: freshState.humanVerdict,
      },
    });
  });
  return md;
}

/**
 * 评审一个角色资产（定妆照 / 三视图）：看图 + 角色卡描述（三视图另附定妆照参照），
 * 判定写回 `character.portraitReview` / `character.threeViewReview`。
 */
export async function reviewCharacterAsset(
  userId: string,
  projectId: string,
  characterId: string,
  assetKind: CharacterAssetKind,
): Promise<ReviewVerdict> {
  const row = await loadRow(userId, projectId);
  const rec = findRecord(listForKind(row, "character"), characterId);
  if (!rec) {
    throw new TRPCError({
      code: "NOT_FOUND",
      message: `找不到要评审的角色（id=${characterId}）`,
    });
  }
  const verdict = await scoreCharacterAssetImage(row, rec, assetKind);
  await withProductionContentLock(projectId, async () => {
    const fresh = await loadRow(userId, projectId);
    const freshList = listForKind(fresh, "character");
    if (!findRecord(freshList, characterId)) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `要评审的角色已不存在（id=${characterId}）`,
      });
    }
    const nextList = applyCharacterAssetReview(freshList, characterId, assetKind, verdict);
    await productionRepository.patchContent(userId, projectId, { characters: nextList });
  });
  return verdict;
}

/**
 * 评审一条镜头的视频（多模态）：先做实测质检（ffprobe 时长 / 首帧 dHash / 闪烁分），
 * 再抽 5 帧对照生效定妆照给视觉评审，合并后写回 `shot.videoQC` 与 `shot.videoReview`。
 */
export async function reviewShotVideo(
  userId: string,
  projectId: string,
  shotId: string,
  videoUrlOverride?: string,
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
  const videoUrl = (videoUrlOverride ?? str(rec, "clipUrl")).trim();
  if (videoUrl === "") {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "该镜头还没有生成视频（先生成视频再评审）",
    });
  }
  const measured = await measureVideoQc({
    clipUrl: videoUrl,
    expectedSec: expectedDurationOfShot(rec),
    hasAudioPlan: hasAudioPlanOf(rec),
    imageUrl: str(rec, "imageUrl"),
  });
  const verdict = await scoreShotVideo(row, rec, videoUrl, measured.durationSec);
  const reading = videoQcReadingFromReview(verdict, {
    ...normalizeQcReading(rec["videoQC"]),
    ...measured,
  });
  await withProductionContentLock(projectId, async () => {
    const fresh = listForKind(await loadRow(userId, projectId), "shot");
    if (!findRecord(fresh, shotId)) {
      throw new TRPCError({
        code: "NOT_FOUND",
        message: `要评审的镜头已不存在（id=${shotId}）`,
      });
    }
    const next = fresh.map((raw) => {
      const item = asRecord(raw);
      if (!item || item["id"] !== shotId) {
        return raw;
      }
      return { ...item, videoQC: reading, videoReview: verdict };
    });
    await productionRepository.patchContent(userId, projectId, { shots: next });
  });
  return verdict;
}
