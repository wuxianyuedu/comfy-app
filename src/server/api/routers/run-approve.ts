// run 审批放行端点：从 run.ts 拆出，避免单个路由文件越过行数上限；批准待批 AI 变更单后再转移 run 状态。
import { z } from "zod";

import { authedProcedure } from "~/server/api/trpc";
import { runControlDecision } from "~/lib/production/run-control";
import { applyControlMutation, approveRunPendingIfNeeded, kickEngine } from "./run-parts";

export const runApproveProcedure = {
  /** 对某步点头放行（awaiting_approval → running）。 */
  approve: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      await approveRunPendingIfNeeded(ctx.user.id, input.projectId);
      const result = await applyControlMutation(ctx.user.id, input.projectId, (state) =>
        runControlDecision("approve", state),
      );
      if (result.wrote) {
        kickEngine(ctx.user.id, input.projectId);
      }
      return { action: result.action, run: result.run };
    }),
};
