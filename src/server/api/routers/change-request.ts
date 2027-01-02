import { z } from "zod";
import { TRPCError } from "@trpc/server";

import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import {
  ChangeRequestConflictError,
  decideChangeRequest,
  listChangeRequests,
  proposeHumanChange,
} from "~/server/lib/change-request";

const patchInput = z
  .object({
    scriptMarkdown: z.string().optional(),
    characters: z.unknown().optional(),
    shots: z.unknown().optional(),
  })
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "至少提供一个要改的内容字段",
  });

function clientIp(headers: Headers): string {
  return headers.get("x-forwarded-for") ?? "unknown";
}

/** FR-TM-04：改动变更单（人的高风险覆盖提案 + 待批单查看 / 批准 / 驳回）。 */
export const changeRequestRouter = createTRPCRouter({
  list: authedProcedure
    .input(
      z
        .object({
          actorType: z.enum(["human", "ai", "system"]).optional(),
          limit: z.number().int().min(1).max(200).optional(),
          projectId: z.string().min(1).optional(),
          runId: z.string().min(1).optional(),
          status: z.enum(["pending", "approved", "rejected"]).optional(),
        })
        .optional(),
    )
    .query(async ({ ctx, input }) => {
      const rows = await listChangeRequests({ userId: ctx.user.id, ...input });
      return {
        items: rows.map((row) => ({
          ...row,
          before: parseJson(row.before),
          after: parseJson(row.after),
          patch: parseJson(row.patch),
        })),
      };
    }),

  requestContent: authedProcedure
    .input(
      z.object({
        patch: patchInput,
        projectId: z.string().min(1),
        reason: z.string().min(1).max(1000),
        runId: z.string().min(1).optional(),
      }),
    )
    .mutation(async ({ ctx, input }) => {
      try {
        const request = await proposeHumanChange({
          userId: ctx.user.id,
          projectId: input.projectId,
          reason: input.reason,
          patch: input.patch,
          runId: input.runId,
          ip: clientIp(ctx.headers),
        });
        return { request };
      } catch (error: unknown) {
        throw new TRPCError({
          code: "BAD_REQUEST",
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }),

  approve: authedProcedure
    .input(z.object({ id: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      try {
        const request = await decideChangeRequest({
          requestId: input.id,
          userId: ctx.user.id,
          decision: "approve",
          decidedBy: ctx.user.id,
          ip: clientIp(ctx.headers),
        });
        return { request };
      } catch (error: unknown) {
        if (error instanceof ChangeRequestConflictError) {
          throw new TRPCError({ code: "CONFLICT", message: error.message });
        }
        throw error;
      }
    }),

  reject: authedProcedure
    .input(z.object({ id: z.string().min(1), note: z.string().max(1000).optional() }))
    .mutation(async ({ ctx, input }) => {
      const request = await decideChangeRequest({
        requestId: input.id,
        userId: ctx.user.id,
        decision: "reject",
        decidedBy: ctx.user.id,
        note: input.note,
        ip: clientIp(ctx.headers),
      });
      return { request };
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
