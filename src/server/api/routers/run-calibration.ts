// 评审校准读数端点：从 run.ts 拆出，避免单个路由文件越过行数上限。
import { z } from "zod";

import { authedProcedure } from "~/server/api/trpc";
import { productionRepository } from "~/lib/core/repository-production";
import { calibrateFromShots } from "~/lib/production/review-calibration";

export const runCalibrationProcedure = {
  /**
   * 校准读数（只读）：扫镜头上「AI 视觉判定 + 人评分」都齐全的样本，
   * 聚合总体偏差（AI 均分 vs 人评、MAE、判定一致率）与按维度偏差——调 rubric /
   * 评审提示词的依据。不写任何状态；样本不足时各读数 null。
   */
  reviewCalibration: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(async ({ ctx, input }) => {
      const row = await productionRepository.getForUser(ctx.user.id, input.projectId);
      const shots: Array<unknown> = row && Array.isArray(row.shots) ? row.shots : [];
      return calibrateFromShots(shots);
    }),
};
