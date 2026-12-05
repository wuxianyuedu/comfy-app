/**
 * 剧集级交付清单聚合（FR-SR-05 / ISSUE #2821）：逐集取成片（`filmRepository.findByProjectId`），
 * 汇总成片路径 / 分辨率 / 时长 / 文件大小 / 字幕文件，与 `src/lib/production/delivery-manifest`
 * 的纯函数同源（封面缺省回落集行 coverUrl、简介同理）。**缺的字段标 null，不臆造**；
 * 文件大小用 `fs.stat` 在导出时读，不需 ffprobe；分辨率 / 时长尽量复用已存字段。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { asRecord } from "~/lib/is-record";
import { artifactDiskPath, filmsRoot, generatedRoot } from "~/lib/media/output-paths";
import { sizeSpecDims, toSizeSpec } from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import type { SizePresetTable } from "~/lib/media/size-presets";
import { buildDeliveryManifest } from "~/lib/production/delivery-manifest";
import type { Episode } from "~/server/db/schema";

/** 一集的交付清单条目（基于 `buildDeliveryManifest` 只读清单 + 成片元数据）。 */
export type EpisodeDeliveryManifest = {
  /** `buildDeliveryManifest` 的只读清单原样保留（封面 / 简介 / shotVersions / localizations …）。 */
  coverUrl: string;
  /** 时长（秒，best-effort：sum shot.duration 或 framesPerShot/fps；缺则 null）。 */
  durationSec: number | null;
  episodeId: string;
  episodeNumber: number;
  /** 成片文件大小（字节，`fs.stat`；读不到 null）。 */
  fileSizeBytes: number | null;
  /** 成片路径（`film.finalVideo`：localPath / artifactUrl；无成片 null）。 */
  filmPath: string | null;
  /** 分辨率（film.size 折算；缺则 null）。 */
  resolution: { height: number; width: number } | null;
  /** 字幕文件路径（`subtitleOn` 且同源 SRT 存在；否则 null）。 */
  subtitleFile: string | null;
  synopsis: string;
  title: string;
};

async function fileSizeBytesOf(abs: string | null): Promise<number | null> {
  if (abs === null) {
    return null;
  }
  try {
    const stat = await fs.stat(abs);
    return stat.isFile() ? stat.size : null;
  } catch {
    return null;
  }
}

function resolutionOf(
  size: string | null | undefined,
  table: SizePresetTable,
): { height: number; width: number } | null {
  if (size === null || size === undefined || size.trim() === "") {
    return null;
  }
  try {
    const { height, width } = sizeSpecDims(toSizeSpec(size), "video", table);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    return { height, width };
  } catch {
    return null;
  }
}

/** 一集 → 交付清单条目（逐集并行不需要；调用方串行即可）。 */
export async function buildEpisodeDeliveryManifest(
  episode: Episode,
  sizeTable: SizePresetTable,
  userId: string,
): Promise<EpisodeDeliveryManifest> {
  const base = buildDeliveryManifest(episode);
  const film =
    episode.projectId === null
      ? null
      : await filmRepository.findByProjectId(episode.projectId, userId);

  // 成片路径：film.finalVideo（localPath / artifactUrl）；无成片 null
  const finalVideo = film?.finalVideo;
  const filmPath =
    finalVideo !== null && finalVideo !== undefined && finalVideo !== "" ? finalVideo : null;

  // 成片落盘路径 → `fs.stat` 读文件大小（安全，不需 ffprobe）；越界 / 读不到 null
  const disk = filmPath === null ? null : artifactDiskPath(filmPath, generatedRoot());
  const fileSizeBytes = await fileSizeBytesOf(disk);

  const shots = film === null ? [] : await filmShotRepository.listByFilm(film.id);

  // 时长 best-effort：sum shot.duration，缺时回落 framesPerShot/fps；都取不到 null
  let durationSec: number | null = null;
  if (film !== null) {
    const fallback = film.fps > 0 ? film.framesPerShot / film.fps : null;
    let total = 0;
    let counted = 0;
    for (const shot of shots) {
      const dur =
        typeof shot.duration === "number" && Number.isFinite(shot.duration) && shot.duration > 0
          ? shot.duration
          : fallback;
      if (dur !== null && Number.isFinite(dur)) {
        total += dur;
        counted += 1;
      }
    }
    durationSec = counted > 0 ? Math.round(total * 1000) / 1000 : null;
  }

  // 字幕文件：subtitleOn 且同源 SRT 真的落了盘；否则 null
  let subtitleFile: string | null = null;
  if (film?.subtitleOn === true) {
    const srtPath = path.join(filmsRoot(), `${film.id}.srt`);
    const exists = await fs
      .stat(srtPath)
      .then((s) => s.isFile())
      .catch(() => false);
    if (exists) {
      subtitleFile = srtPath;
    }
  }
  // `episode.delivery.subtitlePath` stem 优先（同源 SRT stem，现读不另存）
  if (subtitleFile === null && typeof base.subtitlePath === "string" && base.subtitlePath !== "") {
    const stem = base.subtitlePath;
    if (/^[A-Za-z0-9_-]+$/.test(stem)) {
      const srtPath = path.join(filmsRoot(), `${stem}.srt`);
      const exists = await fs
        .stat(srtPath)
        .then((s) => s.isFile())
        .catch(() => false);
      if (exists) {
        subtitleFile = srtPath;
      }
    }
  }

  // 封面：delivery.coverUrl ?? episode.coverUrl ?? 空串；空时回落第一镜关键帧（合成侧确定默认，FR-SR-05 ②）
  let coverUrl = typeof base.coverUrl === "string" ? base.coverUrl : "";
  if (coverUrl === "" && shots.length > 0) {
    const firstShot = shots[0];
    if (firstShot !== undefined) {
      coverUrl = firstShotKeyframeOf(firstShot) ?? coverUrl;
    }
  }

  return {
    coverUrl,
    durationSec,
    episodeId: episode.id,
    episodeNumber: episode.episodeNumber,
    fileSizeBytes,
    filmPath,
    resolution: film === null ? null : resolutionOf(film.size, sizeTable),
    subtitleFile,
    synopsis: typeof base.synopsis === "string" ? base.synopsis : "",
    title: typeof base.title === "string" ? base.title : "",
  };
}

/** 第一镜关键帧地址（params.firstFrame / inputImage，应用产物地址）；缺则 null。 */
function firstShotKeyframeOf(shot: { params: unknown }): string | null {
  const rec = asRecord(shot.params);
  if (rec === null) {
    return null;
  }
  for (const key of ["firstFrame", "inputImage"]) {
    const value = rec[key];
    if (typeof value === "string" && value.trim() !== "") {
      return value.trim();
    }
  }
  return null;
}

/** 一季 → 逐集交付清单（集号升序）。 */
export async function buildSeasonDeliveryManifest(
  episodes: Array<Episode>,
  userId: string,
): Promise<Array<EpisodeDeliveryManifest>> {
  const sizeTable = await loadSizePresetTable();
  /* 逐集独立（各自取成片/镜头），并行；Promise.all 保留集号升序 */
  return Promise.all(
    episodes.map((episode) => buildEpisodeDeliveryManifest(episode, sizeTable, userId)),
  );
}
