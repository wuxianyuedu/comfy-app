/**
 * `film-shot.ts` — 生成一个视频镜头的**单镜编排**（从 `orchestrator.ts` 拆出）。
 *
 * 首帧决策链（机位覆盖末帧 → 跨镜尾帧 → 定稿图 → 本地合成）与两条通道
 * （口型 API / 工作流库图生视频）都在这里；调用方只拿到 `{ taskId, via }`。
 */
import { TRPCError } from "@trpc/server";
import { asRecord } from "~/lib/is-record";
import { NATIVE_SHOT_VIDEO_SIZE } from "~/lib/film/film-size";
import { normalizeLipSyncMode } from "~/lib/film/lip-sync";
import { SHOT_PARAM_KEYS } from "~/lib/film/shot-params";
import { toSizeSpec } from "~/lib/media/size-presets";
import { coveragePromptSuffix } from "~/lib/workshop/coverage";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import {
  lipSyncFallbackNotice,
  lipSyncWorkflowTemplate,
  shouldUseLipSyncChannel,
} from "~/server/workshop/comfyui";
import { videoPerformanceAnnotation } from "~/lib/workshop/reference-roles";
import type { CharacterLora } from "~/lib/workshop/character-loras";

import { resolveFilmFirstFrame } from "./first-frame";
import { createLipSyncVideoTask } from "./lip-sync-task";
import { appendPromptOnce } from "~/lib/workshop/prompt-builder";
import {
  mergeShotWarnings,
  referencePlanOf,
  resolveRelayInput,
  seedOfShot,
  shotTimingOf,
  synthesizeFirstFrameForShot,
  videoReferencePlanOf,
} from "./film-shot-plan";

// ── 生成一个视频镜头 ──────────────────────────────────────
// 视频这一跳没有内置模板（内置 img2video / txt2video 与 `__PROMPT__` token 替换已移除）：镜头 params
// 必须带**工作流库视频工作流 id**；没有首帧时用同一份 params 的**图类工作流 id** 本地合成一张再喂。
// 首帧与视频种子按「角色 + 场景」稳定派生（逐镜 seed 可覆盖），角色参考图按职责同时送进首帧与视频工作流。
async function submitI2vTask(opts: {
  duration: number;
  effectivePrompt: string;
  fps: number;
  frames: number;
  inputImage: string;
  lipSyncFallback: string | null;
  loras?: ReadonlyArray<CharacterLora>;
  performanceVideos?: ReadonlyArray<string>;
  projectId?: string | null | undefined;
  referenceImages?: ReadonlyArray<string>;
  seed: number;
  shot: { negative?: string | null };
  size: ReturnType<typeof toSizeSpec>;
  userId: string;
  videoWorkflowId: string;
}): Promise<{
  lipSyncFallback?: string;
  taskId: string;
  via: "lipSync" | "i2v";
  warnings?: Array<string>;
}> {
  if (!opts.videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }
  const { taskId, warnings } = await createWorkflowRunTask({
    projectId: opts.projectId ?? null,
    userId: opts.userId,
    workflowId: opts.videoWorkflowId,
    values: {
      prompt: opts.effectivePrompt,
      ...(opts.loras === undefined || opts.loras.length === 0 ? {} : { loras: [...opts.loras] }),
      ...(opts.performanceVideos === undefined || opts.performanceVideos.length === 0
        ? {}
        : { referenceVideos: [...opts.performanceVideos] }),
      ...(opts.referenceImages === undefined || opts.referenceImages.length === 0
        ? {}
        : { referenceImages: [...opts.referenceImages] }),
      ...(opts.shot.negative !== null && opts.shot.negative !== ""
        ? { negativePrompt: opts.shot.negative }
        : {}),
      firstFrame: opts.inputImage,
      frames: opts.frames,
      duration: opts.duration,
      size: opts.size,
      seed: opts.seed,
    },
  });
  const result: {
    lipSyncFallback?: string;
    taskId: string;
    via: "lipSync" | "i2v";
    warnings?: Array<string>;
  } = {
    taskId,
    via: "i2v",
  };
  if (warnings !== undefined) {
    result.warnings = warnings;
  }
  if (opts.lipSyncFallback !== null) {
    result.lipSyncFallback = opts.lipSyncFallback;
  }
  return result;
}

function resolveLipSyncPolicy(input: {
  hasAudio: boolean;
  params: Record<string, unknown>;
  refs: {
    lipSyncTemplate?: unknown;
    lipSyncTemplateResolved?: boolean;
  };
  shot: { lipSync?: unknown };
}): {
  fallback: string | null;
  mode: ReturnType<typeof normalizeLipSyncMode>;
  template: unknown;
  useLipSync: boolean;
} {
  const mode = normalizeLipSyncMode(input.shot.lipSync ?? input.params[SHOT_PARAM_KEYS.lipSync]);
  const template =
    input.refs.lipSyncTemplateResolved === true
      ? (input.refs.lipSyncTemplate ?? null)
      : lipSyncWorkflowTemplate();
  const hasLipSyncWorkflow = template !== null;
  return {
    fallback: lipSyncFallbackNotice({
      hasAudio: input.hasAudio,
      hasLipSyncWorkflow,
      mode,
    }),
    mode,
    template,
    useLipSync: shouldUseLipSyncChannel({
      hasAudio: input.hasAudio,
      hasLipSyncWorkflow,
      mode,
    }),
  };
}

function effectiveVideoPrompt(params: Record<string, unknown>, prompt: string): string {
  const coverageFrom = typeof params["coverageFrom"] === "string" ? params["coverageFrom"] : "";
  if (coverageFrom === "") {
    return prompt;
  }
  return `${prompt}, ${coveragePromptSuffix(params["coveragePreset"])}`;
}

function performanceVideosOf(
  shot: { performanceVideos?: ReadonlyArray<string> },
  refs: { performanceVideos?: ReadonlyArray<string> },
): Array<string> {
  const raw = shot.performanceVideos ?? refs.performanceVideos ?? [];
  return raw.filter((url) => typeof url === "string" && url.trim() !== "");
}

function withPerformanceAnnotation(prompt: string, videos: ReadonlyArray<string>): string {
  const annotation = videoPerformanceAnnotation(videos.length);
  return annotation === "" ? prompt : `${prompt}, ${annotation}`;
}

async function resolveVideoInputImage(opts: {
  currentShotId?: string | null | undefined;
  currentShotRowId?: string | null | undefined;
  filmId?: string | null | undefined;
  loras?: ReadonlyArray<CharacterLora> | undefined;
  params: Record<string, unknown>;
  projectId?: string | null;
  referenceAnnotation: string;
  referenceImages: ReadonlyArray<string>;
  seed: number;
  shot: { negative?: string | null; prompt: string };
  size: ReturnType<typeof toSizeSpec>;
  userId: string;
}): Promise<{
  continuityNotice?: string;
  inputImage: string;
  tailFrameUrl?: string;
  warnings?: Array<string>;
}> {
  const rawInputImage = opts.params["inputImage"] ?? opts.params["firstFrame"];
  let inputImage: string = typeof rawInputImage === "string" ? rawInputImage : "";
  const relay = await resolveRelayInput(opts);
  if (relay.tailFrameUrl !== undefined) {
    inputImage = relay.tailFrameUrl;
  }
  if (inputImage !== "") {
    inputImage = await resolveFilmFirstFrame(inputImage);
  }
  if (inputImage) {
    return {
      inputImage,
      ...(relay.notice === undefined ? {} : { continuityNotice: relay.notice }),
      ...(relay.tailFrameUrl === undefined ? {} : { tailFrameUrl: relay.tailFrameUrl }),
    };
  }

  const imageWorkflowId =
    typeof opts.params["imageWorkflowId"] === "string" ? opts.params["imageWorkflowId"] : "";
  return synthesizeFirstFrameForShot({
    imageWorkflowId,
    loras: opts.loras,
    referenceAnnotation: opts.referenceAnnotation,
    referenceImages: opts.referenceImages,
    relay,
    seed: opts.seed,
    shot: opts.shot,
    size: opts.size,
    userId: opts.userId,
  });
}

type ShotVideoSubmissionInput = {
  audioPath: string;
  duration: number;
  effectivePrompt: string;
  fps: number;
  frames: number;
  inputImage: string;
  lipSyncFallback: string | null;
  lipSyncTemplate: unknown;
  loras?: ReadonlyArray<CharacterLora>;
  performanceVideos: ReadonlyArray<string>;
  projectId?: string | null | undefined;
  referenceImages?: ReadonlyArray<string>;
  seed: number;
  shot: { negative?: string | null };
  shotId?: string | null | undefined;
  size: ReturnType<typeof toSizeSpec>;
  useLipSync: boolean;
  userId: string;
  videoWorkflowId: string;
};

async function submitVideoByChannel(opts: ShotVideoSubmissionInput): Promise<{
  lipSyncFallback?: string;
  taskId: string;
  via: "lipSync" | "i2v";
  warnings?: Array<string>;
}> {
  if (opts.useLipSync) {
    const taskId = await createLipSyncVideoTask({
      audioRef: opts.audioPath,
      imageName: opts.inputImage,
      negative: opts.shot.negative ?? undefined,
      params: { duration: opts.duration, fps: opts.fps, frames: opts.frames, size: opts.size },
      projectId: opts.projectId,
      prompt: opts.effectivePrompt,
      shotId: opts.shotId,
      template: opts.lipSyncTemplate,
      userId: opts.userId,
    });
    const lipSyncWarnings: Array<string> = [];
    if (opts.loras !== undefined && opts.loras.length > 0) {
      lipSyncWarnings.push("口型工作流通道不走契约口映射，本次角色 LoRA 未下发");
    }
    if (opts.performanceVideos.length > 0) {
      lipSyncWarnings.push("口型工作流通道不走视频参考口映射，本次表演参考视频未下发");
    }
    if (opts.referenceImages !== undefined && opts.referenceImages.length > 0) {
      lipSyncWarnings.push("口型工作流通道不走契约口映射，本次参考图未下发");
    }
    return {
      taskId,
      via: "lipSync",
      ...(lipSyncWarnings.length === 0 ? {} : { warnings: lipSyncWarnings }),
    };
  }
  return submitI2vTask({
    duration: opts.duration,
    effectivePrompt: opts.effectivePrompt,
    fps: opts.fps,
    frames: opts.frames,
    inputImage: opts.inputImage,
    lipSyncFallback: opts.lipSyncFallback,
    ...(opts.loras === undefined ? {} : { loras: opts.loras }),
    ...(opts.performanceVideos.length === 0 ? {} : { performanceVideos: opts.performanceVideos }),
    projectId: opts.projectId,
    ...(opts.referenceImages === undefined ? {} : { referenceImages: opts.referenceImages }),
    seed: opts.seed,
    shot: opts.shot,
    size: opts.size,
    userId: opts.userId,
    videoWorkflowId: opts.videoWorkflowId,
  });
}

export async function generateVideoShot(
  userId: string,
  shot: {
    characterIds?: ReadonlyArray<string>;
    characters?: ReadonlyArray<unknown>;
    lipSync?: unknown;
    loras?: ReadonlyArray<CharacterLora>;
    negative?: string | null;
    params?: unknown;
    performanceVideos?: ReadonlyArray<string>;
    prompt: string;
    referenceImages?: ReadonlyArray<string>;
    referenceRoles?: unknown;
    sceneHeading?: string | undefined;
    sceneId?: string;
  },
  refs: {
    characters?: ReadonlyArray<unknown>;
    filmId?: string | null;
    filmShotId?: string | null;
    lipSyncTemplate?: unknown;
    /** true = lipSyncTemplate（含 null）即最终生效模板；缺省回落全局 JSON 配置。 */
    lipSyncTemplateResolved?: boolean;
    loras?: ReadonlyArray<CharacterLora>;
    performanceVideos?: ReadonlyArray<string>;
    projectId?: string | null;
    shotId?: string | null;
  } = {},
): Promise<{
  continuityNotice?: string;
  lipSyncFallback?: string;
  taskId: string;
  via: "lipSync" | "i2v";
  warnings?: Array<string>;
}> {
  // params 是外来 JSON：当成宽松对象读，非对象按空对象处理（各字段仍逐字段 typeof 校验）。
  const params: Record<string, unknown> = asRecord(shot.params ?? {}) ?? {};
  const loras = shot.loras ?? refs.loras;
  const performanceVideos = performanceVideosOf(shot, refs);
  const referencePlan = referencePlanOf({
    characterIds: shot.characterIds,
    characters: shot.characters ?? refs.characters,
    params,
    referenceImages: shot.referenceImages,
    referenceRoles: shot.referenceRoles,
  });
  const seed = seedOfShot(shot, params, referencePlan.characterIds);

  const videoWorkflowId =
    typeof params["videoWorkflowId"] === "string" ? params["videoWorkflowId"] : "";
  /* 口型判据在入口算一次（ISSUE #6262）：只有确定既不接口型、又没有视频工作流时才
   * 报缺工作流——先合成首帧再发现没工作流会白烧一次出图。 */
  const audioPath = typeof params["audioPath"] === "string" ? params["audioPath"] : "";
  const lipSyncPolicy = resolveLipSyncPolicy({
    hasAudio: audioPath !== "",
    params,
    refs,
    shot,
  });
  const lipSyncFallback = lipSyncPolicy.fallback;
  const lipSyncTemplate = lipSyncPolicy.template;
  const useLipSync = lipSyncPolicy.useLipSync;
  if (!useLipSync && !videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }

  const size = toSizeSpec(params["size"] ?? NATIVE_SHOT_VIDEO_SIZE);

  const {
    continuityNotice,
    inputImage,
    tailFrameUrl,
    warnings: firstFrameWarnings,
  } = await resolveVideoInputImage({
    currentShotId: refs.shotId,
    currentShotRowId: refs.filmShotId,
    filmId: refs.filmId,
    loras,
    params,
    ...(refs.projectId === undefined ? {} : { projectId: refs.projectId }),
    referenceAnnotation: referencePlan.annotation,
    referenceImages: referencePlan.references.map((reference) => reference.url),
    seed,
    shot,
    size,
    userId,
  });
  const { duration, fps, frames } = shotTimingOf(params);
  const videoReferences = videoReferencePlanOf(referencePlan.references, tailFrameUrl);
  const basePrompt = withPerformanceAnnotation(
    effectiveVideoPrompt(params, shot.prompt),
    performanceVideos,
  );
  const effectivePrompt = appendPromptOnce(basePrompt, videoReferences.annotation);
  const generated = await submitVideoByChannel({
    audioPath,
    duration,
    effectivePrompt,
    fps,
    frames,
    inputImage,
    lipSyncFallback,
    lipSyncTemplate,
    ...(loras === undefined ? {} : { loras }),
    performanceVideos,
    ...(videoReferences.images.length === 0 ? {} : { referenceImages: videoReferences.images }),
    projectId: refs.projectId,
    seed,
    shot,
    shotId: refs.shotId,
    size,
    useLipSync,
    userId,
    videoWorkflowId,
  });
  const warnings = mergeShotWarnings(
    mergeShotWarnings(referencePlan.warnings, firstFrameWarnings),
    generated.warnings,
  );
  return {
    ...generated,
    ...(continuityNotice === undefined ? {} : { continuityNotice }),
    ...(warnings === undefined ? {} : { warnings }),
  };
}
