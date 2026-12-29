/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// run 引擎的**镜头与成片侧执行器**（ISSUE #6455 从 `run-engine.ts` 拆出）：镜头评审 /
// 成片启动。每个执行器只做一件事，写回走 `patchContent`。

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import { sleep } from "~/lib/with-timeout";
import {
  appendRunStep,
  REVIEW_MAX_RETRY,
  type ProductionRun,
  type ProductionRunView,
} from "~/lib/production/run-types";
import { applyShotRedo } from "~/lib/production/sync";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { regenerateShot, reviewContent, reviewShotImage } from "~/server/agent/review";
import { recoverFilmStart } from "~/server/agent/run-film-recovery";
import { errorMessage, errorText } from "~/lib/error-message";

import { nowIso, type ExecResult } from "./run-engine-execs-shared";
import { filmOptionsFromRun } from "./run-film-options";
import { resolveRunStagePolicy } from "./run-skill-policy";

/** 单镜的 AI 评审结果：通过 / 不通过 / 评审本身失败（未得出结论）。 */
type ShotVerdictOutcome =
  | { kind: "pass" }
  | { kind: "fail" }
  | { facet: "text" | "visual"; kind: "unreviewed"; reason: string };

type ShotVerdict = { imageReviewed: number; outcome: ShotVerdictOutcome };

type ShotDecision = {
  detail: string;
  kind: "fail" | "pass" | "unreviewed";
};

type ShotView = ProductionRunView["shots"][number];

/**
 * 一镜的**AI 双裁判**：文本评审必跑，视觉评审只在已出图时跑（没图只按文本判）。
 * 评审抛错不冒充通过：返回 `unreviewed` 与失败面 / 原因，由调用方记为未评审并停在人工停点。
 */
async function aiShotVerdict(
  userId: string,
  projectId: string,
  shotId: string,
  hasImage: boolean,
  preTextPassed: boolean,
): Promise<ShotVerdict> {
  let textPass = true;
  if (!preTextPassed) {
    let textVerdict;
    try {
      textVerdict = await reviewContent(userId, projectId, "shot", shotId);
    } catch (error: unknown) {
      return {
        imageReviewed: 0,
        outcome: {
          facet: "text",
          kind: "unreviewed",
          reason: errorMessage(error, "未知错误"),
        },
      };
    }
    textPass = textVerdict.pass;
  }
  let imagePass: boolean | null = null;
  let imageReviewed = 0;
  if (hasImage) {
    try {
      imagePass = (await reviewShotImage(userId, projectId, shotId)).pass;
      imageReviewed = 1;
    } catch (error: unknown) {
      return {
        imageReviewed: 0,
        outcome: {
          facet: "visual",
          kind: "unreviewed",
          reason: errorMessage(error, "未知错误"),
        },
      };
    }
  }
  const pass = textPass && (imagePass ?? true);
  return { imageReviewed, outcome: pass ? { kind: "pass" } : { kind: "fail" } };
}

/** 单镜评审判定：人工裁决优先，否则跑 AI 双裁判并归成 pass / fail / unreviewed。 */
async function evaluateShot(
  userId: string,
  projectId: string,
  shotId: string,
  shotView: ShotView | undefined,
  options: { preTextPassed: boolean; rev: number },
): Promise<{ decision: ShotDecision; imageReviewed: number }> {
  const { preTextPassed, rev } = options;
  const human = shotView?.humanVerdict ?? null;
  if (human?.rev === rev) {
    return {
      imageReviewed: 0,
      decision: human.pass
        ? { kind: "pass", detail: `镜头 ${shotId} 人工通过，定稿` }
        : { kind: "fail", detail: `镜头 ${shotId} 人工否决` },
    };
  }
  const verdict = await aiShotVerdict(
    userId,
    projectId,
    shotId,
    shotView?.hasImage ?? false,
    preTextPassed,
  );
  if (verdict.outcome.kind === "unreviewed") {
    const label = verdict.outcome.facet === "visual" ? "视觉评审失败" : "文本评审失败";
    return {
      imageReviewed: verdict.imageReviewed,
      decision: {
        kind: "unreviewed",
        detail: `镜头 ${shotId} ${label}：${verdict.outcome.reason}`,
      },
    };
  }
  if (verdict.outcome.kind === "pass") {
    return {
      imageReviewed: verdict.imageReviewed,
      decision: { kind: "pass", detail: `镜头 ${shotId} 评审通过` },
    };
  }
  return {
    imageReviewed: verdict.imageReviewed,
    decision: { kind: "fail", detail: `镜头 ${shotId} 评审未通过` },
  };
}

function buildReviewSummary(counts: {
  exhausted: number;
  imageReviewed: number;
  passed: number;
  reprompt: number;
  reroll: number;
  unreviewed: number;
}): string {
  const parts = [`${counts.passed} 通过`];
  if (counts.reroll > 0) {
    parts.push(`${counts.reroll} 抽卡重出`);
  }
  if (counts.reprompt > 0) {
    parts.push(`${counts.reprompt} 改写重出`);
  }
  if (counts.unreviewed > 0) {
    parts.push(`${counts.unreviewed} 未评审`);
  }
  if (counts.exhausted > 0) {
    parts.push(`${counts.exhausted} 转人工`);
  }
  if (counts.imageReviewed > 0) {
    parts.push(`${counts.imageReviewed} 已视觉评审`);
  }
  return `逐镜评审：${parts.join(" / ")}`;
}

function preTextPassedFor(run: ProductionRun, shotId: string, rev: number): boolean {
  const passedRev = run.storyboardPassedRev[shotId];
  return passedRev !== undefined && passedRev >= rev;
}

/** 抽卡重出不换提示词：把出图前文本评审快照顺延到新 rev。 */
function advanceStoryboardSnapshotsForReroll(
  rerollIds: Array<string>,
  view: ProductionRunView,
  storyboardReviewed: Record<string, number>,
  storyboardPassed: Record<string, number>,
): void {
  for (const id of rerollIds) {
    const oldRev = view.shots.find((shot) => shot.id === id)?.rev ?? 0;
    const newRev = oldRev + 1;
    storyboardReviewed[id] = newRev;
    const passedRev = storyboardPassed[id];
    if (passedRev !== undefined && passedRev >= oldRev) {
      storyboardPassed[id] = newRev;
    }
  }
}

async function applyRerollShots(
  userId: string,
  projectId: string,
  rerollIds: Array<string>,
): Promise<void> {
  /* 抽卡重出收进 per-project 内容写锁：锁内重读最新 shots 再叠 applyShotRedo，
   * 不与评审器 / 人工裁决 / 成片回写互相覆盖。 */
  await withProductionContentLock(projectId, async () => {
    const fresh = await productionRepository.getForUser(userId, projectId);
    let shots: Array<unknown> = fresh && Array.isArray(fresh.shots) ? fresh.shots : [];
    for (const id of rerollIds) {
      shots = applyShotRedo(shots, id);
    }
    await productionRepository.patchContent(userId, projectId, { shots });
  });
}

/**
 * 自动评审执行器：逐镜双裁判，通过 → 定稿；不合格 → 抽卡重出，抽卡达上限后再自动改写提示词重出一次；
 * 改写后仍不过、或评审本身失败 → 记为未评审并停在人工停点（不冒充通过）。每次评审结果都写进 run 日志。
 */
export async function execReviewShots(
  userId: string,
  projectId: string,
  run: ProductionRun,
  view: ProductionRunView,
  shotIds: Array<string>,
): Promise<ExecResult> {
  const reviewed = { ...run.reviewedShotRev };
  const attempts = { ...run.reviewAttempts };
  const unreviewed = new Set(run.unreviewedShotIds);
  const reprompted = new Set(run.repromptedShotIds);
  const storyboardReviewed = { ...run.storyboardReviewedRev };
  const storyboardPassed = { ...run.storyboardPassedRev };
  const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
  const skillPolicy = await resolveRunStagePolicy(run, "review", { projectId });
  const maxRetry = skillPolicy.maxRetry ?? skillPolicy.candidateCount ?? REVIEW_MAX_RETRY;
  const rerollIds: Array<string> = [];
  const repromptIds: Array<string> = [];
  let nextRun = run;
  const logStep = (ok: boolean, detail: string): void => {
    nextRun = appendRunStep(nextRun, { ts: nowIso(), kind: "review_shots", ok, detail });
  };
  let passed = 0;
  let unreviewedNow = 0;
  let exhausted = 0;
  let imageReviewed = 0;

  for (const shotId of shotIds) {
    const rev = revById.get(shotId) ?? 0;
    const shotView = view.shots.find((s) => s.id === shotId);
    const { decision, imageReviewed: count } = await evaluateShot(
      userId,
      projectId,
      shotId,
      shotView,
      { preTextPassed: preTextPassedFor(run, shotId, rev), rev },
    );
    imageReviewed += count;
    if (decision.kind === "unreviewed") {
      unreviewed.add(shotId);
      unreviewedNow++;
      logger.warn(`[run] project=${projectId} ${decision.detail}`);
      logStep(false, decision.detail);
      continue;
    }
    if (decision.kind === "pass") {
      reviewed[shotId] = rev;
      unreviewed.delete(shotId);
      passed++;
      logStep(true, decision.detail);
      continue;
    }
    if ((attempts[shotId] ?? 0) < maxRetry) {
      attempts[shotId] = (attempts[shotId] ?? 0) + 1;
      unreviewed.delete(shotId);
      rerollIds.push(shotId);
      logStep(false, `镜头 ${shotId} 评审未通过：第 ${attempts[shotId]} 次抽卡重出`);
    } else if (reprompted.has(shotId)) {
      unreviewed.add(shotId);
      exhausted++;
      logStep(false, `镜头 ${shotId} 评审未通过且自动返工耗尽，转人工裁决`);
    } else {
      reprompted.add(shotId);
      unreviewed.delete(shotId);
      repromptIds.push(shotId);
      logStep(false, `镜头 ${shotId} 评审未通过：抽卡重试已达上限，改写提示词后重出`);
    }
  }

  if (rerollIds.length > 0) {
    advanceStoryboardSnapshotsForReroll(rerollIds, view, storyboardReviewed, storyboardPassed);
    await applyRerollShots(userId, projectId, rerollIds);
  }
  for (const shotId of repromptIds) {
    try {
      await regenerateShot(userId, projectId, shotId, "reprompt");
    } catch (error: unknown) {
      unreviewed.add(shotId);
      unreviewedNow++;
      const detail = `镜头 ${shotId} ${errorText(error, "改写提示词失败")}，转人工裁决`;
      logger.warn(`[run] project=${projectId} ${detail}`);
      logStep(false, detail);
    }
  }

  return {
    ok: true,
    summary: buildReviewSummary({
      exhausted,
      imageReviewed,
      passed,
      reprompt: repromptIds.length,
      reroll: rerollIds.length,
      unreviewed: unreviewedNow,
    }),
    run: {
      ...nextRun,
      reviewedShotRev: reviewed,
      reviewAttempts: attempts,
      repromptedShotIds: [...reprompted],
      storyboardPassedRev: storyboardPassed,
      storyboardReviewedRev: storyboardReviewed,
      unreviewedShotIds: [...unreviewed],
    },
  };
}

export async function execFilm(
  userId: string,
  projectId: string,
  run: ProductionRun,
): Promise<ExecResult> {
  if (run.videoFilmId !== "" && run.filmStartedAt === "") {
    /* 逐镜视频已单独跑完（ISSUE #5211）：成片阶段只对这份影片合成，不再重建管线。 */
    const { filmRepository } = await import("~/lib/core/repository");
    const ready = await filmRepository.findById(run.videoFilmId);
    if (!ready) {
      return { ok: false, error: "待合成的影片不存在，请重新跑逐镜视频" };
    }
    const startedAt = nowIso();
    const claimed = await productionRepository.claimFilmStart(userId, projectId, startedAt);
    if (!claimed) {
      return { ok: true, skipLog: true, summary: "成片合成中" };
    }
    /* 合成首查延到下一个宏任务：本拍返回后引擎要立刻回写 run（filmStartedAt 等），
     * 同轮微任务启动 composeFilm 会撞进那条回写事务的打开窗口（事务守卫）。 */
    void sleep(0)
      .then(async () => {
        const { composeFilm } = await import("~/server/film/compose-film");
        await composeFilm(run.videoFilmId);
      })
      .catch((error: unknown) => {
        logger.error(
          `[run] project=${projectId} 启动成片合成异常：${errorMessage(error, "未知错误")}`,
        );
      });
    return {
      ok: true,
      summary: "已启动成片合成（复用已就绪的逐镜视频）",
      run: { ...run, filmStartedAt: startedAt },
    };
  }
  /* 认领后崩溃/窗口中断的恢复：filmStartedAt 已写但 film 未必就绪。 */
  const recovered = await recoverFilmStart(userId, projectId, run);
  if (recovered !== null) {
    return recovered;
  }
  // 服务端直接调成片编排（引擎在服务器上跑，不能用浏览器端的 render-film-client）。
  // createFilmFromProject→start：服务端 watchFilm 逐镜视频 + composeFilm 合成 + syncFilmToProject 回写。
  /* 起片权先认领（ISSUE #3868）：filmStartedAt 原先要到本拍 saveRun 才落库，
   * 与起片之间隔着数分钟的逐镜生成——进程在窗口内崩溃（或 saveRun 失败），
   * 重启后 filmStartedAt 仍为空，用户再点一次启动会建出第二条完整成片管线。
   * 改成起片前先 CAS 认领：抢到才起片；起片失败立刻释放，下一拍可重试。 */
  const startedAt = nowIso();
  const claimed = await productionRepository.claimFilmStart(userId, projectId, startedAt);
  if (!claimed) {
    return { ok: true, skipLog: true, summary: "成片生成中（等待合成完成）" };
  }
  let createdFilmId: string | undefined;
  try {
    const { createFilmFromProject, startFilm } = await import("~/server/film/orchestrator");
    const created = await createFilmFromProject({
      ...filmOptionsFromRun(run),
      userId,
      projectId,
      videoWorkflowId: run.videoWorkflowId || undefined,
      imageWorkflowId: run.imageWorkflowId || undefined,
    });
    createdFilmId = created.id;
    await startFilm(created.id);
  } catch (error: unknown) {
    /* film 已落库但 startFilm 失败（ISSUE #3962）：若只清 run 标记会遗留孤儿
     * PARSING/IDLE 影片行。尽力将该 film 标记失败后再释放起片权，允许规划器重试。 */
    if (createdFilmId !== undefined) {
      try {
        const { filmRepository } = await import("~/lib/core/repository");
        await filmRepository.markFailed(
          createdFilmId,
          errorMessage(error, "启动成片失败（已补偿清理）"),
        );
      } catch {
        /* catch-ignore: 补偿失败不掩盖原始错误；起片权仍需释放以免卡死重试。 */
      }
    }
    await productionRepository.clearFilmStart(userId, projectId).catch((clearError: unknown) => {
      /* 释放失败要看得见（ISSUE #4267）：释放不掉 = filmStartedAt 永久残留，
       * 该项目在释放成功前无法再次起片；此处是起片失败的补偿路径，上抛会掩盖
       * 原始错误，只留痕。 */
      logger.warn(
        `[run] project=${projectId} ${errorText(clearError, "释放起片认领失败")}；释放前该项目无法再次起片`,
      );
    });
    return { ok: false, error: errorMessage(error, "启动成片失败") };
  }
  return {
    ok: true,
    summary: "已启动成片：服务端逐镜视频 + 合成中",
    run: { ...run, filmStartedAt: startedAt },
  };
}
