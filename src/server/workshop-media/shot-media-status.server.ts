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
import { queueInfoForTask } from "~/server/workshop/queue";
import { loadQueueSnapshot } from "~/server/api/workshop-queue-snapshot.server";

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

type FilmShotRow = Awaited<ReturnType<typeof filmShotRepository.listByFilm>>[number];

function filmTargetStatus(
  taskId: string,
  target: FilmShotRow,
): MediaTaskStatus & { pending?: boolean; queueTaskId?: string; url?: string } {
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
  return {
    taskId,
    status: target.status === "RUNNING" ? "running" : "pending",
    pending: true,
    progress: target.progress,
    ...(target.taskId ? { queueTaskId: target.taskId } : {}),
  };
}

function filmTaskStatus(
  taskId: string,
  shot: Shot | undefined,
  film: Awaited<ReturnType<typeof filmRepository.findById>>,
  filmShots: Awaited<ReturnType<typeof filmShotRepository.listByFilm>>,
): MediaTaskStatus & { pending?: boolean; queueTaskId?: string; url?: string } {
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
  return filmTargetStatus(taskId, target);
}

/** 镜头视频生成状态（含旧任务句柄的兼容字段）。 */
export type ShotVideoStatus = MediaTaskStatus & {
  pending?: boolean | undefined;
  url?: string | undefined;
};

async function withFilmQueueInfo(
  status: MediaTaskStatus & { pending?: boolean; queueTaskId?: string; url?: string },
): Promise<MediaTaskStatus & { pending?: boolean; url?: string }> {
  const { queueTaskId, ...rest } = status;
  if (queueTaskId === undefined || (rest.status !== "pending" && rest.status !== "running")) {
    return rest;
  }
  try {
    const snapshot = await loadQueueSnapshot();
    const info = queueInfoForTask(snapshot, queueTaskId);
    if (info === undefined) {
      return rest;
    }
    return {
      ...rest,
      ...(info.etaSeconds === undefined ? {} : { etaSeconds: info.etaSeconds }),
      queuePosition: info.queuePosition,
    };
  } catch {
    /* catch-ignore: 队列读数失败不影响视频状态查询本身 */
    return rest;
  }
}

function filmIdOf(taskId: string): string {
  return taskId.startsWith("film:") ? taskId.slice("film:".length) : taskId;
}

/** 按成片 id（也认 `film:` 前缀）查视频任务状态；不是成片时回 undefined 交给任务账本。 */
export async function findFilmTaskStatus(taskId: string): Promise<MediaTaskStatus | undefined> {
  const filmId = filmIdOf(taskId);
  if (filmId.trim() === "") {
    return undefined;
  }
  const [film, filmShots] = await Promise.all([
    filmRepository.findById(filmId),
    filmShotRepository.listByFilm(filmId),
  ]);
  if (!film) {
    return undefined;
  }
  const status = await withFilmQueueInfo(filmTaskStatus(taskId, undefined, film, filmShots));
  return {
    taskId,
    status: status.status,
    pollWith: "workshop_poll_video",
    ...(status.progress === undefined ? {} : { progress: status.progress }),
    ...(status.error === undefined ? {} : { error: status.error }),
    ...(status.url === undefined ? {} : { videoUrl: status.url }),
    ...(status.status === "pending" || status.status === "running" ? { nextPollSeconds: 5 } : {}),
  };
}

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
  const status = await withFilmQueueInfo(filmTaskStatus(filmId, shot, film, filmShots));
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
  let queueInfo: { etaSeconds?: number; queuePosition: number } | undefined;
  if (row.status === "QUEUED" || row.status === "RUNNING") {
    try {
      queueInfo = queueInfoForTask(await loadQueueSnapshot(), taskId);
    } catch {
      /* catch-ignore: 队列读数失败不影响任务状态查询 */
    }
  }
  return {
    taskId,
    status: taskStatusOf(row.status),
    pending: row.status === "QUEUED" || row.status === "RUNNING",
    ...(url === undefined ? {} : { url }),
    ...(queueInfo?.etaSeconds === undefined ? {} : { etaSeconds: queueInfo.etaSeconds }),
    ...(queueInfo === undefined ? {} : { queuePosition: queueInfo.queuePosition }),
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
    const filmId = filmIdOf(taskId);
    const film = await filmRepository.findById(filmId);
    if (film) {
      await cancelFilm(filmId);
      return { cancelled: true };
    }
    await cancelTask(taskId);
    return { cancelled: true };
  } catch (error) {
    /* catch-ignore: 取消失败转成可读原因回给调用方，由 MCP 错误出口统一落 isError + 日志 */
    return { cancelled: false, error: `取消任务：${rootErrorMessage(error, "未知错误")}` };
  }
}
