// 成片口型工作流候选查询（从 film.ts 拆出，避免主路由越过行数上限）。
import { authedProcedure } from "~/server/api/trpc";
import { listLipSyncWorkflowOptions } from "~/server/film/film-lip-sync";

export const filmLipSyncProcedures = {
  /** 可选口型工作流：工作流库里启用、视频类且模板含 `{{audio}}` 占位。 */
  lipSyncWorkflows: authedProcedure.query(async ({ ctx }) => {
    const workflows = await listLipSyncWorkflowOptions(ctx.user.id);
    return { workflows };
  }),
};
