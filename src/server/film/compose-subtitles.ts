/**
 * 成片字幕轨与烧录阶段：从镜头台词生成独立字幕轨（或读入校对后的轨道），
 * 写入整片 SRT，并在成片级底片上统一烧录。字幕烧录失败会记录失败原因并抛出
 * 「字幕未烧录」错误，不再静默回退无字幕。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { filmRepository } from "~/lib/core/repository";
import { filmsRoot } from "~/lib/media/output-paths";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import {
  DEFAULT_SUBTITLE_STYLE_ID,
  buildFilmSubtitleCues,
  buildSubtitleForceStyle,
  normalizeSubtitleTrack,
  serializeSubtitlesToSrt,
  subtitleStylePreset,
  type SubtitleCue,
} from "~/lib/film/subtitles";

import { buildSubtitleBurnArgs } from "./compose-steps";
import { dialogueOfParams, wordTimingsOfParams } from "./compose-params";
import { planBoundaryTransitions, shotTimelineStarts } from "./compose-transitions";
import { appendFilmLog } from "./film-log";
import { runFFmpeg } from "./compose-ffmpeg";

export type SubtitleSourceShot = {
  duration?: number | null;
  heading?: string | null;
  params?: unknown;
  prompt?: string;
};

export type SubtitleFilmRow = {
  fps: number;
  framesPerShot: number;
  id: string;
  subtitleBurnError?: string | null;
  subtitleOn: boolean;
  subtitleTrack?: unknown;
  wordSubtitleOn?: boolean | null;
};

export type SubtitleArtifacts = {
  cues: Array<SubtitleCue>;
  fullSrt: string;
  hasDialogue: boolean;
  styleId: string;
};

function shotDurationOf(shot: SubtitleSourceShot, fallback: number): number {
  return typeof shot.duration === "number" && Number.isFinite(shot.duration) && shot.duration > 0
    ? shot.duration
    : fallback;
}

/** 生成 / 读取字幕轨并序列化为整片 SRT（只认台词；标题与提示词不参与）。 */
export function buildSubtitleArtifacts(
  film: SubtitleFilmRow,
  shots: ReadonlyArray<SubtitleSourceShot>,
): SubtitleArtifacts {
  const fallbackDuration = film.fps > 0 ? film.framesPerShot / film.fps : 0;
  const durations = shots.map((shot) => shotDurationOf(shot, fallbackDuration));
  const starts = shotTimelineStarts(
    durations,
    planBoundaryTransitions(shots.map((shot) => ({ params: shot.params ?? null }))),
  );
  const sourceShots = shots.map((shot, index) => ({
    dialogue: dialogueOfParams(shot.params),
    duration: durations[index] ?? fallbackDuration,
    start: starts[index],
    words:
      film.wordSubtitleOn === false ? undefined : (wordTimingsOfParams(shot.params) ?? undefined),
  }));
  const hasDialogue = sourceShots.some((shot) => (shot.dialogue ?? "").trim() !== "");
  const saved = normalizeSubtitleTrack(film.subtitleTrack);
  const cues =
    saved === null
      ? buildFilmSubtitleCues(sourceShots, { wordAligned: film.wordSubtitleOn !== false })
      : saved.items;
  const styleId = saved?.styleId ?? DEFAULT_SUBTITLE_STYLE_ID;
  return {
    cues,
    fullSrt: serializeSubtitlesToSrt(cues),
    hasDialogue,
    styleId,
  };
}

/** 写独立字幕轨产物 `<id>.srt`；空轨删除旧文件，避免交付清单指向陈旧字幕。 */
export async function writeSubtitleArtifact(
  id: string,
  artifacts: SubtitleArtifacts,
): Promise<void> {
  const srtPath = path.join(filmsRoot(), `${id}.srt`);
  if (artifacts.fullSrt === "") {
    await fs.rm(srtPath, { force: true });
    return;
  }
  await fs.writeFile(srtPath, artifacts.fullSrt, "utf8");
}

/** 把整片字幕烧到已混音的底片上；关字幕 / 无台词时直接复制底片为成片。 */
export async function burnSubtitlesOntoVideo(args: {
  artifacts: SubtitleArtifacts;
  basePath: string;
  film: SubtitleFilmRow;
  finalPath: string;
  id: string;
}): Promise<void> {
  const { artifacts, basePath, film, finalPath, id } = args;
  if (!film.subtitleOn || artifacts.cues.length === 0 || artifacts.fullSrt === "") {
    await filmRepository.setSubtitleBurnError(id, null);
    await fs.copyFile(basePath, finalPath);
    return;
  }
  const srtPath = path.join(filmsRoot(), `${id}.srt`);
  const preset = subtitleStylePreset(artifacts.styleId);
  const res = await runFFmpeg(
    buildSubtitleBurnArgs({
      forceStyle: buildSubtitleForceStyle(preset),
      input: basePath,
      output: finalPath,
      srtPath,
    }),
  );
  if (res.code !== 0) {
    const detail =
      clampText(res.stderr.trim(), { maxLength: INLINE_SNIPPET_MAX, marker: "" }) ||
      "ffmpeg 字幕烧录失败";
    await filmRepository.setSubtitleBurnError(id, detail);
    await appendFilmLog(id, "error", `字幕未烧录：${detail}`);
    throw new Error(`字幕未烧录：${detail}`);
  }
  await filmRepository.setSubtitleBurnError(id, null);
  await appendFilmLog(
    id,
    "success",
    `字幕已烧录（${String(artifacts.cues.length)} 条 · ${preset.label}）`,
  );
}
