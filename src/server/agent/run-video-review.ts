/**
 * run 视频阶段质量检查执行器：`review_videos` 动作。
 *
 * 逐镜：
 *   1. 从 `run.videoFilmId` 对应影片取该镜已成功的 `videoPath`（视频阶段还没回写 Shot.clipUrl）；
 *   2. 做实测质检（ffprobe 时长 / 首帧 dHash 汉明距离 / 帧间闪烁分）；
 *   3. 抽 5 帧做多模态视觉评审（角色一致性 / 畸变 / 提示词对齐）；
 *   4. 合并写回 `Shot.videoQC` 与 `Shot.videoReview`，并回写 `clipUrl` / `clipStatus`。
 *
 * 视觉评审本身失败不把整轮 run 判 failed：实测读数照写、质检面板显示「没量到」，
 * 规划器会把该镜停在人工停点，不冒充通过。
 */
/* sequential-await: 逐镜检查并汇总读取当前镜头，顺序执行避免并发覆盖同一镜头数组 */
import "server-only";

import { productionRepository } from "~/lib/core/repository-production";
import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { logger } from "~/lib/core/logger";
import { asRecord } from "~/lib/is-record";
import { withProductionContentLock } from "~/lib/production/content-write-lock";
import type { ReviewVerdict } from "~/lib/production/review-types";
import type { ProductionRun, ProductionRunView } from "~/lib/production/run-types";
import { errorMessage, errorText } from "~/lib/error-message";
import type { Production } from "~/server/db/schema";
import {
  normalizeQcReading,
  videoQcReadingFromReview,
  type VideoQcReading,
} from "~/lib/workshop/video-qc";
import { summarizeReadings } from "~/lib/production/run-types-video-qc";
import { scoreShotVideo } from "./review-video";
import { findRecord, listForKind, str } from "./review-parts";
import {
  expectedDurationOfShot,
  hasAudioPlanOf,
  measureVideoQc,
  type VideoQcMeasurement,
} from "~/server/film/video-qc-measure";
import type { ExecResult } from "./run-engine-execs-shared";

type ShotUpdate = {
  clipUrl: string;
  reading: VideoQcReading;
  verdict: ReviewVerdict | null;
};

function measuredReading(priorRaw: unknown, measured: VideoQcMeasurement): VideoQcReading {
  const prior = normalizeQcReading(priorRaw);
  return {
    ...measured,
    hasAudio: measured.hasAudio ?? prior.hasAudio,
    hasClip: true,
    ...(prior.lipSyncScore === undefined ? {} : { lipSyncScore: prior.lipSyncScore }),
  };
}

async function measureAndReviewShot(
  row: Production,
  rec: Record<string, unknown>,
  cluster: { clipUrl: string },
): Promise<{ reading: VideoQcReading; verdict: ReviewVerdict | null; warning?: string }> {
  const measured = await measureVideoQc({
    clipUrl: cluster.clipUrl,
    expectedSec: expectedDurationOfShot(rec),
    hasAudioPlan: hasAudioPlanOf(rec),
    imageUrl: str(rec, "imageUrl"),
  });
  const base = measuredReading(rec["videoQC"], measured);
  try {
    const verdict = await scoreShotVideo(row, rec, cluster.clipUrl, measured.durationSec);
    return { reading: videoQcReadingFromReview(verdict, base), verdict };
  } catch (error: unknown) {
    const reason = errorMessage(error, "视觉评审失败");
    logger.warn(
      `[run] 镜头 ${str(rec, "id")} 视频视觉评审失败，仅写入实测读数：${errorText(error, "视频视觉评审")}`,
    );
    return {
      reading: base,
      verdict: null,
      warning: `镜头 ${str(rec, "id")} 视觉评审失败（${reason}），仅写入实测读数`,
    };
  }
}

async function writeShotUpdates(
  userId: string,
  projectId: string,
  updates: ReadonlyMap<string, ShotUpdate>,
): Promise<void> {
  await withProductionContentLock(projectId, async () => {
    const fresh = await productionRepository.getForUser(userId, projectId);
    const shots = fresh ? listForKind(fresh, "shot") : [];
    const next = shots.map((raw) => {
      const rec = asRecord(raw);
      const id = rec?.["id"];
      const update = typeof id === "string" ? updates.get(id) : undefined;
      if (!rec || update === undefined) {
        return raw;
      }
      return {
        ...rec,
        clipUrl: update.clipUrl,
        clipStatus: "done",
        videoQC: update.reading,
        ...(update.verdict === null ? {} : { videoReview: update.verdict }),
      };
    });
    if (updates.size > 0) {
      await productionRepository.patchContent(userId, projectId, { shots: next });
    }
  });
}

function summarize(
  readings: ReadonlyArray<VideoQcReading>,
  warnings: ReadonlyArray<string>,
): string {
  const { failed, passed, unmeasured } = summarizeReadings(readings);
  const parts = [`视频质检：通过 ${passed}`, `返修 ${failed}`, `没量到 ${unmeasured}`];
  if (warnings.length > 0) {
    parts.push(`${warnings.length} 镜视觉评审失败`);
  }
  return parts.join(" / ");
}

/** 主调用点：`review_videos` 动作。 */
export async function execReviewVideos(
  userId: string,
  projectId: string,
  run: ProductionRun,
  view: ProductionRunView,
  shotIds: Array<string>,
): Promise<ExecResult> {
  if (run.videoFilmId === "") {
    return { ok: false, error: "缺少逐镜视频影片，无法做视频质检" };
  }
  const film = await filmRepository.findById(run.videoFilmId);
  if (!film) {
    return { ok: false, error: "逐镜视频影片不存在，无法做视频质检" };
  }
  const row = await productionRepository.getForUser(userId, projectId);
  if (!row) {
    return { ok: false, error: "该项目还没有生产数据，无法做视频质检" };
  }
  const filmShots = await filmShotRepository.listByFilm(film.id);
  const clipByShotId = new Map<string, string>();
  for (const shot of filmShots) {
    if (shot.status === "SUCCEEDED" && shot.videoPath) {
      clipByShotId.set(shot.shotId ?? shot.id, shot.videoPath);
    }
  }
  const shots = listForKind(row, "shot");
  const revById = new Map(view.shots.map((shot) => [shot.id, shot.rev]));
  const updates = new Map<string, ShotUpdate>();
  const readings: Array<VideoQcReading> = [];
  const warnings: Array<string> = [];
  const reviewed = { ...run.videoReviewedRev };
  for (const shotId of shotIds) {
    const rec = findRecord(shots, shotId);
    const clipUrl = clipByShotId.get(shotId);
    if (!rec) {
      return { ok: false, error: `找不到要质检的镜头（id=${shotId}）` };
    }
    if (clipUrl === undefined) {
      return { ok: false, error: `镜头 ${shotId} 没有已完成的片段，无法做视频质检` };
    }
    const result = await measureAndReviewShot(row, rec, { clipUrl });
    updates.set(shotId, { clipUrl, reading: result.reading, verdict: result.verdict });
    readings.push(result.reading);
    if (result.warning !== undefined) {
      warnings.push(result.warning);
    }
    const rev = revById.get(shotId);
    if (rev !== undefined) {
      reviewed[shotId] = rev;
    }
  }
  await writeShotUpdates(userId, projectId, updates);
  return {
    ok: true,
    summary: summarize(readings, warnings),
    run: { ...run, videoReviewedRev: reviewed },
  };
}
