/* sequential-await: 同一事务内按创建顺序逐条批准，前一条落库后才能继续后一条 */
/**
 * 工坊纯 Node 通道（MCP / CLI / stdio）的变更单审批适配：与 Next 的 `change-request.ts`
 * 共用同一份核心语义，只把数据库实例换成 `workshopDb`（不加载 server-only）。
 */
import { decideChangeWith, pendingChangesForProjectWith } from "~/server/lib/change-request-core";
import { workshopDb } from "./db";
import { resolveOwnerUserId } from "./production-bridge";

export async function approvePendingChangesForWorkshop(input: {
  decidedBy: string;
  projectId: string;
  runId?: string | undefined;
  userId: string;
}): Promise<number> {
  return workshopDb.transaction(
    async (tx) => {
      const pending = await pendingChangesForProjectWith(tx, {
        userId: input.userId,
        projectId: input.projectId,
        runId: input.runId,
      });
      for (const request of pending) {
        await decideChangeWith(tx, {
          requestId: request.id,
          userId: input.userId,
          decision: "approve",
          decidedBy: input.decidedBy,
          actorType: "human",
          note: "MCP run.approve 通过",
        });
      }
      return pending.length;
    },
    { behavior: "immediate" },
  );
}

/** MCP run.approve 前置：仅在 awaiting_approval 时批准当前 run 的 pending 变更单。 */
export async function approveWorkshopRunPendingIfNeeded(
  projectId: string,
  run: { runId?: string; status: string },
  decidedBy: string,
): Promise<void> {
  if (run.status !== "awaiting_approval") {
    return;
  }
  const owner = await resolveOwnerUserId(null);
  await approvePendingChangesForWorkshop({
    userId: owner,
    projectId,
    decidedBy,
    runId: run.runId ?? undefined,
  });
}
