/**
 * 成片监看的纯状态/计数映射（从 film-watch.ts 拆出，守住 400 行可读长度）：
 * 任务状态 → 镜头状态、终态分桶与失败摘要、探测结果取值都不碰 IO。
 */
import type { ShotStatus } from "~/lib/film/film-status";
import { asRecord } from "~/lib/is-record";

export type WatchShot = {
  heading: string | null;
  id: string;
  negative: string | null;
  order: number;
  params: unknown;
  progress: number;
  prompt: string;
  shotId: string | null;
  status: string;
  taskId: string | null;
  videoPath: string | null;
};

export type WatchTaskRow = {
  error: string | null;
  id: string;
  progress: number;
  resultImages: unknown;
  status: string;
};

export const TASK_STATUS_TO_SHOT: Record<string, ShotStatus> = {
  QUEUED: "QUEUED",
  RUNNING: "RUNNING",
  SUCCEEDED: "SUCCEEDED",
  FAILED: "FAILED",
  TIMEOUT: "TIMEOUT",
  CANCELLED: "FAILED",
};

export type WatchCounts = {
  done: number;
  failed: number;
  pending: number;
  progressSum: number;
  timedOut: number;
};

export function splitShots(shots: ReadonlyArray<WatchShot>): {
  awaiting: Array<{ shot: WatchShot; taskId: string }>;
  done: number;
  failed: number;
  pending: number;
  timedOut: number;
} {
  let done = 0;
  let failed = 0;
  let pending = 0;
  let timedOut = 0;
  const awaiting: Array<{ shot: WatchShot; taskId: string }> = [];
  for (const shot of shots) {
    /* **先判终态、再判 taskId**，顺序是判据：已终态但没有任务的镜头不能算还在等。 */
    if (shot.status === "SUCCEEDED" || shot.status === "FAILED" || shot.status === "TIMEOUT") {
      if (shot.status === "SUCCEEDED") {
        done += 1;
      } else if (shot.status === "TIMEOUT") {
        timedOut += 1;
      } else {
        failed += 1;
      }
      continue;
    }
    if (shot.taskId === null || shot.taskId === "") {
      pending += 1;
      continue;
    }
    awaiting.push({ shot, taskId: shot.taskId });
  }
  return { awaiting, done, failed, pending, timedOut };
}

export function failureDetailOf(counts: WatchCounts): string {
  const parts: Array<string> = [];
  if (counts.timedOut > 0) {
    parts.push(`${counts.timedOut} 个镜头生成超时`);
  }
  if (counts.failed > 0) {
    parts.push(`${counts.failed} 个镜头生成失败`);
  }
  return parts.join("、");
}

export function videoOutcomeOf(
  task: WatchTaskRow,
  shot: WatchShot,
): { duration: number | undefined; videoPath: string | undefined } {
  const raw = Array.isArray(task.resultImages) ? task.resultImages : [];
  const imgs = raw.filter(
    (item): item is { localPath?: string; mediaType?: unknown } =>
      typeof item === "object" && item !== null,
  );
  const vid = imgs.find((img) => img.mediaType === "video") ?? imgs[0];
  const videoPath = vid?.localPath;
  // 同 generateVideoShot：params 当成宽松对象读，帧数/fps 逐字段 typeof 校验。
  const params: Record<string, unknown> = asRecord(shot.params ?? {}) ?? {};
  const frames = typeof params["frames"] === "number" ? params["frames"] : 49;
  const fps = typeof params["fps"] === "number" ? params["fps"] : 16;
  const duration = typeof params["duration"] === "number" ? params["duration"] : frames / fps;
  return { duration, videoPath };
}
