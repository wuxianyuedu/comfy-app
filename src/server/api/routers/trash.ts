/**
 * 项目回收站的服务端出口（状态读数 / 恢复 / 彻底删除 / 清空 / 手动清理）。
 *
 * 删除动作本身不在这里：素材删除走 `/api/materials` 的 `DELETE`（那里调
 * `moveToTrash`，一次删除 = 一批）。本路由只做「读与善后」这一半，判据全在
 * `~/lib/trash/trash-store.server` 与 `trash-clean.server`（一处实现，别在这里再写一遍磁盘逻辑）。
 */
import { TRPCError } from "@trpc/server";
import { z } from "zod";

import { isValidBatchId, isValidEntryId } from "~/lib/trash/trash-spec";
import { autoCleanTrash, trashStatus } from "~/lib/trash/trash-clean.server";
import { purgeAllTrash, purgeTrashBatch, restoreTrashEntry } from "~/lib/trash/trash-store.server";
import { authedProcedure, createTRPCRouter, rateLimitedProcedure } from "~/server/api/trpc";

export const trashRouter = createTRPCRouter({
  /** 现状读数：批次摘要 + 每条清单 + 配额策略 + 最近一次清理结果。 */
  status: authedProcedure.query(async () => trashStatus()),

  /**
   * 恢复一条回原路径。目标路径被占时**不覆盖**，并列成「(恢复 N)」并回 `conflict: true`。
   * 恢复失败（批次 / 条目读不到、搬不动）→ BAD_REQUEST + 可读文案（界面有出口）。
   */
  restore: rateLimitedProcedure
    .input(z.object({ batchId: z.string().min(1).max(120), entryId: z.string().min(1).max(400) }))
    .mutation(async ({ input }) => {
      if (!isValidBatchId(input.batchId) || !isValidEntryId(input.entryId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "批次或条目编号不合法" });
      }
      try {
        return await restoreTrashEntry(input.batchId, input.entryId);
      } catch (error) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : "恢复失败",
        });
      }
    }),

  /** 彻底删除一整批（不可恢复）。 */
  purgeBatch: rateLimitedProcedure
    .input(z.object({ batchId: z.string().min(1).max(120) }))
    .mutation(async ({ input }) => {
      if (!isValidBatchId(input.batchId)) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "批次编号不合法" });
      }
      const purged = await purgeTrashBatch(input.batchId);
      if (!purged) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: "这一批删不掉（批次不存在或目录被占用）",
        });
      }
      return { ok: true };
    }),

  /** 清空整个回收站（界面侧要二次确认）。 */
  purgeAll: rateLimitedProcedure.mutation(() => purgeAllTrash()),

  /** 手动跑一次配额清理（过期 → 最旧），回本次淘汰的批次与释放量。 */
  cleanNow: rateLimitedProcedure.mutation(async () => autoCleanTrash()),
});
