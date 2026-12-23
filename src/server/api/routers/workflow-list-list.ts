import { desc } from "drizzle-orm";
import { z } from "zod";
import { workflowTemplate } from "~/server/db/schema";
import { authedProcedure } from "~/server/api/trpc";
import { logger } from "~/server/lib/logger";
import { workflowTemplateRepository } from "~/lib/core/repository";
import { ensureBuiltinWorkflows } from "~/lib/workflow/builtin-workflows/ensure.server";
import type { WorkflowListRow } from "~/lib/workflow/workflow-list-types";
import { getLocalWorkflowRoots } from "./workflow-local-roots";
import { relinkLocalWorkflows, scanLocalRoots } from "./workflow-list-list-helpers";
import {
  attachLocalRoots,
  buildListWhere,
  buildLocalPendingRows,
  enrichWorkflowRows,
  filterWorkflowRows,
  loadTagNamesByTemplate,
  paginateWorkflowRows,
  sortWorkflowRows,
} from "./workflow-list-list-query";

export const workflowListList = {
  list: authedProcedure
    .input(
      z
        .object({
          type: z.string().optional(),
          category: z.string().optional(),
          model: z.string().optional(),
          search: z.string().optional(),
          sortBy: z.enum(["createdAt", "updatedAt", "name", "source", "taskType"]).optional(),
          sortDir: z.enum(["asc", "desc"]).optional(),
          take: z.number().int().min(1).max(500).optional(),
          skip: z.number().int().min(0).optional(),
          /* 工作流库管理页传 true 才能看到已停用的行并重新开启（相关记录）；
           * 其余所有「选用工作流」的消费方不传，默认只拿到启用的。 */
          includeDisabled: z.boolean().optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const userId = ctx.user.id;
      /* 跟仓库走的内置工作流（相关记录）：首次读时按稳定 id 补缺，
       * 只插缺的、不覆盖用户改过的连线与默认值（照技能种子的补缺口径）。 */
      await ensureBuiltinWorkflows(userId);
      const where = await buildListWhere(input, userId);
      const list = await workflowTemplateRepository.listForUser(userId, {
        where,
        orderBy: [desc(workflowTemplate.createdAt)],
      });
      const tagsByName = await loadTagNamesByTemplate(list);
      const localRoots = getLocalWorkflowRoots();
      const { localAllFiles, localRootsList, localRootsSummary } = await scanLocalRoots(localRoots);
      const { diskMtimeByPath, renamedFromTo } = await relinkLocalWorkflows({
        list,
        localAllFiles,
        localRoots,
      });
      // ── 补上类型元数据与可执行形态 ──
      const enriched: Array<WorkflowListRow> = enrichWorkflowRows({
        diskMtimeByPath,
        list,
        renamedFromTo,
        tagsByName,
      });

      // ── 本地待导入占位行的构造器 ──
      const localPending = buildLocalPendingRows({ enriched, localAllFiles, localRoots });
      const enrichedWithRoot = attachLocalRoots(enriched, localRootsList);
      const searchNeedle = (input?.search ?? "").trim().toLowerCase();
      const { filteredPending, filteredWorkflows } = filterWorkflowRows({
        enrichedWithRoot,
        localPending,
        searchNeedle,
      });
      const { sortedWorkflows } = sortWorkflowRows(filteredWorkflows, input);
      const pagedWorkflows = paginateWorkflowRows(sortedWorkflows, input);

      /* 空结果本身没有任何痕迹（成功返回空 payload），排障时看不出是「本来就没有」
       * 还是「本地工作流目录没扫到」——把判据记进 app-runtime 日志，下次「界面空了」
       * 能直接对上原因。 */
      if (enrichedWithRoot.length === 0 && localPending.length === 0) {
        logger.warn(
          `[workflow.list] 空结果 | userId=${ctx.user.id} roots=${JSON.stringify(
            localRootsList,
          )} scannedFiles=${localAllFiles.length}`,
        );
      }
      return {
        workflows: pagedWorkflows,
        localPending: filteredPending,
        localRoots: localRootsSummary,
        total: sortedWorkflows.length,
      };
    }),
};
