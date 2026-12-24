/**
 * 成片合成收尾阶段（拆分）：BGM 校验 / 音轨混音 / 字幕 / 质检与审计 /
 * 项目回写。公开面只由 compose-film.ts 组合。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { filmShotRepository } from "~/lib/core/repository";
import { asRecord } from "~/lib/is-record";
import { isFilmShotStatus } from "~/lib/film/film-status";
import { filmBgmRoot, filmsRoot, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { isSafeBgmName } from "~/lib/film/bgm-name";
import { errorText } from "~/lib/error-message";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import { buildFilmSrt, buildWordFilmSrt, subtitleTextOf } from "./compose-steps";
import { filmDurationOf, planBoundaryTransitions, shotTimelineStarts } from "./compose-transitions";
import { collectDialogueTracks, dialogueOfParams, wordTimingsOfParams } from "./compose-params";
import { appendFilmLog } from "./film-log";
import { checkFilmQuality, probeFilm } from "./film-quality";
import { buildDialogueMixArgs } from "./voice-track";
import { checkDeliveryPromise } from "./film-audit";
import type { FilmAudit } from "./film-audit";
import { runFFmpeg } from "./compose-ffmpeg";
import { syncFilmToProject } from "./compose-project-sync";
import type { ComposeFilmOptions } from "./compose-film-options";
import {
  applyFilmAudit,
  type ComposeFilmRow,
  type ComposeShotRow,
  type ComposeSizeDims,
} from "./compose-film-prepare";

async function resolveComposeBgm(id: string, film: ComposeFilmRow): Promise<string | undefined> {
  let bgm: string | undefined;
  if (film.bgmName !== null && film.bgmName !== "") {
    const candidate = path.resolve(filmBgmRoot(), film.bgmName);
    const allowed = isSafeBgmName(film.bgmName) && isWithinGeneratedRoot(candidate, filmBgmRoot());
    if (allowed) {
      const exists = await fs
        .stat(candidate)
        .then(() => true)
        .catch(() => false);
      if (exists) {
        bgm = candidate;
      }
    } else {
      await appendFilmLog(
        id,
        "warn",
        `BGM 文件名越界，已跳过配乐：${clampText(film.bgmName, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
      );
    }
  }
  return bgm;
}

export async function mixFilmAudio(args: {
  concatPath: string;
  film: ComposeFilmRow;
  finalPath: string;
  id: string;
  options: ComposeFilmOptions;
  shots: Array<ComposeShotRow>;
  tmpDir: string;
}): Promise<void> {
  const { concatPath, film, finalPath, id, options, shots, tmpDir } = args;
  const fallbackDuration = film.framesPerShot / film.fps;
  const durations = shots.map((shot) => shot.duration ?? fallbackDuration);
  const starts = shotTimelineStarts(durations, planBoundaryTransitions(shots));
  const dialogueTracks = collectDialogueTracks(
    shots,
    fallbackDuration,
    options.audio?.dialogue !== false,
    starts,
  );
  const bgm = await resolveComposeBgm(id, film);
  if (dialogueTracks.length === 0 && bgm === undefined) {
    await fs.copyFile(concatPath, finalPath);
    return;
  }
  const res = await runFFmpeg(
    buildDialogueMixArgs({
      bgm,
      bgmVolume: options.audio?.bgmVolume,
      dialogueTracks,
      ducking: options.audio?.bgmDucking,
      loudnorm: options.audio?.loudnorm,
      output: finalPath,
      video: concatPath,
    }),
    tmpDir,
  );
  if (res.code === 0) {
    await appendFilmLog(
      id,
      "success",
      `已混入音轨（对白 ${dialogueTracks.length} 条${bgm === undefined ? "" : " + BGM"}）`,
    );
  } else {
    await appendFilmLog(id, "warn", "音轨混音失败，使用无配音版本");
    await fs.copyFile(concatPath, finalPath);
  }
}

export async function writeFilmSubtitle(
  id: string,
  film: ComposeFilmRow,
  shots: ReadonlyArray<ComposeShotRow>,
): Promise<string> {
  const fallbackDuration = film.framesPerShot / film.fps;
  const durations = shots.map((shot) => shot.duration ?? fallbackDuration);
  const starts = shotTimelineStarts(durations, planBoundaryTransitions(shots));
  const srtItems = shots.map((shot, index) => ({
    dur: durations[index] ?? fallbackDuration,
    start: starts[index],
    text: subtitleTextOf({
      heading: shot.heading,
      prompt: shot.prompt,
      dialogue: dialogueOfParams(shot.params),
    }),
    words: wordTimingsOfParams(shot.params) ?? undefined,
  }));
  const fullSrt = film.wordSubtitleOn ? buildWordFilmSrt(srtItems) : buildFilmSrt(srtItems);
  if (fullSrt !== "") {
    await fs.writeFile(path.join(filmsRoot(), `${id}.srt`), fullSrt, "utf8");
  }
  return fullSrt;
}

export async function verifyComposeFilm(args: {
  film: ComposeFilmRow;
  finalPath: string;
  fullSrt: string;
  id: string;
  shots: ReadonlyArray<ComposeShotRow>;
  size: ComposeSizeDims;
}): Promise<{ audit: FilmAudit | null; error: string | null; successLog: string | null }> {
  const { film, finalPath, fullSrt, id, shots, size } = args;
  const hardIssues: Array<string> = [];
  const softIssues: Array<string> = [];
  const probe = await probeFilm(finalPath);
  if (probe === null) {
    await appendFilmLog(id, "warn", "成片质量探针没跑起来（没量到，不等于通过）");
    return { audit: null, error: null, successLog: null };
  }
  hardIssues.push(...checkFilmQuality(probe, { height: size.height, width: size.width }));
  const fallbackDuration = film.framesPerShot / film.fps;
  const shotDurations = shots.map((shot) => shot.duration ?? fallbackDuration);
  const promise = {
    expectedDuration: filmDurationOf(shotDurations, planBoundaryTransitions(shots)),
    expectSubtitle: film.subtitleOn,
    hasSubtitle: fullSrt !== "",
    height: size.height,
    width: size.width,
  };
  const delivery = checkDeliveryPromise(probe, promise);
  hardIssues.push(...delivery.errors);
  softIssues.push(...delivery.warnings);
  const audit = await applyFilmAudit(id, finalPath, probe, hardIssues, softIssues);
  await Promise.all(softIssues.map((warning) => appendFilmLog(id, "warn", warning)));
  if (hardIssues.length > 0) {
    return { audit, error: `成片质检不合格：${hardIssues.join("；")}`, successLog: null };
  }
  return {
    audit,
    error: null,
    successLog: `成片质检通过：${probe.width}×${probe.height} · ${String(probe.duration ?? "?")}s`,
  };
}

export async function syncFilmProjectQuietly(id: string, film: ComposeFilmRow): Promise<void> {
  if (film.projectId === null) {
    return;
  }
  try {
    const finalShots = await filmShotRepository.listByFilm(id);
    await syncFilmToProject(
      film.userId,
      film.projectId,
      finalShots.map((shot) => {
        const rec = asRecord(shot.params) ?? {};
        const via = rec.videoVia === "lipSync" || rec.videoVia === "i2v" ? rec.videoVia : undefined;
        return {
          shotId: shot.shotId ?? null,
          videoPath: shot.videoPath ?? null,
          status: isFilmShotStatus(shot.status) ? shot.status : "IDLE",
          ...(via === undefined ? {} : { videoVia: via }),
          ...(typeof rec.lipSyncNotice === "string" ? { lipSyncNotice: rec.lipSyncNotice } : {}),
        };
      }),
    );
  } catch (error) {
    /* catch-ignore: 回写项目失败不影响已完成的成片，只补影片日志 warn 即可 */
    await appendFilmLog(id, "warn", `已合成，但回写项目失败：${errorText(error, "未知错误")}`);
  }
}
