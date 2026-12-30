import type { WorkshopQueueStatus } from "~/server/workshop/queue";
import { queueInfoForTask } from "~/server/workshop/queue";
import type { MediaTaskStatus, WorkshopMediaExecutor } from "./media-executor";

/** 批量轮询 pending 项合并队列读数（已有字段不覆盖，失败静默回落）。 */
export function mergePendingQueueFields(
  pending: Array<MediaTaskStatus>,
  snapshot: WorkshopQueueStatus | undefined,
): Array<MediaTaskStatus> {
  if (snapshot === undefined) {
    return pending;
  }
  return pending.map((status) => {
    if (status.queuePosition !== undefined && status.etaSeconds !== undefined) {
      return status;
    }
    const info = queueInfoForTask(snapshot, status.taskId);
    if (info === undefined) {
      return status;
    }
    return {
      ...status,
      ...(info.etaSeconds === undefined ? {} : { etaSeconds: info.etaSeconds }),
      queuePosition: info.queuePosition,
    };
  });
}

/** 读取媒体执行器队列快照；未接入或失败时返回 undefined。 */
export async function loadMediaQueue(
  media: WorkshopMediaExecutor | undefined,
  input?: { projectId?: string | null; sessionId?: string },
): Promise<WorkshopQueueStatus | undefined> {
  if (media?.getQueue === undefined) {
    return undefined;
  }
  try {
    return await media.getQueue(input ?? {});
  } catch {
    /* catch-ignore: 队列读数失败时仍回各任务状态本身 */
    return undefined;
  }
}
