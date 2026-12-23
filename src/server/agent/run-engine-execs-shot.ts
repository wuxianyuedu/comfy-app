/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
// run 引擎的**镜头与成片侧执行器**（ISSUE #6455 从 `run-engine.ts` 拆出）：镜头评审 /
// 成片启动。每个执行器只做一件事，写回走 `patchContent`。

import { logger } from "~/lib/core/logger";
import { productionRepository } from "~/lib/core/repository-production";
import {
  REVIEW_MAX_RETRY,
  type ProductionRun,
  type ProductionRunView,
} from "~/lib/production/run-types";
import { applyShotRedo } from "~/lib/production/sync";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import { reviewContent, reviewShotImage } from "~/server/agent/review";
import { recoverFilmStart } from "~/server/agent/run-film-recovery";
import { errorMessage, errorText } from "~/lib/error-message";

import { nowIso, type ExecResult } from "./run-engine-execs-shared";
import { filmOptionsFromRun } from "./run-film-options";

/**
 * 一镜的**AI 双裁判**：文本评审必跑，视觉评审只在已出图时跑（没图就只看文本，
 * 退化回旧行为）。返回 `null` 表示文本评审本身失败（传输 / 模型异常）——
 * 那种情形由调用方按「定稿保留」兜底，不当作「图没过」。
 *
 * 抽出来是为了守住 `max-depth`（4 层）：原写法把「文本 try → 视觉 try」两层
 * catch 摞在循环体里，第 5 层刚好越界；搬成一层函数调用后判据仍在同一处。
 */
async function aiShotVerdict(
  userId: string,
  projectId: string,
  shotId: string,
  hasImage: boolean,
): Promise<{ imageReviewed: number; pass: boolean } | null> {
  try {
    const textVerdict = await reviewContent(userId, projectId, "shot", shotId);
    let imagePass: boolean | null = null;
    let imageReviewed = 0;
    if (hasImage) {
      try {
        imagePass = (await reviewShotImage(userId, projectId, shotId)).pass;
        imageReviewed = 1;
      } catch {
        // 视觉评审传输/模型异常：不阻断、不当作「图没过」，按「未拿到图判据」处理
        // （与文本同口径）—— 真的图崩会由模型给 pass=false 触发返工。
        imagePass = null;
      }
    }
    return { pass: textVerdict.pass && (imagePass ?? true), imageReviewed };
  } catch {
    return null;
  }
}

/**
 * 自动评审执行器（Phase 8 · P8-1c + P8-2）：逐镜「文本 + 图」双裁判 —— `reviewContent` → `shot.review`、`reviewShotImage` → `shot.imageReview`（仅已出图），**都过**才算通过（FR-QA-07⑤）。
 * 通过 → 记 `reviewedShotRev[id]=rev` 定稿；不合格且未达上限 → `reviewAttempts[id]++` + `applyShotRedo`（清图 + rev 自增）回到待生图重审；已达 `REVIEW_MAX_RETRY` → 同样定稿保留、停止返工（保证收敛转人工）。
 * 评审本身失败（传输/模型异常）按「定稿保留」兜底，避免反复重试坏镜；文本意见仍供 reprompt 改写用。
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
  const revById = new Map(view.shots.map((s) => [s.id, s.rev]));
  const rerollIds: Array<string> = [];
  let passed = 0;
  let exhausted = 0;
  let imageReviewed = 0;

  for (const shotId of shotIds) {
    const rev = revById.get(shotId) ?? 0;
    const shotView = view.shots.find((s) => s.id === shotId);
    const hasImage = shotView?.hasImage ?? false;
    // 人工裁决优先（#2480 · FR-AG-02）：裁决快照与当前 rev 相等才新鲜（有效）——
    // 人通过 → 直接定稿（不花 AI 评审的调用）；人否决 → 判不合格走抽卡重出
    // （rev 抬高后旧裁决自然失效，AI 评审兜底接管）。不新鲜 → AI 双裁判。
    const human = shotView?.humanVerdict ?? null;
    const humanFresh = human?.rev === rev;
    let pass: boolean;
    if (humanFresh && human.pass) {
      reviewed[shotId] = rev;
      passed++;
      continue;
    }
    if (humanFresh && !human.pass) {
      pass = false;
    } else {
      const verdict = await aiShotVerdict(userId, projectId, shotId, hasImage);
      /* 文本评审本身失败：不阻断流水线，按「定稿保留」处理，避免反复重试坏镜。 */
      if (verdict === null) {
        reviewed[shotId] = rev;
        continue;
      }
      pass = verdict.pass;
      imageReviewed += verdict.imageReviewed;
    }
    if (pass) {
      reviewed[shotId] = rev;
      passed++;
    } else if ((attempts[shotId] ?? 0) < REVIEW_MAX_RETRY) {
      attempts[shotId] = (attempts[shotId] ?? 0) + 1;
      rerollIds.push(shotId);
    } else {
      reviewed[shotId] = rev; // 达上限：保留当前结果、定稿，停止返工，转人工
      exhausted++;
    }
  }

  if (rerollIds.length > 0) {
    /* 抽卡重出收进 per-project 内容写锁（ISSUE #3864）：锁内重读最新 shots
     * 再叠 applyShotRedo，不与评审器 / 人工裁决 / 成片回写互相覆盖。 */
    await withProductionContentLock(projectId, async () => {
      const fresh = await productionRepository.getForUser(userId, projectId);
      let shots: Array<unknown> = fresh && Array.isArray(fresh.shots) ? fresh.shots : [];
      for (const id of rerollIds) {
        shots = applyShotRedo(shots, id);
      }
      await productionRepository.patchContent(userId, projectId, { shots });
    });
  }

  const parts = [`${passed} 通过`];
  if (rerollIds.length > 0) {
    parts.push(`${rerollIds.length} 抽卡重出`);
  }
  if (exhausted > 0) {
    parts.push(`${exhausted} 达上限保留`);
  }
  if (imageReviewed > 0) {
    parts.push(`${imageReviewed} 已视觉评审`);
  }
  return {
    ok: true,
    summary: `逐镜评审：${parts.join(" / ")}`,
    run: { ...run, reviewedShotRev: reviewed, reviewAttempts: attempts },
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
    void import("~/server/film/compose-film").then((m) => m.composeFilm(run.videoFilmId));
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
