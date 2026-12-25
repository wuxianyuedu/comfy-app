/**
 * run 逐镜视频执行器（ISSUE #5211）：`render_videos` 阶段从 run-engine 拆出——
 * 它跟着「视频片段怎么起、什么时候算齐」这一维动，而 run-engine 跟着循环控制动。
 * 先起一条只生成片段、不自动合成的影片；片段全部 SUCCEEDED 才让规划器进入成片阶段。
 * `shotIds` 让镜头 rev 变化后只重出那些镜头，已就绪片段不重生成。
 *
 * 部分镜头失败时不再清空 `videoFilmId`：复用同一条影片，只把失败镜头按重试口径
 * （每镜最多 3 次、指数退避；前置条件错误不自动重试）补跑，已成功镜头原样保留。
 */
import "server-only";

import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import {
  markActionProcessed,
  type ProductionRun,
  type ProductionRunView,
} from "~/lib/production/run-types";
import { readClipDecision, type ClipDecisionState } from "~/lib/film/clip-approval";
import { errorMessage, errorText } from "~/lib/error-message";
import { sleep } from "~/lib/with-timeout";
import { filmOptionsFromRun } from "./run-film-options";
import { decideVideoRetry } from "./run-video-retry";

export type VideoExecResult = {
  error?: string;
  ok: boolean;
  run?: ProductionRun;
  /** 纯等待步不写执行日志，避免逐拍轮询刷屏。 */
  skipLog?: boolean;
  summary?: string;
  /** 仍在等待片段生成（排队 / 运行 / 驳回重出）：引擎休眠后重试，不消耗执行步数。 */
  waiting?: boolean;
  warnings?: Array<string>;
};

type FilmRow = NonNullable<Awaited<ReturnType<typeof filmRepository.findById>>>;
type FilmShotRow = Awaited<ReturnType<typeof filmShotRepository.listByFilm>>[number];

function withInitialAttempts(
  current: Record<string, number>,
  shotIds: ReadonlyArray<string>,
): Record<string, number> {
  const next = { ...current };
  for (const shotId of shotIds) {
    next[shotId] = 1;
  }
  return next;
}

function startedResult(
  run: ProductionRun,
  started: { warnings?: Array<string> } | undefined,
  baseSummary: string,
  attempts: Record<string, number>,
): VideoExecResult {
  const warnings = started?.warnings ?? [];
  return {
    ok: true,
    summary: warnings.length === 0 ? baseSummary : `${baseSummary}；${warnings.join("；")}`,
    run: { ...run, videoAttempts: attempts },
    ...(warnings.length === 0 ? {} : { warnings }),
  };
}

async function startExistingFilm(
  run: ProductionRun,
  film: FilmRow,
  attempts: Record<string, number>,
  summary: string,
): Promise<VideoExecResult> {
  const { startFilm } = await import("~/server/film/orchestrator");
  const started = await startFilm(film.id, { skipCompose: true });
  return startedResult(run, started, summary, attempts);
}

async function retryFailedShots(
  run: ProductionRun,
  film: FilmRow,
  shots: ReadonlyArray<FilmShotRow>,
): Promise<VideoExecResult> {
  const decision = decideVideoRetry(shots, run.videoAttempts);
  if (decision === null) {
    return { ok: true, skipLog: true, waiting: true, summary: "逐镜视频生成中" };
  }
  if (decision.kind === "fail") {
    return { ok: false, error: decision.error };
  }
  if (decision.delayMs > 0) {
    await sleep(decision.delayMs);
  }
  if (film.status === "GENERATING") {
    const retryScope = shots.some((shot) => shot.status === "TIMEOUT")
      ? "失败或超时镜头"
      : "失败镜头";
    await filmRepository.markFailed(film.id, `存在${retryScope}，准备只重跑${retryScope}`);
  } else if (film.status !== "FAILED") {
    return { ok: false, error: `视频影片当前状态为 ${film.status}，无法自动重试` };
  }
  return startExistingFilm(run, film, decision.nextAttempts, decision.summary);
}

function clipDecisionsOf(shots: ReadonlyArray<FilmShotRow>): Record<string, ClipDecisionState> {
  const decisions: Record<string, ClipDecisionState> = {};
  for (const shot of shots) {
    decisions[shot.shotId ?? shot.id] = readClipDecision(shot.params);
  }
  return decisions;
}

function rejectedShotsOf(shots: ReadonlyArray<FilmShotRow>): Array<FilmShotRow> {
  return shots.filter((shot) => readClipDecision(shot.params).decision === "rejected");
}

async function resumeExistingFilm(
  run: ProductionRun,
  view: ProductionRunView,
  shotIds: Array<string>,
): Promise<VideoExecResult> {
  const film = await filmRepository.findById(run.videoFilmId);
  if (!film) {
    return {
      ok: false,
      error: "视频影片不存在，已释放认领，请重试",
      run: { ...run, videoFilmId: "", videoStartedAt: "" },
    };
  }
  const shots = await filmShotRepository.listByFilm(film.id);
  if (shots.some((shot) => shot.status === "QUEUED" || shot.status === "RUNNING")) {
    return { ok: true, skipLog: true, waiting: true, summary: "逐镜视频生成中" };
  }
  if (shots.length > 0 && shots.every((shot) => shot.status === "SUCCEEDED")) {
    const rejected = rejectedShotsOf(shots);
    if (rejected.length > 0) {
      const labels = rejected.map((shot) => `第 ${shot.order + 1} 镜`).join("、");
      if (film.status === "GENERATING" || film.status === "COMPOSING") {
        await filmRepository.markFailed(film.id, `被驳回片段等待重出：${labels}`);
      }
      await filmShotRepository.resetRejectedShots(film.id);
      const restarted = await startExistingFilm(
        run,
        film,
        run.videoAttempts,
        `被驳回片段重出：仅 ${labels}`,
      );
      /* 自动重出期间继续轮询，不把阶段停点误当成重出完成。 */
      return { ...restarted, skipLog: true, waiting: true };
    }
    return {
      ok: true,
      skipLog: true,
      summary: "逐镜视频已就绪，等待成片阶段合成",
      run: markActionProcessed(
        {
          ...run,
          clipDecisions: clipDecisionsOf(shots),
          videoDoneAt: new Date().toISOString(),
        },
        view,
        { kind: "render_videos", shotIds },
      ),
    };
  }
  if (shots.some((shot) => shot.status === "FAILED" || shot.status === "TIMEOUT")) {
    return retryFailedShots(run, film, shots);
  }
  if (film.status === "FAILED" && shots.some((shot) => shot.status === "IDLE")) {
    return startExistingFilm(run, film, run.videoAttempts, "已继续启动逐镜视频（只补未就绪镜头）");
  }
  return {
    ok: false,
    error: "视频影片没有可重试的镜头，已释放认领，请重试",
    run: { ...run, videoFilmId: "", videoStartedAt: "" },
  };
}

async function createAndStartFilm(
  userId: string,
  projectId: string,
  run: ProductionRun,
  shotIds: Array<string>,
): Promise<VideoExecResult> {
  const startedAt = new Date().toISOString();
  const attempts = withInitialAttempts(run.videoAttempts, shotIds);
  let createdFilmId = "";
  try {
    const { createFilmFromProject, startFilm } = await import("~/server/film/orchestrator");
    const created = await createFilmFromProject({
      ...filmOptionsFromRun(run),
      userId,
      projectId,
      videoWorkflowId: run.videoWorkflowId || undefined,
      imageWorkflowId: run.imageWorkflowId || undefined,
      shotIds,
    });
    createdFilmId = created.id;
    const started = await startFilm(created.id, { skipCompose: true });
    return {
      ...startedResult(run, started, `已启动逐镜视频（${shotIds.length} 镜）`, attempts),
      run: {
        ...run,
        videoAttempts: attempts,
        videoFilmId: created.id,
        videoStartedAt: startedAt,
      },
    };
  } catch (error: unknown) {
    const failure = errorMessage(error, "启动逐镜视频失败");
    if (createdFilmId === "") {
      return { ok: false, error: failure };
    }
    await filmRepository
      .markFailed(createdFilmId, `启动逐镜视频失败：${failure}`)
      .catch((markError: unknown) => {
        logger.warn(
          `[agent] 标记视频影片失败未生效（film=${createdFilmId}）：${errorText(markError, "未知错误")}`,
        );
      });
    return {
      ok: false,
      error: `${failure}（影片已创建并保留，重试时只补未就绪镜头）`,
      run: {
        ...run,
        videoAttempts: attempts,
        videoFilmId: createdFilmId,
        videoStartedAt: startedAt,
      },
    };
  }
}

/** 主调用点：`render_videos` 动作。 */
export async function execVideos(
  userId: string,
  projectId: string,
  run: ProductionRun,
  view: ProductionRunView,
  shotIds: Array<string>,
): Promise<VideoExecResult> {
  if (run.videoFilmId !== "") {
    return resumeExistingFilm(run, view, shotIds);
  }
  return createAndStartFilm(userId, projectId, run, shotIds);
}
