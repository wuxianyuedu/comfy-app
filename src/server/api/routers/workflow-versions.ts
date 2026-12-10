/* workflow 路由的**历史版本** procedures —— 从 workflow-mutations 按职责拆出
 * （与写操作放在一起会触到文件行数硬闸，见规范 §12.6）。
 *
 * 磁盘工作流「同步」、在线工作流「从 JSON 更新」都是**单向覆盖**：新版落库的那
 * 一刻旧版就没了。这里提供回头路 —— 列清单 / 还原到某一版 / 删掉某一版。
 *
 * 还原 = 「回到这一版」：RAW 原件、布局坐标、对外参数连线（paramMap）与对外 IO
 * 编辑（workflowIO）一并还回去，不只是换一张图（只换图会让连线指向不存在的端口，
 * 界面上立刻一片断线）；还回去之前先把**当前版**也存一份（reason=restore），所以
 * 「还原」本身也可撤销，不是单向跳崖。
 */
import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { db } from "~/lib/db";
import { authedProcedure } from "~/server/api/trpc";
import {
  workflowTemplateRepository,
  workflowTemplateVersionRepository,
} from "~/lib/core/repository";
import { invalidateWorkflowDetailCache } from "~/lib/comfyui/workflow-detail";
import {
  asVersionReason,
  countRawNodes,
  WORKFLOW_VERSION_LIMIT,
  WORKFLOW_VERSION_LIST_LIMIT,
} from "~/lib/workflow/workflow-version";

import { workflowUpdateMutex } from "./workflow-mutations";
import { assertOfficialWritable, syncOfficialFirmware } from "./workflow-official-guard.server";

export const workflowVersionProcedures = {
  /* GET /api/workflows/[id]/versions —— 版本清单（摘要列，不含整图）。 */
  versions: authedProcedure.input(z.object({ id: z.string() })).query(async ({ ctx, input }) => {
    const template = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
    if (!template) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
    }
    const rows = await workflowTemplateVersionRepository.listSummariesForUser(
      ctx.user.id,
      input.id,
      WORKFLOW_VERSION_LIST_LIMIT,
    );
    /* 节点数是摘要里唯一读得出「这版大不大」的字段，但它住在整图里 —— 逐条按
     * id 取回节点数比把整图送给前端便宜得多，也比让人对着时间戳猜有用。 */
    const versions = await Promise.all(
      rows.map(async (row) => {
        const full = await workflowTemplateVersionRepository.findByIdForUser(ctx.user.id, row.id);
        return {
          id: row.id,
          reason: asVersionReason(row.reason),
          createdAt: row.createdAt.toISOString(),
          nodeCount: countRawNodes(full?.rawJson ?? null),
        };
      }),
    );
    return { versions };
  }),

  /* POST /api/workflows/[id]/restore-version —— 还原到某一版。 */
  restoreVersion: authedProcedure
    .input(z.object({ id: z.string(), versionId: z.string() }))
    .mutation(async ({ ctx, input }) =>
      workflowUpdateMutex.run(input.id, async () => {
        const latest = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
        if (!latest) {
          throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
        }
        const version = await workflowTemplateVersionRepository.findByIdForUser(
          ctx.user.id,
          input.versionId,
        );
        if (!version || version.workflowTemplateId !== latest.id) {
          throw new TRPCError({ code: "NOT_FOUND", message: "历史版本不存在" });
        }
        await assertOfficialWritable(latest);
        const restored = await db.transaction(async (tx) => {
          /* 先存当前版：还原自己也要能撤销（返回的 template 里带着它，界面据此
           * 立刻刷新清单，不需要再拉一次）。 */
          await workflowTemplateVersionRepository.snapshot(
            latest,
            "restore",
            WORKFLOW_VERSION_LIMIT,
            tx,
          );
          return workflowTemplateRepository.update(
            latest.id,
            {
              rawJson: version.rawJson,
              paramMap: version.paramMap,
              workflowIO: version.workflowIO,
              positions: version.positions,
              /* 校验和与 mtime 一起回填：磁盘「有没有更新」的判据是
               * `diskMtime > sourceMtime`，只改 RAW 不还这两列，还原完界面会
               * 一直挂着一个假的「有磁盘更新」标记。 */
              sourceChecksum: version.sourceChecksum,
              sourceMtime: version.sourceMtime,
              taskType: version.taskType,
            },
            tx,
          );
        });
        /* 详情缓存 TTL 30s：与 resync 同一处失效、同一理由（不清就会看到旧内容
         * 而磁盘标记已经翻了）。 */
        invalidateWorkflowDetailCache(ctx.user.id, latest.id);
        await syncOfficialFirmware(restored);
        return { ok: true, template: restored };
      }),
    ),

  /* POST /api/workflows/[id]/delete-version —— 删掉某一版快照。 */
  deleteVersion: authedProcedure
    .input(z.object({ id: z.string(), versionId: z.string() }))
    .mutation(async ({ ctx, input }) => {
      const latest = await workflowTemplateRepository.findByIdForUser(ctx.user.id, input.id);
      if (!latest) {
        throw new TRPCError({ code: "NOT_FOUND", message: "Workflow not found" });
      }
      const version = await workflowTemplateVersionRepository.findByIdForUser(
        ctx.user.id,
        input.versionId,
      );
      if (!version || version.workflowTemplateId !== latest.id) {
        throw new TRPCError({ code: "NOT_FOUND", message: "历史版本不存在" });
      }
      await workflowTemplateVersionRepository.deleteForUser(ctx.user.id, input.versionId);
      return { ok: true };
    }),
};
