/**
 * FR-TM-07 Render Farm 控制面（tRPC）：
 *   · `status`：列出节点（含在线判定）与当前配额配置；
 *   · `setQuota`：更新全局 / 项目 / 用户 / 时段配额策略（单行表落库）。
 *
 * 配额配置由领活侧（executor-dispatch）读取并执行；本路由只做配置读写与可见读数。
 */
import { z } from "zod";

import { createTRPCRouter, authedProcedure } from "~/server/api/trpc";
import { renderFarmRepository } from "~/lib/core/repository-render-farm-server";
import { isRenderNodeOnline, RENDER_NODE_ONLINE_TTL_MS } from "~/lib/production/render-farm";

const hhmm = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, "时间需为 HH:MM");

const quotaInputSchema = z.object({
  maxActiveByProject: z.record(z.string(), z.number().int().positive()).optional(),
  maxActiveByUser: z.record(z.string(), z.number().int().positive()).optional(),
  maxActiveTotal: z.number().int().positive().optional(),
  timeWindows: z
    .array(
      z.object({
        end: hhmm,
        maxActive: z.number().int().positive().optional(),
        start: hhmm,
      }),
    )
    .optional(),
});

export const farmRouter = createTRPCRouter({
  /** 节点列表（在线判据按默认 TTL）与配额策略。 */
  status: authedProcedure.query(async () => {
    const now = new Date();
    const [nodes, quota] = await Promise.all([
      renderFarmRepository.listRenderNodes(),
      renderFarmRepository.getRenderFarmQuotaPolicy(),
    ]);
    return {
      nodes: nodes.map((node) => ({
        ...node,
        online: isRenderNodeOnline(node, now, RENDER_NODE_ONLINE_TTL_MS),
      })),
      quota,
      ttlMs: RENDER_NODE_ONLINE_TTL_MS,
    };
  }),

  /** 覆盖写配额策略（缺项 = 不限制；传空对象可清空限制）。 */
  setQuota: authedProcedure.input(quotaInputSchema).mutation(async ({ input }) => {
    return renderFarmRepository.setRenderFarmQuotaPolicy(input);
  }),
});
