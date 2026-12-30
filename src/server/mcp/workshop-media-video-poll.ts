/* sequential-await: 任务轮询必须逐轮等状态读数，同一轮内已用 Promise.all 并行 */
import { asRecord } from "~/lib/is-record";
import * as orchestrator from "~/server/workshop/orchestrator";
import { queueInfoForTask, type WorkshopQueueStatus } from "~/server/workshop/queue";
import type { WorkshopMediaExecutor } from "./media-executor";
import { errorMessage, selectBatchShots } from "./workshop-media-batch";

export const POLL_INTERVAL_MS = 1500;
export const NEXT_POLL_SECONDS = 5;
export const NEXT_POLL_HINT = `建议隔 ${NEXT_POLL_SECONDS}–10 秒再查`;

function withVideoQueueFields(
  record: Record<string, unknown>,
  snapshot: WorkshopQueueStatus | undefined,
): Record<string, unknown> {
  if (
    snapshot === undefined ||
    (record["queuePosition"] !== undefined && record["etaSeconds"] !== undefined)
  ) {
    return record;
  }
  const taskId = typeof record["taskId"] === "string" ? record["taskId"] : "";
  if (taskId === "") {
    return record;
  }
  const info = queueInfoForTask(snapshot, taskId);
  if (info === undefined) {
    return record;
  }
  return {
    ...record,
    ...(info.etaSeconds === undefined ? {} : { etaSeconds: info.etaSeconds }),
    queuePosition: info.queuePosition,
  };
}

async function loadVideoQueue(
  media: WorkshopMediaExecutor | undefined,
  sessionId: string,
): Promise<WorkshopQueueStatus | undefined> {
  if (media?.getQueue === undefined) {
    return undefined;
  }
  try {
    return await media.getQueue({ sessionId });
  } catch {
    /* catch-ignore: 队列读数失败时仍回视频状态本身 */
    return undefined;
  }
}

function videoPollState(result: unknown): {
  error?: string;
  state: "failed" | "ok" | "pending";
} {
  const record = asRecord(result);
  if (record === null) {
    return { state: "ok" };
  }
  const status = typeof record["status"] === "string" ? record["status"] : "";
  if (status === "failed" || typeof record["error"] === "string") {
    return {
      state: "failed",
      error: typeof record["error"] === "string" ? record["error"] : "视频任务失败",
    };
  }
  if (record["pending"] === true || status === "pending" || status === "running") {
    return { state: "pending" };
  }
  return { state: "ok" };
}

export async function waitVideoOne(
  media: WorkshopMediaExecutor | undefined,
  sessionId: string,
  shotId: string,
  budgetSeconds: number,
): Promise<Record<string, unknown>> {
  const budget = Math.max(0, budgetSeconds);
  const deadline = Date.now() + budget * 1000;
  for (;;) {
    const result = media
      ? await media.getVideoStatus({ sessionId, shotId })
      : await orchestrator.pollVideo(sessionId, shotId);
    const polled = videoPollState(result);
    const record = asRecord(result) ?? { value: result };
    if (polled.state !== "pending") {
      return record;
    }
    if (budget <= 0 || Date.now() >= deadline) {
      const queue = await loadVideoQueue(media, sessionId);
      return {
        ...withVideoQueueFields(record, queue),
        pending: true,
        nextPollSeconds: NEXT_POLL_SECONDS,
        note: `视频任务仍在进行；${NEXT_POLL_HINT}再次调用 workshop_poll_video(shotId, waitSeconds≤60) 继续等，超时不是失败`,
      };
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
}

export async function pollVideoBatch(
  media: WorkshopMediaExecutor | undefined,
  sessionId: string,
  shotIds: Array<string>,
  budgetSeconds = 0,
): Promise<{
  failed: Array<{ error: string; shotId: string }>;
  nextPollSeconds?: number;
  note?: string;
  ok: Array<Record<string, unknown>>;
  pending: Array<Record<string, unknown>>;
}> {
  const state = await orchestrator.getSession(sessionId);
  if (!state) {
    throw new Error(`工坊会话不存在：${sessionId}`);
  }
  const selected = selectBatchShots(state.shots, { kind: "video", shotIds });
  const latest = new Map<string, Record<string, unknown>>();
  const errors = new Map<string, string>();
  const settled = new Set<string>();
  const deadline = Date.now() + Math.max(0, budgetSeconds) * 1000;
  for (;;) {
    await Promise.all(
      selected.shots.map(async (shot) => {
        if (settled.has(shot.id)) {
          return;
        }
        try {
          const result = media
            ? await media.getVideoStatus({ sessionId, shotId: shot.id })
            : await orchestrator.pollVideo(sessionId, shot.id);
          const polled = videoPollState(result);
          latest.set(shot.id, asRecord(result) ?? { value: result });
          if (polled.state === "failed") {
            errors.set(shot.id, polled.error ?? "视频任务失败");
            settled.add(shot.id);
          } else if (polled.state === "ok") {
            settled.add(shot.id);
          }
        } catch (error) {
          /* catch-ignore: 单镜视频状态查询失败记入 failed，不中断其余镜头 */
          errors.set(shot.id, errorMessage(error));
          settled.add(shot.id);
        }
      }),
    );
    const hasOpen = selected.shots.some((shot) => !settled.has(shot.id));
    if (!hasOpen || budgetSeconds <= 0 || Date.now() >= deadline) {
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
  }
  const ok: Array<Record<string, unknown>> = [];
  const pending: Array<Record<string, unknown>> = [];
  const failed: Array<{ error: string; shotId: string }> = selected.missingIds.map((shotId) => ({
    shotId,
    error: "镜头不存在",
  }));
  for (const shot of selected.shots) {
    const error = errors.get(shot.id);
    if (error !== undefined) {
      failed.push({ shotId: shot.id, error });
      continue;
    }
    const record = latest.get(shot.id) ?? {};
    if (videoPollState(record).state === "pending") {
      pending.push({
        shotId: shot.id,
        ...record,
        pending: true,
        nextPollSeconds: NEXT_POLL_SECONDS,
      });
    } else {
      ok.push({ shotId: shot.id, ...record });
    }
  }
  if (pending.length > 0) {
    const queue = await loadVideoQueue(media, sessionId);
    for (const [index, item] of pending.entries()) {
      pending[index] = withVideoQueueFields(item, queue);
    }
  }
  return {
    ok,
    pending,
    failed,
    ...(pending.length > 0
      ? {
          nextPollSeconds: NEXT_POLL_SECONDS,
          note: `部分视频任务仍在进行；${NEXT_POLL_HINT}再次调用 workshop_poll_video(shotIds, waitSeconds≤60) 继续等，超时不是失败`,
        }
      : {}),
  };
}
