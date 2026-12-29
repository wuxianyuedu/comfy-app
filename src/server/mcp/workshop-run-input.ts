/**
 * MCP 启动 run 的共用入参 schema / 映射：`workshop_start_run` 与
 * `workshop_run_to_next_stop` 同一套字段（与 tRPC `run.start` / RunStartInput 对齐），
 * 避免两个入口的字段漂移。
 */
import { z } from "zod";

import type { RunStartInput } from "~/lib/production/run-control";
import { compactRunStartInput } from "~/server/api/routers/run-start-input";
import { executionWindowInputSchema } from "~/lib/production/render-farm";
import { APPROVAL_MODES, RELAY_MODES, RUN_SOURCES } from "~/lib/production/run-types";

export const runStartInputShape = {
  episodeId: z
    .string()
    .min(1)
    .optional()
    .describe(
      "可选：启动前把会话项目挂到这一集（成片归到集）；episodeId 取自 workshop_list_episodes 返回条目的 id",
    ),
  approvalMode: z
    .enum(APPROVAL_MODES)
    .optional()
    .describe("审批粒度：auto 全自动 / stage 每阶段确认 / shot 逐镜确认；缺省沿用已存设置"),
  goal: z.string().max(500).optional().describe("本次执行目标"),
  imageWorkflowId: z
    .string()
    .optional()
    .describe(
      '图类工作流 id（取自 workshop_list_workflows(kind="image") 返回条目的 id；缺省沿用项目默认）',
    ),
  videoWorkflowId: z
    .string()
    .optional()
    .describe(
      '视频类工作流 id（取自 workshop_list_workflows(kind="video") 返回条目的 id；缺省沿用项目默认）',
    ),
  autoReview: z.boolean().optional().describe("生图后是否自动评审并抽卡重出"),
  draftFirst: z
    .boolean()
    .optional()
    .describe(
      "低清草稿 → 批准 → 高清正式档：先出 0.25M 草稿停审批，批准后只对 approved 镜头出正式图",
    ),
  executionWindow: executionWindowInputSchema
    .nullable()
    .optional()
    .describe("夜间批量执行窗口（本地时间 HH:MM，可带 days 0-6）；窗口外停在下一个付费动作前"),
  budgetCap: z
    .number()
    .positive()
    .optional()
    .describe("花费上限（单位同 budgetUnit）；下一个付费动作将超限时停在审批停点"),
  budgetUnit: z
    .enum(["money", "gpuSeconds"])
    .optional()
    .describe("计价单位：money 按模型单价折算 / gpuSeconds 本机 GPU 秒"),
  estimatedCost: z.number().nonnegative().optional().describe("开跑前预估合计（同单位）"),
  unitApiPerCall: z.number().positive().optional().describe("API 每次单价（缺=没量到）"),
  unitGpuPerSecond: z.number().positive().optional().describe("GPU 每秒单价（缺=没量到）"),
  relay: z.enum(RELAY_MODES).optional().describe("尾帧接力：auto 自动串链，off 关闭"),
  visualBible: z.string().max(8000).optional().describe("跨镜头统一的视觉圣经"),
  negativeExtra: z.string().max(4000).optional().describe("跨镜头统一的额外负面提示词"),
  styleSlug: z
    .string()
    .min(1)
    .optional()
    .describe("风格锚 slug（取自 workshop_list_skills 返回条目的 slug）"),
  skillSlug: z
    .string()
    .min(1)
    .optional()
    .describe(
      "Skill 阶段策略 slug（提示词 / 负向词 / 阈值 / 张数；取自 workshop_list_skills 返回条目的 slug）",
    ),
  size: z
    .object({
      ratio: z.string().min(1).optional(),
      clarity: z.string().min(1).optional(),
      multiple: z.union([z.literal(8), z.literal(16), z.literal(32), z.literal(64)]).optional(),
    })
    .optional()
    .describe("成片 / 逐镜画幅（比例 + 清晰度，缺省项按成片默认画幅补齐）"),
  fps: z.number().int().positive().optional().describe("成片 / 逐镜帧率"),
  ttsWorkflowId: z
    .string()
    .optional()
    .describe(
      '逐镜对白 TTS 工作流 id（取自 workshop_list_workflows(kind="tts") 或 workshop_list_voices 的 ttsWorkflows[].id；缺省回落项目默认）',
    ),
  source: z.enum(RUN_SOURCES).optional().describe("触发来源：ui / cli / mcp；缺省 mcp"),
} satisfies z.ZodRawShape;

export type RunStartToolArgs = z.infer<z.ZodObject<typeof runStartInputShape>>;

/** MCP 工具入参 → RunStartInput（金额单价合并成 unitPrices；其余原样透传）。 */
export function runStartInputOf(args: RunStartToolArgs): RunStartInput {
  return compactRunStartInput({
    approvalMode: args.approvalMode,
    autoReview: args.autoReview,
    draftFirst: args.draftFirst,
    executionWindow: args.executionWindow,
    budgetCap: args.budgetCap,
    budgetUnit: args.budgetUnit,
    estimatedCost: args.estimatedCost,
    unitPrices:
      args.unitApiPerCall === undefined && args.unitGpuPerSecond === undefined
        ? undefined
        : {
            ...(args.unitApiPerCall === undefined ? {} : { apiPerCall: args.unitApiPerCall }),
            ...(args.unitGpuPerSecond === undefined ? {} : { gpuPerSecond: args.unitGpuPerSecond }),
          },
    relay: args.relay,
    episodeId: args.episodeId,
    goal: args.goal,
    imageWorkflowId: args.imageWorkflowId,
    videoWorkflowId: args.videoWorkflowId,
    visualBible: args.visualBible,
    negativeExtra: args.negativeExtra,
    styleSlug: args.styleSlug,
    skillSlug: args.skillSlug,
    size: args.size,
    fps: args.fps,
    ttsWorkflowId: args.ttsWorkflowId,
    ...(args.source === undefined ? {} : { source: args.source }),
  });
}
