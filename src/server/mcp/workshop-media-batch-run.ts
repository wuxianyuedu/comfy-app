/* sequential-await: 任务轮询必须逐轮等状态读数，同一轮内已用 Promise.all 并行 */
import { asRecord } from "~/lib/is-record";
import type { SizeSpec } from "~/lib/media/size-presets";
import * as orchestrator from "~/server/workshop/orchestrator";
import type { MediaTaskStatus, WorkshopMediaExecutor } from "./media-executor";
import { errorMessage, selectBatchShots } from "./workshop-media-batch";
import type { PromptDialect } from "~/lib/workshop/prompt-dialect";
import { shotImageGateReasons } from "./workshop-storyboard-gate";

export type ImageBatchArgs = {
  channel?: "api" | "comfyui" | undefined;
  characterId?: string | undefined;
  force?: boolean | undefined;
  negative?: string | undefined;
  only?: "missing" | "stale" | undefined;
  prompt?: string | undefined;
  promptDialect?: PromptDialect | undefined;
  referenceImages?: Array<string> | undefined;
  referenceRoles?: Array<string> | undefined;
  seed?: number | undefined;
  sessionId: string;
  shotId?: string | undefined;
  shotIds?: Array<string> | undefined;
  workflowId?: string | undefined;
};

export type VideoBatchArgs = {
  channel?: "api" | "comfyui" | undefined;
  /** 尾帧接力：来源镜头 id；本镜首帧优先取其尾帧。 */
  continuityFromShotId?: string | undefined;
  /** 片段时长（秒）：两通道同语义（api 透传 / comfyui 走 {{duration}} 占位）。 */
  duration?: number | undefined;
  force?: boolean | undefined;
  fps?: number | undefined;
  frames?: number | undefined;
  negative?: string | undefined;
  only?: "missing" | "stale" | undefined;
  prompt?: string | undefined;
  promptDialect?: PromptDialect | undefined;
  seed?: number | undefined;
  sessionId: string;
  shotId?: string | undefined;
  shotIds?: Array<string> | undefined;
  /** 画幅表达（视频场景尺寸表）：批量共用一份，逐镜提交时同值下发。 */
  size?: SizeSpec | undefined;
  useFirstFrame?: boolean | undefined;
  useLipSync?: boolean | undefined;
};

export type BatchResult = {
  failed: Array<{ error: string; shotId: string }>;
  ok: Array<Record<string, unknown>>;
  total: number;
};

export async function pollTaskBatch(
  media: WorkshopMediaExecutor,
  taskIds: Array<string>,
  budgetSeconds: number,
): Promise<{
  failed: Array<{ error: string; taskId: string }>;
  note?: string;
  ok: Array<MediaTaskStatus>;
  pending: Array<MediaTaskStatus>;
}> {
  const ids = [...new Set(taskIds)];
  const latest = new Map<string, MediaTaskStatus>();
  const errors = new Map<string, string>();
  const deadline = Date.now() + budgetSeconds * 1000;
  for (;;) {
    await Promise.all(
      ids.map(async (id) => {
        if (errors.has(id)) {
          return;
        }
        const current = latest.get(id);
        if (current?.status === "succeeded" || current?.status === "failed") {
          return;
        }
        try {
          const status = await media.getTaskStatus(id);
          latest.set(id, status);
          if (status.status === "failed") {
            errors.set(id, status.error ?? "任务失败");
          }
        } catch (error) {
          /* catch-ignore: 单个任务轮询失败记入 failed，不中断其余批量任务 */
          errors.set(id, errorMessage(error));
        }
      }),
    );
    const hasOpen = ids.some((id) => !errors.has(id) && latest.get(id)?.status !== "succeeded");
    if (!hasOpen || Date.now() >= deadline) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  const ok: Array<MediaTaskStatus> = [];
  const pending: Array<MediaTaskStatus> = [];
  const failed: Array<{ error: string; taskId: string }> = [];
  for (const id of ids) {
    const error = errors.get(id);
    if (error !== undefined) {
      failed.push({ taskId: id, error });
      continue;
    }
    const status = latest.get(id);
    if (status?.status === "succeeded") {
      ok.push(status);
    } else {
      pending.push(status ?? { taskId: id, status: "pending" });
    }
  }
  return {
    ok,
    pending,
    failed,
    ...(pending.length > 0
      ? { note: "部分任务到点仍在进行；再次调用 workshop_poll_task(taskIds) 继续等" }
      : {}),
  };
}

function videoPollState(result: unknown): {
  error?: string;
  state: "failed" | "ok" | "pending";
} {
  const record = asRecord(result);
  if (record === null) {
    return { state: "ok" };
  }
  const status = typeof record.status === "string" ? record.status : "";
  if (status === "failed" || typeof record.error === "string") {
    return {
      state: "failed",
      error: typeof record.error === "string" ? record.error : "视频任务失败",
    };
  }
  if (record.pending === true || status === "pending" || status === "running") {
    return { state: "pending" };
  }
  return { state: "ok" };
}

export async function pollVideoBatch(
  media: WorkshopMediaExecutor | undefined,
  sessionId: string,
  shotIds: Array<string>,
): Promise<{
  failed: Array<{ error: string; shotId: string }>;
  note?: string;
  ok: Array<Record<string, unknown>>;
  pending: Array<Record<string, unknown>>;
}> {
  const state = await orchestrator.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  const selected = selectBatchShots(state.shots, { kind: "video", shotIds });
  const ok: Array<Record<string, unknown>> = [];
  const pending: Array<Record<string, unknown>> = [];
  const failed: Array<{ error: string; shotId: string }> = selected.missingIds.map((shotId) => ({
    shotId,
    error: "镜头不存在",
  }));
  for (const shot of selected.shots) {
    try {
      const result = media
        ? await media.getVideoStatus({ sessionId, shotId: shot.id })
        : await orchestrator.pollVideo(sessionId, shot.id);
      const polled = videoPollState(result);
      const record = asRecord(result) ?? { value: result };
      if (polled.state === "failed") {
        failed.push({ shotId: shot.id, error: polled.error ?? "视频任务失败" });
      } else if (polled.state === "pending") {
        pending.push({ shotId: shot.id, ...record });
      } else {
        ok.push({ shotId: shot.id, ...record });
      }
    } catch (error) {
      /* catch-ignore: 单镜视频状态查询失败记入 failed，不中断其余镜头 */
      failed.push({ shotId: shot.id, error: errorMessage(error) });
    }
  }
  return {
    ok,
    pending,
    failed,
    ...(pending.length > 0
      ? { note: "部分视频任务仍在进行；再次调用 workshop_poll_video(shotIds) 继续等" }
      : {}),
  };
}

async function loadBatchShots(
  sessionId: string,
  kind: "image" | "video",
  args: {
    only?: "missing" | "stale" | undefined;
    shotIds?: Array<string> | undefined;
  },
): Promise<{
  failed: Array<{ error: string; shotId: string }>;
  shots: Array<{ id: string }>;
  state: Awaited<ReturnType<typeof orchestrator.getSession>>;
}> {
  const state = await orchestrator.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  const selected = selectBatchShots(state.shots, {
    kind,
    ...(args.shotIds === undefined ? {} : { shotIds: args.shotIds }),
    ...(args.only === undefined ? {} : { only: args.only }),
  });
  return {
    state,
    shots: selected.shots,
    failed: selected.missingIds.map((shotId) => ({ shotId, error: "镜头不存在" })),
  };
}

async function submitImageOne(
  media: WorkshopMediaExecutor | undefined,
  args: ImageBatchArgs,
  target: { force: boolean; shotId: string; size: SizeSpec },
  directSize: SizeSpec | undefined,
): Promise<{ error?: string; record?: Record<string, unknown> }> {
  if (media) {
    const submitted = await media.submitShotImage({
      sessionId: args.sessionId,
      shotId: target.shotId,
      force: target.force,
      size: target.size,
      workflowId: args.workflowId,
      referenceImages: args.referenceImages,
      referenceRoles: args.referenceRoles,
      prompt: args.prompt,
      ...(args.promptDialect === undefined ? {} : { promptDialect: args.promptDialect }),
      negative: args.negative,
      seed: args.seed,
    });
    return submitted.status === "failed"
      ? { error: submitted.error ?? "生图提交失败" }
      : { record: { ...submitted } };
  }
  const result = await orchestrator.generateImage(args.sessionId, {
    shotId: target.shotId,
    channel: args.channel,
    prompt: args.prompt,
    ...(args.promptDialect === undefined ? {} : { promptDialect: args.promptDialect }),
    negative: args.negative,
    seed: args.seed,
    size: directSize,
    force: target.force,
  });
  return { record: { ...result } };
}

export async function runImageBatch(
  args: ImageBatchArgs,
  media: WorkshopMediaExecutor | undefined,
  size: SizeSpec,
  directSize: SizeSpec | undefined,
): Promise<BatchResult> {
  if (args.shotId !== undefined || args.characterId !== undefined) {
    throw new Error("批量模式不能同时传 shotId / characterId");
  }
  const loaded = await loadBatchShots(args.sessionId, "image", args);
  const ok: Array<Record<string, unknown>> = [];
  const failed = loaded.failed;
  const force = args.force ?? args.only === "stale";
  for (const shot of loaded.shots) {
    const reasons = shotImageGateReasons(loaded.state, shot.id);
    if (reasons.length > 0) {
      failed.push({
        shotId: shot.id,
        error: `镜头 ${shot.id} 拒绝提交生图：${reasons.join("；")}`,
      });
      continue;
    }
    try {
      const result = await submitImageOne(
        media,
        args,
        { force, shotId: shot.id, size },
        directSize,
      );
      if (result.error === undefined) {
        ok.push({ shotId: shot.id, ...result.record });
      } else {
        failed.push({ shotId: shot.id, error: result.error });
      }
    } catch (error) {
      /* catch-ignore: 单镜生图提交失败记入 failed，不中断其余镜头 */
      failed.push({ shotId: shot.id, error: errorMessage(error) });
    }
  }
  return { ok, failed, total: ok.length + failed.length };
}

function buildVideoBatchInput(args: VideoBatchArgs, shotId: string, force: boolean) {
  return {
    sessionId: args.sessionId,
    shotId,
    ...(args.channel === undefined ? {} : { channel: args.channel }),
    ...(args.continuityFromShotId === undefined
      ? {}
      : { continuityFromShotId: args.continuityFromShotId }),
    ...(args.duration === undefined ? {} : { duration: args.duration }),
    ...(args.fps === undefined ? {} : { fps: args.fps }),
    ...(args.frames === undefined ? {} : { frames: args.frames }),
    ...(args.negative === undefined ? {} : { negative: args.negative }),
    ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
    ...(args.promptDialect === undefined ? {} : { promptDialect: args.promptDialect }),
    ...(args.seed === undefined ? {} : { seed: args.seed }),
    ...(args.size === undefined ? {} : { size: args.size }),
    ...(args.useFirstFrame === undefined ? {} : { useFirstFrame: args.useFirstFrame }),
    ...(args.useLipSync === undefined ? {} : { useLipSync: args.useLipSync }),
    force,
  };
}

async function submitVideoOne(
  media: WorkshopMediaExecutor | undefined,
  args: VideoBatchArgs,
  shotId: string,
  force: boolean,
): Promise<{ error?: string; record?: Record<string, unknown> }> {
  if (media) {
    const result = await media.renderShotVideo(buildVideoBatchInput(args, shotId, force));
    return result.status === "failed"
      ? { error: result.error ?? "视频提交失败" }
      : { record: { ...result } };
  }
  const result = await orchestrator.submitVideo(args.sessionId, {
    shotId,
    channel: args.channel,
    ...(args.continuityFromShotId === undefined
      ? {}
      : { continuityFromShotId: args.continuityFromShotId }),
    prompt: args.prompt,
    ...(args.promptDialect === undefined ? {} : { promptDialect: args.promptDialect }),
    negative: args.negative,
    frames: args.frames,
    fps: args.fps,
    duration: args.duration,
    seed: args.seed,
    size: args.size,
    useFirstFrame: args.useFirstFrame,
    useLipSync: args.useLipSync,
    force,
  });
  return { record: { ...result } };
}

export function buildRenderShotVideoInput(
  args: {
    channel?: "api" | "comfyui";
    continuityFromShotId?: string;
    duration?: number;
    force?: boolean;
    fps?: number;
    frames?: number;
    negative?: string;
    prompt?: string;
    seed?: number;
    sessionId: string;
    shotId: string;
    useFirstFrame?: boolean;
    useLipSync?: boolean;
  },
  videoSize: SizeSpec | undefined,
) {
  return {
    sessionId: args.sessionId,
    shotId: args.shotId,
    ...(args.channel === undefined ? {} : { channel: args.channel }),
    ...(args.continuityFromShotId === undefined
      ? {}
      : { continuityFromShotId: args.continuityFromShotId }),
    ...(args.duration === undefined ? {} : { duration: args.duration }),
    ...(args.force === undefined ? {} : { force: args.force }),
    ...(args.fps === undefined ? {} : { fps: args.fps }),
    ...(args.frames === undefined ? {} : { frames: args.frames }),
    ...(args.negative === undefined ? {} : { negative: args.negative }),
    ...(args.prompt === undefined ? {} : { prompt: args.prompt }),
    ...(args.seed === undefined ? {} : { seed: args.seed }),
    ...(videoSize === undefined ? {} : { size: videoSize }),
    ...(args.useFirstFrame === undefined ? {} : { useFirstFrame: args.useFirstFrame }),
    ...(args.useLipSync === undefined ? {} : { useLipSync: args.useLipSync }),
  };
}
export async function runVideoBatch(
  args: VideoBatchArgs,
  media: WorkshopMediaExecutor | undefined,
): Promise<BatchResult> {
  if (args.shotId !== undefined) {
    throw new Error("批量模式不能同时传 shotId");
  }
  const loaded = await loadBatchShots(args.sessionId, "video", args);
  const ok: Array<Record<string, unknown>> = [];
  const failed = loaded.failed;
  const force = args.force ?? args.only === "stale";
  for (const shot of loaded.shots) {
    try {
      const result = await submitVideoOne(media, args, shot.id, force);
      if (result.error === undefined) {
        ok.push({ shotId: shot.id, ...result.record });
      } else {
        failed.push({ shotId: shot.id, error: result.error });
      }
    } catch (error) {
      /* catch-ignore: 单镜视频提交失败记入 failed，不中断其余镜头 */
      failed.push({ shotId: shot.id, error: errorMessage(error) });
    }
  }
  return { ok, failed, total: ok.length + failed.length };
}
