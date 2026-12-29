/**
 * 工坊成片接入辅助：建片、带音频调 composeFilm、成片结果整形。
 */
import "server-only";

import type { filmRepository } from "~/lib/core/repository";
import type { FilmEncodeProfileId } from "~/lib/film/film-output";
import type { SizeSpec } from "~/lib/media/size-presets";
import { errorText } from "~/lib/error-message";
import { composeFilm } from "./compose-film";
import { createFilmFromProject } from "./film-create";
import type {
  WorkshopComposeInput,
  WorkshopComposeOutcome,
  WorkshopMissingShot,
} from "./workshop-compose-types";

export async function createFilmForWorkshopCompose(args: {
  fps: number | undefined;
  input: WorkshopComposeInput;
  projectId: string;
  sizeSpec: SizeSpec;
  userId: string;
}): Promise<{ error: string } | { filmId: string }> {
  const { fps, input, projectId, sizeSpec, userId } = args;
  const audio = input.audio;
  try {
    const created = await createFilmFromProject({
      ...(fps === undefined ? {} : { fps }),
      bgmName: audio?.bgmName ?? null,
      projectId,
      size: sizeSpec,
      subtitleOn: audio?.subtitleOn ?? true,
      title: input.title,
      ttsWorkflowId: audio?.ttsWorkflowId ?? null,
      userId,
      wordSubtitleOn: audio?.wordSubtitleOn ?? true,
    });
    return { filmId: created.id };
  } catch (error) {
    return { error: errorText(error, "创建应用成片记录失败") };
  }
}

export async function runComposeWithAudio(
  filmId: string,
  options: {
    audio?: WorkshopComposeInput["audio"];
    encodeProfile?: FilmEncodeProfileId | undefined;
    interpolate?: boolean | undefined;
  } = {},
): Promise<Awaited<ReturnType<typeof composeFilm>>> {
  const { audio, encodeProfile, interpolate } = options;
  if (audio === undefined && encodeProfile === undefined && interpolate === undefined) {
    return composeFilm(filmId);
  }
  return composeFilm(filmId, {
    ...(audio === undefined
      ? {}
      : {
          audio: {
            ...(audio.bgmDucking === undefined ? {} : { bgmDucking: audio.bgmDucking }),
            ...(audio.bgmVolume === undefined ? {} : { bgmVolume: audio.bgmVolume }),
            ...(audio.dialogue === undefined ? {} : { dialogue: audio.dialogue }),
            ...(audio.loudnorm === undefined ? {} : { loudnorm: audio.loudnorm }),
          },
        }),
    ...(encodeProfile === undefined ? {} : { encodeProfile }),
    ...(interpolate === undefined ? {} : { interpolate }),
  });
}

export function composeOutcome(args: {
  audit: WorkshopComposeOutcome["audit"];
  film: Awaited<ReturnType<typeof filmRepository.findById>>;
  filmId: string;
  missing: Array<WorkshopMissingShot>;
  planPath: string;
}): WorkshopComposeOutcome {
  const { audit, film, filmId, missing, planPath } = args;
  const finalVideo = film?.finalVideo;
  if (
    film?.status === "DONE" &&
    finalVideo !== null &&
    finalVideo !== undefined &&
    finalVideo !== ""
  ) {
    return {
      audit,
      filmId,
      missingShots: missing,
      outputPath: finalVideo,
      planPath,
      ...(missing.length > 0
        ? { renderNote: `缺镜 ${String(missing.length)} 镜；已按 strict=false 用其余镜头合成` }
        : {}),
      status: "succeeded",
    };
  }
  return {
    audit,
    error: film?.error ?? `成片合成未完成（影片状态：${film?.status ?? "未知"}）`,
    filmId,
    missingShots: missing,
    planPath,
    status: "failed",
  };
}
