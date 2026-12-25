import { TRPCError } from "@trpc/server";
import { z } from "zod";

import {
  SHARE_MAX_TTL_SECONDS,
  SHARE_MIN_TTL_SECONDS,
  SHARE_OBJECT_TYPES,
  SHARE_PERMISSIONS,
} from "~/lib/share-token/token";
import { authedProcedure, createTRPCRouter } from "~/server/api/trpc";
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
  ShareServiceError,
} from "~/server/lib/share-service";

const createInput = z.object({
  expiresInSeconds: z
    .number()
    .int()
    .min(SHARE_MIN_TTL_SECONDS)
    .max(SHARE_MAX_TTL_SECONDS)
    .optional(),
  objectId: z.string().min(1).max(200),
  objectType: z.enum(SHARE_OBJECT_TYPES),
  permission: z.enum(SHARE_PERMISSIONS).default("view"),
  recipient: z.string().trim().min(1).max(80),
  watermark: z.boolean().default(true),
});

/** FR-TM-05 分享链接服务端出口（创建 / 列表 / 撤销）；公开访问走 `/share/<token>` 与 `/api/share/<token>/*`。 */
export const shareRouter = createTRPCRouter({
  create: authedProcedure.input(createInput).mutation(async ({ ctx, input }) => {
    try {
      return await createShareLink({
        ...input,
        headers: ctx.headers,
        origin: ctx.headers.get("origin"),
        userId: ctx.user.id,
      });
    } catch (error) {
      if (error instanceof ShareServiceError) {
        throw new TRPCError({ code: error.code, message: error.message });
      }
      throw error;
    }
  }),

  list: authedProcedure.query(async ({ ctx }) => {
    return { items: await listShareLinks(ctx.user.id) };
  }),

  revoke: authedProcedure
    .input(z.object({ id: z.string().min(1).max(120) }))
    .mutation(async ({ ctx, input }) => {
      return revokeShareLink({
        headers: ctx.headers,
        id: input.id,
        userId: ctx.user.id,
      });
    }),
});
