/* sequential-await: 顺序依赖：后一步要用前一步的结果（既有串行路径） */
/**
 * `compose-film.ts` —— 服务端**出片**那半段：`composeFilm` 编排本体。
 * 准备阶段在 `compose-film-prepare.ts`、收尾阶段在 `compose-film-finish.ts`。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";
import { filmRepository } from "~/lib/core/repository";
import { artifactUrl, filmsRoot } from "~/lib/media/output-paths";
import { errorMessage, errorText } from "~/lib/error-message";
import { appendFilmLog } from "./film-log";
import type { FilmAudit } from "./film-audit";
import { prepareComposeContext, renderNormalizedShots } from "./compose-film-prepare";
import { mixFilmAudio, syncFilmProjectQuietly, verifyComposeFilm } from "./compose-film-finish";
import {
  buildSubtitleArtifacts,
  burnSubtitlesOntoVideo,
  writeSubtitleArtifact,
} from "./compose-subtitles";

/* 公开面原样转出（拆文件不改调用方）：ffmpeg 那一侧在 `./compose-ffmpeg`、
 * 回写在 `./compose-project-sync`。 */
export { createStderrTailSink, isFFmpegAvailable, resetFFmpegProbeForTest } from "./compose-ffmpeg";
export { syncFilmToProject, type FilmShotClip } from "./compose-project-sync";
export { composeFilmSubtitles } from "./compose-subtitles-reburn";

// ── compose ────────────────────────────────────────────────
export type {
  ComposeFilmAudioOptions,
  ComposeFilmOptions,
  ComposeFilmResult,
} from "./compose-film-options";
import type { ComposeFilmOptions, ComposeFilmResult } from "./compose-film-options";

export async function composeFilm(
  id: string,
  options: ComposeFilmOptions = {},
): Promise<ComposeFilmResult> {
  const prepared = await prepareComposeContext(id);
  if (prepared === null) {
    return { audit: null, status: "failed" };
  }
  const { film, shots, size, tmpDir, upscaleToTarget } = prepared;
  const cwd = process.cwd();

  let audit: FilmAudit | null = null;
  let resultStatus: "done" | "failed" = "failed";
  try {
    const concatPath = await renderNormalizedShots({
      cwd,
      encodeProfile: options.encodeProfile,
      film,
      id,
      interpolate: options.interpolate,
      shots,
      size,
      tmpDir,
      upscaleToTarget,
    });
    const finalPath = path.join(filmsRoot(), `${id}.mp4`);
    /* 无字幕底片保留下来：校对字幕后的重烧只重跑字幕烧录段，不重新编码镜头。 */
    const basePath = path.join(filmsRoot(), `${id}.base.mp4`);
    /* 地址与磁盘同一处派生（台账 A8 的同一族）。 */
    const localPath = artifactUrl(["films", `${id}.mp4`]);
    await mixFilmAudio({ concatPath, film, finalPath: basePath, id, options, shots, tmpDir });
    const artifacts = buildSubtitleArtifacts(film, shots);
    await writeSubtitleArtifact(id, artifacts);
    await burnSubtitlesOntoVideo({
      artifacts,
      basePath,
      encodeProfile: options.encodeProfile,
      film,
      finalPath,
      id,
    });
    const verified = await verifyComposeFilm({
      film,
      finalPath,
      fullSrt: artifacts.fullSrt,
      hasDialogue: artifacts.hasDialogue,
      id,
      shots,
      size,
    });
    audit = verified.audit;
    if (verified.error !== null) {
      throw new Error(verified.error);
    }
    if (verified.successLog !== null) {
      await appendFilmLog(id, "success", verified.successLog);
    }
    await filmRepository.markDone(id, localPath);
    await appendFilmLog(id, "success", `🎬 影片合成完成：${localPath}`);
    resultStatus = "done";
    await syncFilmProjectQuietly(id, film);
  } catch (error) {
    await filmRepository.markFailed(id, errorMessage(error, "合成失败"));
    await appendFilmLog(id, "error", errorText(error, "合成失败"));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
  return { audit, status: resultStatus };
}
