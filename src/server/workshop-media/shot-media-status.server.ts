/**
 * 工坊镜头媒体的状态查询 / 取消面（与提交面同属一个服务层）：
 * `film:` 读成片管线（成功回写 clipUrl），`task:` 兼容旧任务句柄；取消先认影片再落任务。
 */
import { cancelTask } from "~/lib/comfyui/enqueue";
import { filmRepository, filmShotRepository } from "~/lib/core/repository";
import { taskRepository } from "~/lib/core/repository-task";
import { asRecord, isUnknownArray } from "~/lib/is-record";
import type { Shot } from "~/lib/workshop/types";
import { cancelFilm } from "~/server/film/orchestrator";
import * as workshopRepo from "~/server/workshop/repository";
import { rootErrorMessage } from "~/lib/error-message";
import type { MediaTaskStatus } from "~/server/mcp/media-executor";

export type ShotClipPatch = {
  clipStatus?: Shot["clipStatus"];
  clipUrl?: string;
  taskId?: string;
};

export async function patchShotClipState(
  sessionId: string,
  shotId: string,
  patch: ShotClipPatch,
): Promise<void> {
  const state = await workshopRepo.getSession(sessionId);
  if (!state) {
    return;
  }
  const baseline = structuredClone(state);
  const shot = state.shots.find((item) => item.id === shotId);
  if (!shot) {
    return;
  }
  Object.assign(shot, patch);
  await workshopRepo.updateState(sessionId, state, baseline);
}

function filmTaskStatus(
  taskId: string,
  shot: Shot | undefined,
  film: Awaited<ReturnType<typeof filmRepository.findById>>,
  filmShots: Awaited<ReturnType<typeof filmShotRepository.listByFilm>>,
): MediaTaskStatus & { pending?: boolean; url?: string } {
  if (!film) {
    return { taskId, status: "failed", pending: false, error: "任务不存在" };
  }
  const target = filmShots.find((row) => row.shotId === shot?.id) ?? filmShots[0] ?? undefined;
  if (!target) {
    return {
      taskId,
      status: film.status === "FAILED" ? "failed" : "pending",
      pending: film.status !== "FAILED",
      ...(film.error ? { error: film.error } : {}),
    };
  }
  const url = target.videoPath ?? undefined;
  if (target.status === "SUCCEEDED" && url !== undefined && url !== "") {
    return { taskId, status: "succeeded", pending: false, url };
  }
  if (target.status === "FAILED" || target.status === "TIMEOUT") {
    const reason = asRecord(target.params)?.["videoError"];
    return {
      taskId,
      status: "failed",
      pending: false,
      error: typeof reason === "string" ? reason : `视频镜头生成失败（${target.status}）`,
    };
  }
  if (target.status === "RUNNING") {
    return { taskId, status: "running", pending: true, progress: target.progress };
  }
  return { taskId, status: "pending", pending: true, progress: target.progress };
}

/** 镜头视频生成状态（含旧任务句柄的兼容字段）。 */
export type ShotVideoStatus = MediaTaskStatus & {
  pending?: boolean | undefined;
  url?: string | undefined;
};

function taskStatusOf(status: string): MediaTaskStatus["status"] {
  if (status === "SUCCEEDED") {
    return "succeeded";
  }
  if (status === "FAILED" || status === "TIMEOUT" || status === "CANCELLED") {
    return "failed";
  }
  if (status === "RUNNING") {
    return "running";
  }
  return "pending";
}

async function filmClipStatus(
  sessionId: string,
  shotId: string,
  filmId: string,
  shot: Shot,
): Promise<ShotVideoStatus> {
  const [film, filmShots] = await Promise.all([
    filmRepository.findById(filmId),
    filmShotRepository.listByFilm(filmId),
  ]);
  const status = filmTaskStatus(filmId, shot, film, filmShots);
  if (status.status === "succeeded" && status.url !== undefined) {
    await patchShotClipState(sessionId, shotId, { clipStatus: "done", clipUrl: status.url });
  }
  return status;
}

async function taskClipStatus(taskId: string): Promise<ShotVideoStatus> {
  const row = await taskRepository.findById(taskId);
  if (!row) {
    return { taskId, status: "failed", pending: false, error: "任务不存在" };
  }
  const images = isUnknownArray(row.resultImages) ? row.resultImages : [];
  const first = asRecord(images[0]);
  const url = typeof first?.["localPath"] === "string" ? first["localPath"] : undefined;
  return {
    taskId,
    status: taskStatusOf(row.status),
    pending: row.status === "QUEUED" || row.status === "RUNNING",
    ...(url === undefined ? {} : { url }),
    ...(row.error ? { error: row.error } : {}),
  };
}

/** 查视频状态：`film:` 读成片管线（并回写 clipUrl），`task:` 兼容旧任务句柄。 */
export async function getShotVideoStatus(input: {
  sessionId: string;
  shotId: string;
}): Promise<ShotVideoStatus> {
  const state = await workshopRepo.getSession(input.sessionId);
  const shot = state?.shots.find((item) => item.id === input.shotId);
  if (!shot) {
    return { taskId: "", status: "failed", error: `镜头不存在：${input.shotId}` };
  }
  const clip = shot.clipUrl ?? "";
  if (clip.startsWith("film:")) {
    return filmClipStatus(input.sessionId, input.shotId, clip.slice("film:".length), shot);
  }
  if (clip.startsWith("task:")) {
    return taskClipStatus(clip.slice("task:".length));
  }
  return {
    taskId: "",
    status: clip ? "succeeded" : "pending",
    pending: false,
    url: clip || undefined,
  };
}

/** 取消统一口：先认成片影片，再落到工作流任务取消。 */
export async function cancelMediaTask(
  taskId: string,
): Promise<{ cancelled: boolean; error?: string }> {
  try {
    const film = await filmRepository.findById(taskId);
    if (film) {
      await cancelFilm(taskId);
      return { cancelled: true };
    }
    await cancelTask(taskId);
    return { cancelled: true };
  } catch (error) {
    /* catch-ignore: 取消失败转成可读原因回给调用方，由 MCP 错误出口统一落 isError + 日志 */
    return { cancelled: false, error: `取消任务：${rootErrorMessage(error, "未知错误")}` };
  }
}
