// run 审批放行端点：从 run.ts 拆出，避免单个路由文件越过行数上限；批准待批 AI 变更单后再转移 run 状态。
import { z } from "zod";

import { authedProcedure } from "~/server/api/trpc";
import { runControlDecision } from "~/lib/production/run-control";
import { applyControlMutation, approveRunPendingIfNeeded, kickEngine } from "./run-parts";

export const runApproveProcedure = {
  /** 对某步点头放行（awaiting_approval → running）。预算停点可同时追加预算额度。 */
  approve: authedProcedure
    .input(
      z.object({ projectId: z.string().min(1), appendBudget: z.number().positive().optional() }),
    )
    .mutation(async ({ ctx, input }) => {
      const ownerId = await approveRunPendingIfNeeded(ctx.user.id, input.projectId);
      // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- 必须先批准待批变更单落库，再做控制状态迁移，顺序不可交换
      const result = await applyControlMutation(input.projectId, (state) =>
        runControlDecision("approve", state, { appendBudget: input.appendBudget }),
      );
      if (result.wrote) {
        kickEngine(ownerId ?? result.ownerUserId, input.projectId);
      }
      return { action: result.action, run: result.run };
    }),
};
