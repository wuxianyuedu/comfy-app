// 剧本历史版本端点：从 run.ts 拆出，避免单个路由文件越过行数上限。
import { z } from "zod";

import { authedProcedure } from "~/server/api/trpc";
import { listScriptRevisions, restoreScriptRevision } from "~/server/agent/script-revisions";

export const runScriptRevisionProcedures = {
  /** 剧本历史版本列表：新的在前，含正文与当时的判定快照。 */
  scriptRevisions: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(({ ctx, input }) => listScriptRevisions(ctx.user.id, input.projectId)),

  /** 回退到指定剧本历史版本：当前内容先留档（可撤销），旧评审与人工裁决作废。 */
  restoreScriptRevision: authedProcedure
    .input(
      z.object({
        projectId: z.string().min(1),
        revisionId: z.string().min(1),
      }),
    )
    .mutation(({ ctx, input }) =>
      restoreScriptRevision(ctx.user.id, input.projectId, input.revisionId),
    ),
};
