/* sequential-await: 逐镜告警按镜头顺序写影片日志，保持现场可读 */
import "server-only";

import { cancelTask } from "~/lib/comfyui/enqueue";
import { logger } from "~/lib/core/logger";
import { filmShotRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { errorText } from "~/lib/error-message";
import {
  classifyShotVideoFailure,
  SHOT_VIDEO_FAILURE_CLEAR_PATCH,
  shotVideoFailurePatch,
} from "~/lib/film/video-retry";
import { asRecord, isRecord } from "~/lib/is-record";
import { normalizeLipSyncMode } from "~/lib/film/lip-sync";
import { performanceRefsOf } from "~/lib/workshop/acting-reference";
import { SHOT_PARAM_KEYS, readShotCharacterIds } from "~/lib/film/shot-params";
import { collectCharacterLoras } from "~/lib/workshop/character-loras";

import { ensureShotAudio, prepareShotAudio } from "./audio-task";
import { appendFilmLog } from "./film-log";
import { resolveFilmLipSyncTemplate } from "./film-lip-sync";
import { generateVideoShot } from "./film-shot";

export type LaunchableFilmShot = {
  heading?: string | null;
  id: string;
  negative: string | null;
  order: number;
  params: unknown;
  prompt: string;
  shotId: string | null;
};

export type FilmProductionRow = NonNullable<
  Awaited<ReturnType<typeof productionRepository.getForUser>>
>;

function productionCharactersOf(row: FilmProductionRow | null): Array<unknown> {
  return row !== null && Array.isArray(row.characters) ? row.characters : [];
}

function characterIdsForProductionShot(
  row: FilmProductionRow | null,
  shotId: LaunchableFilmShot["shotId"],
): Array<string> {
  if (row === null || typeof shotId !== "string" || shotId === "" || !Array.isArray(row.shots)) {
    return [];
  }
  for (const raw of row.shots) {
    if (!isRecord(raw) || raw["id"] !== shotId) {
      continue;
    }
    const ids = raw["characterIds"];
    return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === "string") : [];
  }
  return [];
}

type ShotCharacterFields = {
  characterIds: Array<string>;
  characters: Array<unknown>;
  loras?: Array<{ name: string; strength: number }>;
  performanceVideos?: Array<string>;
};

/** 按镜头出场角色汇总角色资产 / LoRA / 表演参考，供 generateVideoShot 统一下发。 */
function shotCharacterFields(
  production: FilmProductionRow | null,
  shot: LaunchableFilmShot,
): ShotCharacterFields {
  const characters = productionCharactersOf(production);
  const paramIds = readShotCharacterIds(shot.params);
  const ids =
    paramIds.length > 0 ? paramIds : characterIdsForProductionShot(production, shot.shotId);
  const loras = collectCharacterLoras(characters, ids);
  const performanceVideos = performanceRefsOf(characters, ids);
  return {
    characterIds: ids,
    characters,
    ...(loras.length === 0 ? {} : { loras }),
    ...(performanceVideos.length === 0 ? {} : { performanceVideos }),
  };
}

export async function loadFilmProduction(
  userId: string,
  projectId: string | null,
): Promise<FilmProductionRow | null> {
  if (!projectId) {
    return null;
  }
  try {
    return (await productionRepository.getForUser(userId, projectId)) ?? null;
  } catch (error: unknown) {
    logger.warn(
      `[film] 读取项目角色 LoRA 失败（project=${projectId}）：${errorText(error, "读取失败")}`,
    );
    return null;
  }
}

async function prepareStartFilmShot(input: {
  filmId: string;
  shot: LaunchableFilmShot;
  userId: string;
  wantLipSync: boolean;
}): Promise<{ audioPrepError: string; params: LaunchableFilmShot["params"] }> {
  if (input.wantLipSync) {
    const prepared = await prepareShotAudio({
      filmId: input.filmId,
      params: input.shot.params,
      shotId: input.shot.id,
      userId: input.userId,
    });
    if (prepared.audioPath !== "") {
      return {
        audioPrepError: "",
        params: {
          ...(isRecord(input.shot.params) ? input.shot.params : {}),
          audioPath: prepared.audioPath,
        },
      };
    }
    if (prepared.error !== "") {
      return { audioPrepError: prepared.error, params: input.shot.params };
    }
  }
  return { audioPrepError: "", params: input.shot.params };
}

async function recordShotWarnings(
  id: string,
  shotOrder: number,
  shotWarnings: ReadonlyArray<string> | undefined,
  collected: Set<string>,
): Promise<void> {
  if (shotWarnings === undefined) {
    return;
  }
  for (const warning of shotWarnings) {
    collected.add(warning);
    await appendFilmLog(id, "warn", `镜头 ${shotOrder + 1} 参数未生效：${warning}`);
  }
}

async function markShotFailedWithReason(shotId: string, error: unknown): Promise<void> {
  await filmShotRepository.markFailed(shotId);
  await filmShotRepository.patchParams(
    shotId,
    shotVideoFailurePatch(classifyShotVideoFailure(error)),
  );
}

async function compensateAccountingFailure(input: {
  error: unknown;
  filmId: string;
  shot: LaunchableFilmShot;
  taskId: string;
}): Promise<void> {
  const { error, filmId, shot, taskId } = input;
  await markShotFailedWithReason(shot.id, error);
  await cancelTask(taskId).catch((cancelError: unknown) => {
    const detail = errorText(cancelError, "补偿取消失败");
    logger.warn(`[film] 补偿取消任务失败（task=${taskId}）：${detail}`);
    void appendFilmLog(
      filmId,
      "error",
      `${errorText(error, `镜头 ${shot.order + 1} 记账失败`)}；补偿取消任务 ${taskId} 也失败（${detail}）——任务可能仍会被执行，请到 ComfyUI 侧手动中断。`,
    ).catch(() => undefined);
  });
  await appendFilmLog(
    filmId,
    "error",
    `${errorText(error, `镜头 ${shot.order + 1} 记账失败`)}（已补偿取消任务 ${taskId}）`,
  );
}

export type LaunchFilmShotResult = {
  ok: boolean;
  taskId?: string;
  warnings?: Array<string>;
};

async function resolveShotLipSync(input: {
  filmLipSyncWorkflowId?: string | null | undefined;
  shot: LaunchableFilmShot;
  userId: string;
}) {
  const lipSyncMode = normalizeLipSyncMode(asRecord(input.shot.params)?.[SHOT_PARAM_KEYS.lipSync]);
  const lipSync = await resolveFilmLipSyncTemplate({
    filmLipSyncWorkflowId: input.filmLipSyncWorkflowId,
    userId: input.userId,
  });
  return {
    lipSync,
    waitForAudio: lipSyncMode !== "off" && lipSync.template !== null,
  };
}

type ShotGenerationResult = {
  continuityNotice?: string | undefined;
  lipSyncFallback?: string | undefined;
  taskId: string;
  via: "lipSync" | "i2v";
  warnings?: Array<string> | undefined;
};

async function logShotNotices(
  filmId: string,
  shotOrder: number,
  generated: ShotGenerationResult,
): Promise<void> {
  if (generated.lipSyncFallback !== undefined) {
    await appendFilmLog(
      filmId,
      "warn",
      `镜头 ${shotOrder + 1} 口型回落：${generated.lipSyncFallback}`,
    );
  }
  if (generated.continuityNotice !== undefined) {
    await appendFilmLog(filmId, "warn", `镜头 ${shotOrder + 1} ${generated.continuityNotice}`);
  }
}

async function accountQueuedShot(input: {
  filmId: string;
  generated: ShotGenerationResult;
  lipSyncWarning?: string | undefined;
  shot: LaunchableFilmShot;
  userId: string;
  waitForAudio: boolean;
  warnings: Set<string>;
}): Promise<void> {
  await filmShotRepository.markQueued(input.shot.id, input.generated.taskId);
  await filmShotRepository.patchParams(input.shot.id, {
    ...SHOT_VIDEO_FAILURE_CLEAR_PATCH,
    continuityNotice: input.generated.continuityNotice ?? "",
    lipSyncNotice: input.generated.lipSyncFallback ?? "",
    videoVia: input.generated.via,
  });
  await logShotNotices(input.filmId, input.shot.order, input.generated);
  const allWarnings = [
    ...(input.lipSyncWarning === undefined ? [] : [input.lipSyncWarning]),
    ...(input.generated.warnings ?? []),
  ];
  await recordShotWarnings(
    input.filmId,
    input.shot.order,
    allWarnings.length === 0 ? undefined : allWarnings,
    input.warnings,
  );
  if (!input.waitForAudio) {
    await ensureShotAudio(input.userId, input.filmId, input.shot.id, input.shot.params);
  }
}

/** 提交单个镜头并记账：startFilm 的首轮与 watchLoop 的接力后续都走这一处。 */
export async function launchFilmShot(input: {
  filmId: string;
  /** 影片级口型工作流 id（工作流库）；缺省/无效时由 resolver 回落全局 JSON 配置。 */
  filmLipSyncWorkflowId?: string | null | undefined;
  production: FilmProductionRow | null;
  projectId: string | null;
  shot: LaunchableFilmShot;
  userId: string;
}): Promise<LaunchFilmShotResult> {
  const warnings = new Set<string>();
  let taskId: string;
  try {
    const { lipSync, waitForAudio } = await resolveShotLipSync(input);
    const { audioPrepError, params: shotParams } = await prepareStartFilmShot({
      filmId: input.filmId,
      shot: input.shot,
      userId: input.userId,
      wantLipSync: waitForAudio,
    });
    const characterFields = shotCharacterFields(input.production, input.shot);
    const generated = await generateVideoShot(
      input.userId,
      {
        prompt: input.shot.prompt,
        negative: input.shot.negative,
        params: shotParams,
        sceneHeading: input.shot.heading ?? undefined,
        ...characterFields,
      },
      {
        filmId: input.filmId,
        filmShotId: input.shot.id,
        lipSyncTemplate: lipSync.template,
        lipSyncTemplateResolved: true,
        projectId: input.projectId,
        shotId: input.shot.shotId,
      },
    );
    taskId = generated.taskId;
    if (audioPrepError !== "" && generated.via === "i2v") {
      generated.lipSyncFallback = `对白音轨未就绪（${audioPrepError}）⇒ 本镜回落图生视频，口型未同步`;
    }
    try {
      await accountQueuedShot({
        filmId: input.filmId,
        generated,
        lipSyncWarning: lipSync.warning,
        shot: input.shot,
        userId: input.userId,
        waitForAudio,
        warnings,
      });
      return { ok: true, taskId, ...(warnings.size === 0 ? {} : { warnings: [...warnings] }) };
    } catch (error) {
      await compensateAccountingFailure({ error, filmId: input.filmId, shot: input.shot, taskId });
      return { ok: false, ...(warnings.size === 0 ? {} : { warnings: [...warnings] }) };
    }
  } catch (error) {
    logger.warn(
      `[film] 镜头提交失败（film=${input.filmId} shot=${input.shot.id}）：${errorText(error, "提交失败")}`,
    );
    await markShotFailedWithReason(input.shot.id, error);
    await appendFilmLog(
      input.filmId,
      "error",
      errorText(error, `镜头 ${input.shot.order + 1} 提交失败`),
    );
    return { ok: false, ...(warnings.size === 0 ? {} : { warnings: [...warnings] }) };
  }
}
