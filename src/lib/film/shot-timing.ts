/**
 * 镜头有效时长与选段区间（纯函数）：成片归一化、对白轨、字幕游标、
 * 质检期望时长与交付清单共用同一口径，避免选段裁剪后逐镜漂移。
 */
import { asRecord } from "~/lib/is-record";
import { normalizeSegments, selectedSegment, type ShotSegment } from "~/lib/workshop/segments";

export type ShotTimingSource = {
  duration?: number | null;
  params?: unknown;
};
export type FilmTimingSpec = {
  fps: number;
  framesPerShot: number;
};
export type ShotTiming = {
  /** 这一镜在成片里实际占用的时长（秒）：有选段取选段跨度，否则取整镜时长。 */
  duration: number;
  /** 选段在原始镜头里的起点（秒）；无选段为 0（对白音轨按它裁剪）。 */
  offset: number;
  /** 生效的第一段选段；无选段为 null。 */
  segment: ShotSegment | null;
};

/** 选段最短可合成时长（秒），与逐镜归一化的下限保持一致。 */
export const MIN_SEGMENT_DURATION = 0.1;

/** 整镜时长缺省时按帧数 / 帧率折算；帧率非法给 0。
 *  优先读镜头 params.fps（生成帧率），缺省才回落 film.fps（成片时间轴帧率）。 */
export function fallbackShotDurationOf(film: FilmTimingSpec, shot?: ShotTimingSource): number {
  const paramFps = asRecord(shot?.params)?.["fps"];
  const generationFps =
    typeof paramFps === "number" && Number.isFinite(paramFps) && paramFps > 0 ? paramFps : film.fps;
  return generationFps > 0 && Number.isFinite(film.framesPerShot)
    ? film.framesPerShot / generationFps
    : 0;
}

/** 镜头 params 里生效的第一段选段（形状收窄走 segments 的既有判据）。 */
export function selectedShotSegment(shot: { params?: unknown }): ShotSegment | null {
  return selectedSegment(normalizeSegments(asRecord(shot.params)?.["segments"]));
}

/** 镜头在成片里的有效时长与选段偏移（唯一口径）。 */
export function shotTimingOf(shot: ShotTimingSource, film: FilmTimingSpec): ShotTiming {
  const segment = selectedShotSegment(shot);
  if (segment !== null) {
    return {
      duration: Math.max(MIN_SEGMENT_DURATION, segment.end - segment.start),
      offset: segment.start,
      segment,
    };
  }
  const duration = shot.duration;
  const effective =
    typeof duration === "number" && Number.isFinite(duration) && duration > 0
      ? duration
      : fallbackShotDurationOf(film, shot);
  return { duration: effective, offset: 0, segment: null };
}

/** 镜头有效时长（秒）：有选段取 `end - start`，否则取整镜时长。 */
export function effectiveShotDuration(shot: ShotTimingSource, film: FilmTimingSpec): number {
  return shotTimingOf(shot, film).duration;
}
