/**
 * 工坊媒体执行器里的成片合成阶段：合成清单 + 应用内成片管线。
 * 独立成模块，避免 `workshop-media-executor.ts` 继续膨胀越过 400 行硬闸。
 */
import type { ComposeInput, ComposeMissingShot } from "~/server/mcp/media-executor";
import { errorText } from "~/lib/error-message";
import { composePlanReadinessError } from "~/lib/workshop/compose-readiness";
import { runWorkshopCompose } from "~/server/film/workshop-compose";
import { readAudioSettings } from "~/server/workshop/audio-settings";
import type { CompositionPlan } from "~/server/workshop/final-compose";
import * as orchestrator from "~/server/workshop/orchestrator";

export type ComposeTaskRecord = {
  audit?: {
    blackSeconds: number;
    frozenLongest: number;
    silentSeconds: number;
  } | null;
  error?: string;
  filmId?: string;
  missingShots?: Array<ComposeMissingShot>;
  outputPath?: string;
  planPath?: string;
  renderNote?: string;
  status: "failed" | "pending" | "running" | "succeeded";
};
export type ComposeExecution = {
  audit?:
    | {
        blackSeconds: number;
        frozenLongest: number;
        silentSeconds: number;
      }
    | null
    | undefined;
  error?: string | undefined;
  filmId?: string | undefined;
  missingShots: Array<ComposeMissingShot>;
  outputPath?: string | undefined;
  planPath?: string | undefined;
  renderNote?: string | undefined;
  status: "failed" | "succeeded";
};

export type ComposePreparation =
  | { ok: true; plan: CompositionPlan; planPath: string }
  | {
      error: string;
      missingShots: Array<ComposeMissingShot>;
      ok: false;
      planPath?: string;
    };

/** 会话级音频设置 + compose_final.audio 覆写 → 成片管线入参。 */
async function resolveComposeAudio(sessionId: string, input: ComposeInput) {
  const settings = await readAudioSettings(sessionId);
  const req = input.audio;
  let bgmName: string | null = settings.bgm?.name ?? null;
  let bgmVolume = settings.bgm?.volume ?? 0.35;
  let bgmDucking = settings.bgm?.ducking ?? true;
  if (req?.bgm === false) {
    bgmName = null;
  } else if (typeof req?.bgm === "object") {
    if (req.bgm.volume !== undefined) {
      bgmVolume = req.bgm.volume;
    }
    if (req.bgm.ducking !== undefined) {
      bgmDucking = req.bgm.ducking;
    }
  }
  return {
    bgmDucking,
    bgmName,
    bgmVolume,
    dialogue: req?.dialogue ?? true,
    loudnorm: req?.loudnorm ?? true,
    subtitleOn: settings.subtitles.on,
    ttsWorkflowId: settings.ttsWorkflowId ?? null,
    wordSubtitleOn: settings.subtitles.wordLevel,
  };
}

/**
 * 同步预检 + 落合成清单：提交任务 / 建片前先判「零镜头」与 `strict` 下的结构缺镜，
 * 失败直接回可行动错误，不建后台任务。
 */
export async function prepareWorkshopCompose(
  sessionId: string,
  input: ComposeInput,
): Promise<ComposePreparation> {
  let planned: { plan: CompositionPlan; planPath: string };
  try {
    planned = await orchestrator.composeFinal(sessionId, {
      render: false,
      title: input.title,
    });
  } catch (error) {
    return { error: errorText(error, "成片合成"), missingShots: [], ok: false };
  }
  const readiness = composePlanReadinessError(planned.plan, {
    requireClips: input.render === true && input.strict !== false,
  });
  if (readiness !== null) {
    return {
      error: readiness.error,
      missingShots: readiness.missingShots,
      ok: false,
      planPath: planned.planPath,
    };
  }
  return { ok: true, plan: planned.plan, planPath: planned.planPath };
}

/** 用已预检过的合成清单跑成片管线（render=true 时交给应用内成片管线）。 */
export async function renderPreparedWorkshopCompose(
  sessionId: string,
  owner: { projectId: string; userId: string } | undefined,
  input: ComposeInput,
  prepared: Extract<ComposePreparation, { ok: true }>,
): Promise<ComposeExecution> {
  if (input.render !== true) {
    return { missingShots: [], planPath: prepared.planPath, status: "succeeded" };
  }
  if (owner === undefined) {
    return {
      error: "工坊会话未绑定应用项目（projectId 为空），无法把成片交给应用成片管线",
      missingShots: [],
      planPath: prepared.planPath,
      status: "failed",
    };
  }
  return runWorkshopCompose({
    input: {
      audio: await resolveComposeAudio(sessionId, input),
      encodeProfile: input.encodeProfile,
      fps: input.fps,
      interpolate: input.interpolate,
      resolution: input.resolution,
      ...(input.strict === undefined ? {} : { strict: input.strict }),
      ...(input.title === undefined ? {} : { title: input.title }),
    },
    plan: prepared.plan,
    planPath: prepared.planPath,
    projectId: owner.projectId,
    sessionId,
    userId: owner.userId,
  });
}

/** 一次成片合成：先预检并落合成清单；render=true 时交给应用内成片管线。 */
export async function executeWorkshopCompose(
  sessionId: string,
  owner: { projectId: string; userId: string } | undefined,
  input: ComposeInput,
): Promise<ComposeExecution> {
  const prepared = await prepareWorkshopCompose(sessionId, input);
  if (!prepared.ok) {
    return {
      error: prepared.error,
      missingShots: prepared.missingShots,
      ...(prepared.planPath === undefined ? {} : { planPath: prepared.planPath }),
      status: "failed",
    };
  }
  return renderPreparedWorkshopCompose(sessionId, owner, input, prepared);
}

export function composeRecordOf(result: ComposeExecution): ComposeTaskRecord {
  if (result.status === "succeeded") {
    return {
      ...(result.audit === undefined ? {} : { audit: result.audit }),
      ...(result.filmId === undefined ? {} : { filmId: result.filmId }),
      ...(result.missingShots.length === 0 ? {} : { missingShots: result.missingShots }),
      ...(result.outputPath === undefined ? {} : { outputPath: result.outputPath }),
      ...(result.planPath === undefined ? {} : { planPath: result.planPath }),
      ...(result.renderNote === undefined ? {} : { renderNote: result.renderNote }),
      status: "succeeded",
    };
  }
  return {
    ...(result.audit === undefined ? {} : { audit: result.audit }),
    error: result.error ?? "成片合成失败",
    ...(result.filmId === undefined ? {} : { filmId: result.filmId }),
    ...(result.missingShots.length === 0 ? {} : { missingShots: result.missingShots }),
    ...(result.planPath === undefined ? {} : { planPath: result.planPath }),
    status: "failed",
  };
}
