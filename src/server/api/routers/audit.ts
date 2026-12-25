import { z } from "zod";

import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { listAuditRecords } from "~/server/lib/change-request";

const actorType = z.enum(["human", "ai", "system"]);

/** FR-TM-04：只读审计流水视图（按项目 / 对象 / actor / runId / 事件筛选）。 */
export const auditRouter = createTRPCRouter({
  list: authedProcedure
    .input(
      z
        .object({
          actorId: z.string().min(1).optional(),
          actorType: actorType.optional(),
          event: z.string().min(1).optional(),
          limit: z.number().int().min(1).max(200).optional(),
          objectId: z.string().min(1).optional(),
          objectType: z.string().min(1).optional(),
          projectId: z.string().min(1).optional(),
          runId: z.string().min(1).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const rows = await listAuditRecords({
        userId: ctx.user.id,
        ...input,
      });
      return {
        items: rows.map((row) => ({
          ...row,
          before: parseJson(row.before),
          after: parseJson(row.after),
          meta: parseJson(row.meta),
        })),
      };
    }),
});

function parseJson(text: string | null): unknown {
  if (text === null) {
    return null;
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
