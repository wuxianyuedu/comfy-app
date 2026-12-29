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
import { filmBgmRoot, isWithinGeneratedRoot } from "~/lib/media/output-paths";
import { isSafeBgmName } from "~/lib/film/bgm-name";
import { normalizeBgmSettings, parseBgmRef } from "~/lib/film/bgm-library";
import { effectiveShotDuration } from "~/lib/film/shot-timing";
import { lipSyncCoverageOf } from "~/lib/film/lip-sync";
import { ensureProceduralBgmFile } from "./bgm-procedural";
import { errorText } from "~/lib/error-message";
import { fixed } from "~/lib/number-format";
import { INLINE_SNIPPET_MAX, clampText } from "~/lib/text-clamp";
import { filmDurationOf, planBoundaryTransitions, shotTimelineStarts } from "./compose-transitions";
import { collectDialogueTracks } from "./compose-params";
import { appendFilmLog } from "./film-log";
import { checkFilmQuality, probeFilm } from "./film-quality";
import { buildDialogueMixArgs } from "./voice-track";
import { checkDeliveryPromise } from "./film-audit";
import type { FilmAudit } from "./film-audit";
import { runFFmpeg } from "./compose-ffmpeg";
import { syncFilmToProject } from "./compose-project-sync";
import type { ComposeFilmOptions } from "./compose-film-options";
import { applyFilmAudit, type ComposeSizeDims } from "./compose-film-prepare";

export type AudioFilmRow = {
  bgmFadeIn: number;
  bgmFadeOut: number;
  bgmLoop: boolean;
  bgmName: string | null;
  bgmVolume: number;
  fps: number;
  framesPerShot: number;
};
export type VerifyFilmRow = AudioFilmRow & {
  subtitleBurnError: string | null;
  subtitleOn: boolean;
};
export type AudioShotRow = { duration: number | null; params: unknown };
async function resolveComposeBgm(
  id: string,
  film: { bgmName: string | null },
): Promise<string | undefined> {
  if (film.bgmName === null || film.bgmName === "") {
    return undefined;
  }
  const parsed = parseBgmRef(film.bgmName);
  if (parsed?.kind === "preset") {
    try {
      return await ensureProceduralBgmFile(parsed.preset);
    } catch (error) {
      /* catch-ignore: 预设配乐生成失败降级为无声，并写影片日志 warn 留痕 */
      await appendFilmLog(
        id,
        "warn",
        `程序化配乐生成失败，已跳过 BGM：${clampText(errorText(error, "配乐生成失败"), { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
      );
      return undefined;
    }
  }
  if (parsed?.kind === "file") {
    const candidate = path.resolve(filmBgmRoot(), parsed.name);
    const allowed = isSafeBgmName(parsed.name) && isWithinGeneratedRoot(candidate, filmBgmRoot());
    if (!allowed) {
      await appendFilmLog(
        id,
        "warn",
        `BGM 文件名越界，已跳过配乐：${clampText(film.bgmName, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
      );
      return undefined;
    }
    const exists = await fs
      .stat(candidate)
      .then(() => true)
      .catch(() => false);
    if (exists) {
      return candidate;
    }
    await appendFilmLog(id, "warn", `BGM 文件不存在，已跳过配乐：${parsed.name}`);
    return undefined;
  }
  await appendFilmLog(
    id,
    "warn",
    `未知 BGM 标识，已跳过配乐：${clampText(film.bgmName, { maxLength: INLINE_SNIPPET_MAX, marker: "" })}`,
  );
  return undefined;
}
export async function mixFilmAudio(args: {
  concatPath: string;
  film: AudioFilmRow;
  finalPath: string;
  id: string;
  options: ComposeFilmOptions;
  shots: ReadonlyArray<AudioShotRow>;
  tmpDir: string;
}): Promise<void> {
  const { concatPath, film, finalPath, id, options, shots, tmpDir } = args;
  const durations = shots.map((shot) => effectiveShotDuration(shot, film));
  const boundaries = planBoundaryTransitions(shots);
  const starts = shotTimelineStarts(durations, boundaries);
  const filmDuration = filmDurationOf(durations, boundaries);
  const dialogueTracks = collectDialogueTracks(
    shots,
    film,
    options.audio?.dialogue !== false,
    starts,
  );
  const bgm = await resolveComposeBgm(id, film);
  if (dialogueTracks.length === 0 && bgm === undefined) {
    await fs.copyFile(concatPath, finalPath);
    return;
  }
  const bgmSettings = normalizeBgmSettings({
    volume: film.bgmVolume,
    fadeInSec: film.bgmFadeIn,
    fadeOutSec: film.bgmFadeOut,
    loop: film.bgmLoop,
  });
  const res = await runFFmpeg(
    buildDialogueMixArgs({
      bgm,
      bgmVolume: options.audio?.bgmVolume ?? bgmSettings.volume,
      bgmFadeIn: options.audio?.bgmFadeIn ?? bgmSettings.fadeInSec,
      bgmFadeOut: options.audio?.bgmFadeOut ?? bgmSettings.fadeOutSec,
      bgmLoop: options.audio?.bgmLoop ?? bgmSettings.loop,
      duration: filmDuration,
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

export async function verifyComposeFilm(args: {
  film: VerifyFilmRow;
  finalPath: string;
  fullSrt: string;
  hasDialogue: boolean;
  id: string;
  shots: ReadonlyArray<AudioShotRow>;
  size: ComposeSizeDims;
}): Promise<{ audit: FilmAudit | null; error: string | null; successLog: string | null }> {
  const { film, finalPath, fullSrt, hasDialogue, id, shots, size } = args;
  const hardIssues: Array<string> = [];
  const softIssues: Array<string> = [];
  const probe = await probeFilm(finalPath);
  if (probe === null) {
    await appendFilmLog(id, "warn", "成片质量探针没跑起来（没量到，不等于通过）");
    return { audit: null, error: null, successLog: null };
  }
  hardIssues.push(...checkFilmQuality(probe, { height: size.height, width: size.width }));
  const shotDurations = shots.map((shot) => effectiveShotDuration(shot, film));
  const lipSyncCoverage = lipSyncCoverageOf(shots);
  const promise = {
    expectedDuration: filmDurationOf(shotDurations, planBoundaryTransitions(shots)),
    expectAudio: hasDialogue || (film.bgmName !== null && film.bgmName !== ""),
    expectSubtitle: film.subtitleOn,
    hasDialogue,
    hasSubtitle: fullSrt !== "",
    height: size.height,
    lipSyncDialogueShots: lipSyncCoverage.dialogueShots,
    lipSyncMissedShots: lipSyncCoverage.missedShots,
    subtitleBurnError: film.subtitleBurnError ?? null,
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
  const loudness =
    audit?.loudnessLufs !== undefined && audit.loudnessLufs !== null
      ? ` · 响度 ${fixed(audit.loudnessLufs, 1) ?? String(audit.loudnessLufs)} LUFS`
      : " · 响度未量到";
  return {
    audit,
    error: null,
    successLog: `成片质检通过：${probe.width}×${probe.height} · ${String(probe.duration ?? "?")}s${loudness} · 口型覆盖 ${lipSyncCoverage.coveredShots}/${lipSyncCoverage.dialogueShots}`,
  };
}

export async function syncFilmProjectQuietly(
  id: string,
  film: { projectId: string | null; userId: string },
): Promise<void> {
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
        const via =
          rec["videoVia"] === "lipSync" || rec["videoVia"] === "i2v" ? rec["videoVia"] : undefined;
        return {
          shotId: shot.shotId ?? null,
          videoPath: shot.videoPath ?? null,
          status: isFilmShotStatus(shot.status) ? shot.status : "IDLE",
          ...(via === undefined ? {} : { videoVia: via }),
          ...(typeof rec["lipSyncNotice"] === "string"
            ? { lipSyncNotice: rec["lipSyncNotice"] }
            : {}),
        };
      }),
    );
  } catch (error) {
    /* catch-ignore: 回写项目失败不影响已完成的成片，只补影片日志 warn 即可 */
    await appendFilmLog(id, "warn", `已合成，但回写项目失败：${errorText(error, "未知错误")}`);
  }
}
