/* sequential-await: 顺序依赖：清任务 id 后再返回失败 */
/**
 * 逐镜 TTS 任务与监看回写（ISSUE #5244）：把 #5213 落好的 `ttsParams` 接进任务链——
 * 建任务、按 `shouldRetryTts` 重试、成功后把产物地址写回 `filmShot.params.audioPath`。
 * 音频失败只影响对白轨，不改视频镜头状态、不阻断合成。
 */
import "server-only";

import { filmShotRepository, taskRepository } from "~/lib/core/repository";
import { asRecord } from "~/lib/is-record";
import { errorText } from "~/lib/error-message";
import { createWorkflowRunTask } from "~/lib/workshop/workflow-run.server";
import { sleep } from "~/lib/with-timeout";
import { appendFilmLog } from "./film-log";
import { shouldRetryTts } from "./voice-track";

/** 逐镜音频同步消费的最小镜头形状（ISSUE #5320）：导出后随 `syncShotAudio` 的签名进 API 文档。 */
export type ShotWithParams = { id: string; params: unknown };

/** 一次「确保音频任务就绪」的读数（ISSUE #6262）：产物 / 任务 / 失败原因三选一。 */
export type EnsureShotAudioResult = {
  audioPath: string;
  error: string;
  taskId: string;
};

/** 口型通道前置等音频的上限 / 间隔：TTS 是短任务，5 分钟足够；超时按失败降级。 */
const AUDIO_WAIT_TIMEOUT_MS = 5 * 60_000;
const AUDIO_WAIT_INTERVAL_MS = 2000;

function isResultImages(v: unknown): v is Array<{ localPath?: string; mediaType?: unknown }> {
  return Array.isArray(v);
}

function resolveAudioIntent(
  rec: Record<string, unknown>,
): { values: Record<string, unknown>; workflowId: string } | null {
  const workflowId = typeof rec["ttsWorkflowId"] === "string" ? rec["ttsWorkflowId"] : "";
  const values = asRecord(rec["ttsParams"]);
  if (workflowId === "" || values === null) {
    return null;
  }
  return { values, workflowId };
}

function resolveExistingAudioResult(rec: Record<string, unknown>): EnsureShotAudioResult | null {
  const audioPath = rec["audioPath"];
  if (typeof audioPath === "string" && audioPath !== "") {
    return { audioPath, error: "", taskId: "" };
  }
  const audioTaskId = rec["audioTaskId"];
  if (typeof audioTaskId === "string" && audioTaskId !== "") {
    return { audioPath: "", error: "", taskId: audioTaskId };
  }
  return null;
}

function resolveAudioAttempts(rec: Record<string, unknown>): number {
  const attempts = rec["audioAttempts"];
  return typeof attempts === "number" && Number.isFinite(attempts) ? attempts : 0;
}

function resolveAudioRetryError(attempts: number, rec: Record<string, unknown>): string | null {
  const lastError = typeof rec["audioError"] === "string" ? rec["audioError"] : "";
  if (attempts > 0 && !shouldRetryTts(attempts - 1, lastError)) {
    return lastError || "对白音轨重试次数已用尽";
  }
  return null;
}

/** 建片/提交视频时给有 TTS 载荷的镜头起一条音频任务；已排队或已有产物则不重复起。 */
export async function ensureShotAudio(
  userId: string,
  filmId: string,
  shotId: string,
  params: unknown,
): Promise<EnsureShotAudioResult> {
  const empty = { audioPath: "", error: "", taskId: "" };
  const rec = asRecord(params) ?? {};
  const intent = resolveAudioIntent(rec);
  if (intent === null) {
    return empty;
  }
  const existing = resolveExistingAudioResult(rec);
  if (existing !== null) {
    return existing;
  }
  const attempts = resolveAudioAttempts(rec);
  const retryError = resolveAudioRetryError(attempts, rec);
  if (retryError !== null) {
    return { ...empty, error: retryError };
  }
  try {
    const { taskId } = await createWorkflowRunTask({
      userId,
      workflowId: intent.workflowId,
      values: intent.values,
    });
    await filmShotRepository.patchParams(shotId, {
      audioAttempts: attempts + 1,
      audioTaskId: taskId,
    });
    await appendFilmLog(filmId, "info", `镜头对白音轨已排队：${taskId}`);
    return { ...empty, taskId };
  } catch (error: unknown) {
    const message = errorText(error, "TTS 任务创建失败");
    await filmShotRepository.patchParams(shotId, {
      audioAttempts: attempts + 1,
      audioError: message,
    });
    await appendFilmLog(filmId, "warn", `镜头对白音轨创建失败：${message}`);
    return { ...empty, error: message };
  }
}

/**
 * 口型通道前置（ISSUE #6262）：等该镜对白音轨真的落盘再提交视频。
 *
 * 为什么必须串行等：口型工作流的 `{{audio}}` 只能填已经上传到 ComfyUI input 的
 * 文件名；「先起视频、后起 TTS」的既有顺序拿不到音频，只能回落 i2v。这里只在
 * **配了口型工作流**的影片里走这条前置，TTS 失败 / 超时**不阻断视频**——返回
 * 失败原因，由调用方记一条可见回落提示后照常走图生视频。
 */
export async function prepareShotAudio(input: {
  filmId: string;
  params: unknown;
  shotId: string;
  userId: string;
}): Promise<{ audioPath: string; error: string }> {
  const rec = asRecord(input.params) ?? {};
  if (typeof rec["audioPath"] === "string" && rec["audioPath"] !== "") {
    return { audioPath: rec["audioPath"], error: "" };
  }
  const started = await ensureShotAudio(input.userId, input.filmId, input.shotId, input.params);
  if (started.audioPath !== "") {
    return { audioPath: started.audioPath, error: "" };
  }
  if (started.taskId === "") {
    return { audioPath: "", error: started.error };
  }
  const deadline = Date.now() + AUDIO_WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    /* 轮询任务行而不是订阅进程内事件：执行器可能在 host 进程（P3 §5 ADR §14 D1），
     * 库行是两宿主共同的收口源（与 `syncShotAudio` / 首帧等候同口径）。 */
    const rows = await taskRepository.findExecutionProgressMany([started.taskId]);
    const task = rows.find((row) => row.id === started.taskId);
    if (task?.status === "SUCCEEDED") {
      const outputs = isResultImages(task.resultImages) ? task.resultImages : [];
      const audio = outputs.find((item) => item.mediaType === "audio") ?? outputs[0];
      const localPath = typeof audio?.localPath === "string" ? audio.localPath : "";
      if (localPath === "") {
        const error = "TTS 任务成功但没有产物";
        await filmShotRepository.patchParams(input.shotId, { audioError: error, audioTaskId: "" });
        await appendFilmLog(input.filmId, "warn", `镜头对白音轨${error}`);
        return { audioPath: "", error };
      }
      await filmShotRepository.patchParams(input.shotId, { audioPath: localPath });
      await appendFilmLog(
        input.filmId,
        "success",
        `镜头对白音轨已就绪（口型通道前置）：${localPath}`,
      );
      return { audioPath: localPath, error: "" };
    }
    if (task?.status === "FAILED" || task?.status === "TIMEOUT" || task?.status === "CANCELLED") {
      const error = "TTS 任务失败";
      await filmShotRepository.patchParams(input.shotId, { audioError: error, audioTaskId: "" });
      await appendFilmLog(input.filmId, "warn", `镜头对白音轨失败，本镜回落图生视频：${error}`);
      return { audioPath: "", error };
    }
    await sleep(AUDIO_WAIT_INTERVAL_MS);
  }
  const error = "等待对白音轨超时";
  await filmShotRepository.patchParams(input.shotId, { audioError: error, audioTaskId: "" });
  await appendFilmLog(input.filmId, "warn", `镜头对白音轨${error}，本镜回落图生视频`);
  return { audioPath: "", error };
}

/**
 * 监看每一轮跟一次音频任务：成功写回 audioPath，失败清掉任务 id 让下一轮按重试口径重建；
 * 没配 TTS 的镜头一轮都不查（不额外增加数据库往返）。
 */
export async function syncShotAudio(shots: Array<ShotWithParams>, filmId: string): Promise<void> {
  const pending = shots.filter((shot) => {
    const rec = asRecord(shot.params) ?? {};
    return (
      typeof rec["audioTaskId"] === "string" &&
      rec["audioTaskId"] !== "" &&
      !(typeof rec["audioPath"] === "string" && rec["audioPath"] !== "")
    );
  });
  if (pending.length === 0) {
    return;
  }
  const rows = await taskRepository.findExecutionProgressMany(
    pending.map((shot) => String(asRecord(shot.params)?.["audioTaskId"])),
  );
  const byId = new Map(rows.map((row) => [row.id, row]));
  const writes: Array<Promise<void>> = [];
  for (const shot of pending) {
    const rec = asRecord(shot.params) ?? {};
    const task = byId.get(String(rec["audioTaskId"]));
    if (task === undefined) {
      continue;
    }
    if (task.status === "SUCCEEDED") {
      const outputs = isResultImages(task.resultImages) ? task.resultImages : [];
      const audio = outputs.find((item) => item.mediaType === "audio") ?? outputs[0];
      const localPath = typeof audio?.localPath === "string" ? audio.localPath : "";
      if (localPath === "") {
        writes.push(
          filmShotRepository.patchParams(shot.id, {
            audioError: "TTS 任务成功但没有产物",
            audioTaskId: "",
          }),
        );
        writes.push(appendFilmLog(filmId, "warn", "镜头对白音轨任务完成但没有音频产物"));
      } else {
        writes.push(filmShotRepository.patchParams(shot.id, { audioPath: localPath }));
        writes.push(appendFilmLog(filmId, "success", `镜头对白音轨已就绪：${localPath}`));
      }
    } else if (
      task.status === "FAILED" ||
      task.status === "TIMEOUT" ||
      task.status === "CANCELLED"
    ) {
      writes.push(
        filmShotRepository.patchParams(shot.id, {
          audioError: "TTS 任务失败",
          audioTaskId: "",
        }),
      );
      writes.push(appendFilmLog(filmId, "warn", "镜头对白音轨生成失败，视频与字幕不受影响"));
    }
  }
  await Promise.all(writes);
}
