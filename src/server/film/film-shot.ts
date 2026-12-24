/**
 * `film-shot.ts` — 生成一个视频镜头的**单镜编排**（从 `orchestrator.ts` 拆出）。
 *
 * 首帧决策链（机位覆盖末帧 → 跨镜尾帧 → 定稿图 → 本地合成）与两条通道
 * （口型 API / 工作流库图生视频）都在这里；调用方只拿到 `{ taskId, via }`。
 */

import { TRPCError } from "@trpc/server";
import { randomSeed } from "~/lib/comfyui/random-seed";
import { asRecord } from "~/lib/is-record";
import { NATIVE_SHOT_VIDEO_SIZE } from "~/lib/film/film-size";
import { toSizeSpec } from "~/lib/media/size-presets";
import { coveragePromptSuffix } from "~/lib/workshop/coverage";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import {
  lipSyncFallbackNotice,
  lipSyncWorkflowTemplate,
  shouldUseLipSyncChannel,
} from "~/server/workshop/comfyui";
import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { videoPerformanceAnnotation } from "~/lib/workshop/reference-roles";
import type { CharacterLora } from "~/lib/workshop/character-loras";

import { resolveFilmFirstFrame } from "./first-frame";
import { createLipSyncVideoTask } from "./lip-sync-task";
import { extractTailFrameUrl, resolveFilmTailFrameSource } from "./tail-frame";

// ── 生成一个视频镜头 ──────────────────────────────────────
// 视频这一跳没有内置模板（内置 img2video / txt2video 与 `__PROMPT__` token 替换已移除）：镜头 params
// 必须带**工作流库视频工作流 id**；没有首帧时用同一份 params 的**图类工作流 id** 本地合成一张再喂。
// 种子口径与 Agent 逐镜生图一致：每次自主出图带新随机 seed，且只经「种子」对外参数下发（落已连的
// seed / noise_seed 端口，未连则进 unmatched 用图内 seed），运行期绝不改写工作流节点。
async function submitI2vTask(opts: {
  duration: number;
  effectivePrompt: string;
  fps: number;
  frames: number;
  inputImage: string;
  lipSyncFallback: string | null;
  loras?: ReadonlyArray<CharacterLora>;
  performanceVideos?: ReadonlyArray<string>;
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
    userId: opts.userId,
    workflowId: opts.videoWorkflowId,
    values: {
      prompt: opts.effectivePrompt,
      ...(opts.loras === undefined || opts.loras.length === 0 ? {} : { loras: [...opts.loras] }),
      ...(opts.performanceVideos === undefined || opts.performanceVideos.length === 0
        ? {}
        : { referenceVideos: [...opts.performanceVideos] }),
      ...(opts.shot.negative !== null && opts.shot.negative !== ""
        ? { negativePrompt: opts.shot.negative }
        : {}),
      firstFrame: opts.inputImage,
      frames: opts.frames,
      duration: opts.duration,
      size: opts.size,
      seed: randomSeed(),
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

function effectiveVideoPrompt(params: Record<string, unknown>, prompt: string): string {
  const coverageFrom = typeof params.coverageFrom === "string" ? params.coverageFrom : "";
  if (coverageFrom === "") {
    return prompt;
  }
  return `${prompt}, ${coveragePromptSuffix(params.coveragePreset)}`;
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

async function resolveRelayInput(opts: {
  currentShotId?: string | null;
  currentShotRowId?: string | null;
  filmId?: string | null;
  params: Record<string, unknown>;
}): Promise<{ notice?: string; tailFrameUrl?: string }> {
  const coverageFrom = typeof opts.params.coverageFrom === "string" ? opts.params.coverageFrom : "";
  if (coverageFrom !== "") {
    const tail = await extractTailFrameUrl(coverageFrom);
    return tail === null ? {} : { tailFrameUrl: tail };
  }
  const relayId =
    typeof opts.params.tailFrameShotId === "string"
      ? opts.params.tailFrameShotId.trim()
      : typeof opts.params.continuityFromShotId === "string"
        ? opts.params.continuityFromShotId.trim()
        : "";
  const legacy =
    typeof opts.params.tailFrameFrom === "string" ? opts.params.tailFrameFrom.trim() : "";
  if (relayId === "" && legacy === "") {
    return {};
  }
  const resolved = await resolveFilmTailFrameSource({
    currentShotId: opts.currentShotId,
    currentShotRowId: opts.currentShotRowId,
    filmId: opts.filmId,
    params: opts.params,
    wait: true,
  });
  if (resolved.clipUrl === undefined || resolved.clipUrl === "") {
    return resolved.continuityNotice === undefined ? {} : { notice: resolved.continuityNotice };
  }
  const tail = await extractTailFrameUrl(resolved.clipUrl);
  if (tail === null) {
    return {
      notice: `尾帧接力：来源镜头 ${resolved.sourceId ?? "?"} 的片段抽尾帧失败 ⇒ 回落定稿首帧。`,
    };
  }
  return { tailFrameUrl: tail };
}

async function resolveVideoInputImage(opts: {
  currentShotId?: string | null;
  currentShotRowId?: string | null;
  filmId?: string | null;
  loras?: ReadonlyArray<CharacterLora>;
  params: Record<string, unknown>;
  projectId?: string | null;
  shot: { negative?: string | null; prompt: string };
  size: ReturnType<typeof toSizeSpec>;
  userId: string;
}): Promise<{ continuityNotice?: string; inputImage: string; warnings?: Array<string> }> {
  const rawInputImage = opts.params.inputImage ?? opts.params.firstFrame;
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
    };
  }

  const imageWorkflowId =
    typeof opts.params.imageWorkflowId === "string" ? opts.params.imageWorkflowId : "";
  if (!imageWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少首帧，且没有配置「工作流库图类工作流 id」可用于合成首帧",
    });
  }
  const firstFrame = await synthesizeFirstFrame({
    userId: opts.userId,
    workflowId: imageWorkflowId,
    ...(opts.loras === undefined || opts.loras.length === 0 ? {} : { loras: opts.loras }),
    prompt: opts.shot.prompt,
    negative: opts.shot.negative ?? undefined,
    size: opts.size,
    seed: randomSeed(),
  });
  return {
    inputImage: firstFrame.inputImageName,
    ...(relay.notice === undefined ? {} : { continuityNotice: relay.notice }),
    ...(firstFrame.warnings === undefined ? {} : { warnings: firstFrame.warnings }),
  };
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
  projectId?: string | null;
  shot: { negative?: string | null };
  shotId?: string | null;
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
    shot: opts.shot,
    size: opts.size,
    userId: opts.userId,
    videoWorkflowId: opts.videoWorkflowId,
  });
}

function shotTimingOf(params: Record<string, unknown>): {
  duration: number;
  fps: number;
  frames: number;
} {
  const frames = typeof params.frames === "number" ? params.frames : 81;
  const fps = typeof params.fps === "number" && params.fps > 0 ? params.fps : 16;
  const duration = typeof params.duration === "number" ? params.duration : frames / fps;
  return { duration, fps, frames };
}

function mergeShotWarnings(
  first: ReadonlyArray<string> | undefined,
  second: ReadonlyArray<string> | undefined,
): Array<string> | undefined {
  const merged = [...new Set([...(first ?? []), ...(second ?? [])])];
  return merged.length === 0 ? undefined : merged;
}

export async function generateVideoShot(
  userId: string,
  shot: {
    loras?: ReadonlyArray<CharacterLora>;
    negative?: string | null;
    params?: unknown;
    performanceVideos?: ReadonlyArray<string>;
    prompt: string;
  },
  refs: {
    filmId?: string | null;
    filmShotId?: string | null;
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

  const videoWorkflowId = typeof params.videoWorkflowId === "string" ? params.videoWorkflowId : "";
  /* 口型判据在入口算一次（ISSUE #6262）：只有确定既不接口型、又没有视频工作流时才
   * 报缺工作流——先合成首帧再发现没工作流会白烧一次出图。 */
  const audioPath = typeof params.audioPath === "string" ? params.audioPath : "";
  const lipSyncTemplate = lipSyncWorkflowTemplate();
  const lipSyncFallback = lipSyncFallbackNotice({
    hasAudio: audioPath !== "",
    hasLipSyncWorkflow: lipSyncTemplate !== null,
  });
  const useLipSync = shouldUseLipSyncChannel({
    hasAudio: audioPath !== "",
    hasLipSyncWorkflow: lipSyncTemplate !== null,
  });
  if (!useLipSync && !videoWorkflowId) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "镜头缺少「工作流库视频工作流 id」，无法本地生成",
    });
  }

  const size = toSizeSpec(params.size ?? NATIVE_SHOT_VIDEO_SIZE);

  const {
    continuityNotice,
    inputImage,
    warnings: firstFrameWarnings,
  } = await resolveVideoInputImage({
    currentShotId: refs.shotId,
    currentShotRowId: refs.filmShotId,
    filmId: refs.filmId,
    loras,
    params,
    projectId: refs.projectId,
    shot,
    size,
    userId,
  });
  const { duration, fps, frames } = shotTimingOf(params);
  const effectivePrompt = withPerformanceAnnotation(
    effectiveVideoPrompt(params, shot.prompt),
    performanceVideos,
  );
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
    projectId: refs.projectId,
    shot,
    shotId: refs.shotId,
    size,
    useLipSync,
    userId,
    videoWorkflowId,
  });
  const warnings = mergeShotWarnings(firstFrameWarnings, generated.warnings);
  return {
    ...generated,
    ...(continuityNotice === undefined ? {} : { continuityNotice }),
    ...(warnings === undefined ? {} : { warnings }),
  };
}
