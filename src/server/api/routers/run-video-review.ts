// 视频镜头视觉评审端点：从 run.ts 拆出，避免单个路由文件越过行数上限。
import { z } from "zod";

import { authedProcedure } from "~/server/api/trpc";
import { reviewShotVideo } from "~/server/agent/review";

export const runVideoReviewProcedure = {
  /** 视觉评审一个分镜镜头的视频（首 / 中 / 末三帧 + 定妆照），判定写回 videoQC / videoReview。 */
  reviewShotVideo: authedProcedure
    .input(z.object({ projectId: z.string().min(1), shotId: z.string().min(1) }))
    .mutation(async ({ ctx, input }) => {
      const verdict = await reviewShotVideo(ctx.user.id, input.projectId, input.shotId);
      return { verdict };
    }),
};
