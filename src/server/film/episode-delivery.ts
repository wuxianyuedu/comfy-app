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
import { effectiveShotDuration } from "~/lib/film/shot-timing";
import { buildDeliveryManifest } from "~/lib/production/delivery-manifest";
import type { Episode } from "~/server/db/schema";

/** 一集的交付清单条目（基于 `buildDeliveryManifest` 只读清单 + 成片元数据）。 */
export type EpisodeDeliveryManifest = {
  /** `buildDeliveryManifest` 的只读清单原样保留（封面 / 简介 / shotVersions / localizations …）。 */
  coverUrl: string;
  /** 时长（秒，best-effort：sum 有效镜头时长（选段裁剪后）或 framesPerShot/fps；缺则 null）。 */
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

type EpisodeFilm = NonNullable<Awaited<ReturnType<typeof filmRepository.findByProjectId>>>;
type EpisodeFilmShot = Awaited<ReturnType<typeof filmShotRepository.listByFilm>>[number];

function filmPathOf(film: EpisodeFilm | null): string | null {
  const finalVideo = film?.finalVideo;
  return typeof finalVideo === "string" && finalVideo !== "" ? finalVideo : null;
}

function effectiveDurationSecOf(
  film: EpisodeFilm,
  shots: ReadonlyArray<EpisodeFilmShot>,
): number | null {
  let total = 0;
  let counted = 0;
  for (const shot of shots) {
    const dur = effectiveShotDuration(shot, film);
    if (Number.isFinite(dur) && dur > 0) {
      total += dur;
      counted += 1;
    }
  }
  return counted > 0 ? Math.round(total * 1000) / 1000 : null;
}

async function srtFileAt(stem: string): Promise<string | null> {
  const srtPath = path.join(filmsRoot(), `${stem}.srt`);
  const stat = await fs.stat(srtPath).catch(() => null);
  return stat?.isFile() ? srtPath : null;
}

async function subtitleFileOf(
  film: EpisodeFilm | null,
  fallbackStem: unknown,
): Promise<string | null> {
  if (film?.subtitleOn === true) {
    const own = await srtFileAt(film.id);
    if (own !== null) {
      return own;
    }
  }
  if (
    typeof fallbackStem !== "string" ||
    fallbackStem === "" ||
    !/^[A-Za-z0-9_-]+$/.test(fallbackStem)
  ) {
    return null;
  }
  return srtFileAt(fallbackStem);
}

function coverUrlOf(baseCover: unknown, shots: ReadonlyArray<{ params: unknown }>): string {
  const base = typeof baseCover === "string" ? baseCover : "";
  if (base !== "" || shots.length === 0) {
    return base;
  }
  const firstShot = shots[0];
  return firstShot === undefined ? "" : (firstShotKeyframeOf(firstShot) ?? "");
}

function resolutionFor(
  film: EpisodeFilm | null,
  sizeTable: SizePresetTable,
): { height: number; width: number } | null {
  return film === null ? null : resolutionOf(film.size, sizeTable);
}

function textOrEmpty(value: unknown): string {
  return typeof value === "string" ? value : "";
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
  const filmPath = filmPathOf(film);
  const disk = filmPath === null ? null : artifactDiskPath(filmPath, generatedRoot());
  const fileSizeBytes = await fileSizeBytesOf(disk);
  const shots = film === null ? [] : await filmShotRepository.listByFilm(film.id);
  const durationSec = film === null ? null : effectiveDurationSecOf(film, shots);
  const subtitleFile = await subtitleFileOf(film, base["subtitlePath"]);

  return {
    coverUrl: coverUrlOf(base["coverUrl"], shots),
    durationSec,
    episodeId: episode.id,
    episodeNumber: episode.episodeNumber,
    fileSizeBytes,
    filmPath,
    resolution: resolutionFor(film, sizeTable),
    subtitleFile,
    synopsis: textOrEmpty(base["synopsis"]),
    title: textOrEmpty(base["title"]),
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
