import { TRPCError } from "@trpc/server";

import { KeyedAsyncMutex } from "~/lib/async/async-mutex";
import { kickQueue } from "~/lib/comfyui/executor-continuation";
import { resolveExecutorClaim } from "~/lib/comfyui/executor-mode";
import { taskRepository } from "~/lib/core/repository";
import { asRecord } from "~/lib/is-record";

/* 同一原任务的重试串行化：查状态到建行之间不是原子边界，双击 / 并发重试会重复入队。
 * 不同原任务之间互不阻塞。 */
const retryMutex = new KeyedAsyncMutex();

export async function retryTaskForUser(input: {
  id: string;
  userId: string;
}): Promise<{ newTaskId: string; ok: true }> {
  return retryMutex.run(input.id, async () => {
    /* 等锁期间状态可能已被并发的另一次重试改变，进锁后必须重读再判。 */
    const original = await taskRepository.findByIdForUser(input.userId, input.id);
    if (!original) {
      throw new TRPCError({ code: "NOT_FOUND", message: "任务不存在" });
    }
    if (original.status !== "FAILED" && original.status !== "TIMEOUT") {
      throw new TRPCError({ code: "BAD_REQUEST", message: "只有失败或超时任务可以重试" });
    }
    const params = asRecord(original.params) ?? {};
    const retriedTaskId = params["retriedTaskId"];
    if (typeof retriedTaskId === "string" && retriedTaskId !== "") {
      throw new TRPCError({
        code: "CONFLICT",
        message: `该任务已重试过（新任务 ${retriedTaskId}），请到新任务查看；如需再次生成请复制为新任务`,
      });
    }
    if (!original.execPayload) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message: "原任务缺少执行载荷（execPayload），无法重试；请重新发起生成",
      });
    }
    const created = await taskRepository.createRetryQueuedForUser({
      originalId: original.id,
      userId: input.userId,
      type: original.type,
      prompt: original.prompt,
      negativePrompt: original.negativePrompt,
      params,
      workflowName: original.workflowName,
      workflowSnapshot: original.workflowSnapshot ?? undefined,
      projectId: original.projectId ?? null,
      shotId: original.shotId ?? null,
      referenceImages: original.referenceImages ?? undefined,
      parentId: original.id,
      priority: original.priority,
      claimedBy: resolveExecutorClaim(),
      execPayload: original.execPayload,
    });
    if (created === null) {
      throw new TRPCError({
        code: "CONFLICT",
        message: "该镜头已有进行中的生成任务，等它完成或取消后再试",
      });
    }
    kickQueue();
    return { newTaskId: created.id, ok: true };
  });
}
