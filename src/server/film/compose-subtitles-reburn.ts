/**
 * 字幕单独重烧：读入已有的无字幕底片 `<id>.base.mp4`，按当前字幕轨与样式
 * 重新写 SRT 并只跑字幕烧录段，不重新归一化镜头 / 不重新混音。
 */
import "server-only";

import { promises as fs } from "node:fs";
import path from "node:path";

import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { errorMessage } from "~/lib/error-message";
import { artifactUrl, filmsRoot } from "~/lib/media/output-paths";
import { sizeSpecDims, toSizeSpec } from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";

import type { FilmAudit } from "./film-audit";
import { appendFilmLog } from "./film-log";
import { isFFmpegAvailable } from "./compose-ffmpeg";
import { verifyComposeFilm } from "./compose-film-finish";
import {
  buildSubtitleArtifacts,
  burnSubtitlesOntoVideo,
  writeSubtitleArtifact,
} from "./compose-subtitles";

export type ComposeSubtitlesResult = {
  audit: FilmAudit | null;
  error?: string;
  status: "done" | "failed";
};

async function fileExists(filePath: string): Promise<boolean> {
  try {
    const stat = await fs.stat(filePath);
    return stat.isFile();
  } catch {
    /* catch-ignore: 底片不存在时返回 false，由调用方给出可行动提示 */
    return false;
  }
}

export async function composeFilmSubtitles(id: string): Promise<ComposeSubtitlesResult> {
  const film = await filmRepository.findById(id);
  if (!film) {
    return { audit: null, error: "成片不存在", status: "failed" };
  }
  const basePath = path.join(filmsRoot(), `${id}.base.mp4`);
  if (!(await fileExists(basePath))) {
    return {
      audit: null,
      error: "缺少无字幕底片，请重新合成整片后再试",
      status: "failed",
    };
  }
  if (!(await isFFmpegAvailable())) {
    return { audit: null, error: "未检测到 ffmpeg，无法重新烧录字幕", status: "failed" };
  }
  const claimed = await filmRepository.claimSubtitleCompose(id);
  if (!claimed) {
    return {
      audit: null,
      error: "影片正在合成中或当前状态不可重烧字幕",
      status: "failed",
    };
  }
  let audit: FilmAudit | null = null;
  try {
    const shots = await filmShotRepository.listByFilm(id, {
      status: "SUCCEEDED",
      onlyWithVideo: true,
    });
    const effectiveFilm = { ...film, subtitleBurnError: null };
    const artifacts = buildSubtitleArtifacts(effectiveFilm, shots);
    await writeSubtitleArtifact(id, artifacts);
    const finalPath = path.join(filmsRoot(), `${id}.mp4`);
    await burnSubtitlesOntoVideo({
      artifacts,
      basePath,
      film: effectiveFilm,
      finalPath,
      id,
    });
    const sizeTable = await loadSizePresetTable();
    const size = sizeSpecDims(toSizeSpec(film.size), "video", sizeTable);
    const verified = await verifyComposeFilm({
      film: effectiveFilm,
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
    const localPath = artifactUrl(["films", `${id}.mp4`]);
    await filmRepository.markDone(id, localPath);
    await appendFilmLog(id, "success", `🎬 字幕已重新烧录：${localPath}`);
    return { audit, status: "done" };
  } catch (error) {
    const message = errorMessage(error, "字幕重新烧录失败");
    await filmRepository.markFailed(id, message);
    await appendFilmLog(id, "error", message);
    return { audit, error: message, status: "failed" };
  }
}
