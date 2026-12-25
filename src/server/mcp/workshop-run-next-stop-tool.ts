/* sequential-await: 停点轮询必须逐轮等状态读数，轮内没有可并行的动作 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { RunStartInput } from "~/lib/production/run-control";
import { APPROVAL_MODES, RELAY_MODES, type ProductionRun } from "~/lib/production/run-types";
import type { StartRunResult, WorkshopMediaExecutor } from "./media-executor";

export type RunNextStopOrchestrator = {
  getRunStatus(sessionId: string): Promise<{
    action: unknown;
    projectId: string | null;
    run: ProductionRun;
  }>;
  startRun(sessionId: string, input?: RunStartInput): Promise<StartRunResult>;
};

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

const POLL_INTERVAL_MS = 1000;
const DEFAULT_WAIT_SECONDS = 50;
const STOP_STATUSES = new Set<ProductionRun["status"]>([
  "awaiting_approval",
  "cancelled",
  "done",
  "failed",
  "idle",
  "paused",
]);

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function isStop(status: ProductionRun["status"]): boolean {
  return STOP_STATUSES.has(status);
}

/** 启动自主执行并等待到下一个停点：薄封装 run.start + 有界轮询 getRunStatus。 */
export function registerWorkshopRunToNextStopTool(
  server: McpServer,
  orchestrator: RunNextStopOrchestrator,
  media?: WorkshopMediaExecutor,
): void {
  server.registerTool(
    "workshop_run_to_next_stop",
    {
      title: "启动 AI 执行并跑到下一个停点",
      description:
        "启动绑定项目的自主执行 run（与界面 run.start 同一份 run），再用有界轮询等到 awaiting_approval / done / failed / paused / cancelled 任一停点返回当前 run 与下一步动作。waitSeconds 默认 50、上限 60（单次 MCP 调用超时保护）；到点仍在跑会返回 pending=true，再次调用可继续等待。",
      inputSchema: {
        sessionId: z.string().min(1).describe("工坊会话 id"),
        episodeId: z
          .string()
          .min(1)
          .optional()
          .describe("可选：启动前把会话项目挂到这一集（成片归到集）"),
        approvalMode: z
          .enum(APPROVAL_MODES)
          .optional()
          .describe("审批粒度：auto 全自动 / stage 每阶段确认 / shot 逐镜确认；缺省沿用已存设置"),
        goal: z.string().max(500).optional().describe("本次执行目标"),
        imageWorkflowId: z.string().optional(),
        videoWorkflowId: z.string().optional(),
        autoReview: z.boolean().optional().describe("生图后是否自动评审并抽卡重出"),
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
        styleSlug: z.string().min(1).optional().describe("风格锚 slug"),
        skillSlug: z
          .string()
          .min(1)
          .optional()
          .describe("Skill 阶段策略 slug（提示词 / 负向词 / 阈值 / 张数）"),
        size: z
          .object({
            ratio: z.string().min(1).optional(),
            clarity: z.string().min(1).optional(),
            multiple: z.number().int().positive().optional(),
          })
          .optional()
          .describe("成片 / 逐镜画幅（比例 + 清晰度，缺省项按成片默认画幅补齐）"),
        fps: z.number().int().positive().optional().describe("成片 / 逐镜帧率"),
        ttsWorkflowId: z.string().optional().describe("逐镜对白 TTS 工作流 id（缺省回落项目默认）"),
        waitSeconds: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe("本次最多等待秒数，默认 50，上限 60"),
      },
    },
    async (args) => {
      const runInput: RunStartInput = {
        approvalMode: args.approvalMode,
        autoReview: args.autoReview,
        budgetCap: args.budgetCap,
        budgetUnit: args.budgetUnit,
        estimatedCost: args.estimatedCost,
        unitPrices:
          args.unitApiPerCall === undefined && args.unitGpuPerSecond === undefined
            ? undefined
            : {
                ...(args.unitApiPerCall === undefined ? {} : { apiPerCall: args.unitApiPerCall }),
                ...(args.unitGpuPerSecond === undefined
                  ? {}
                  : { gpuPerSecond: args.unitGpuPerSecond }),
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
      };
      const started = media
        ? await media.startRun({ ...runInput, sessionId: args.sessionId })
        : await orchestrator.startRun(args.sessionId, runInput);
      const deadline = Date.now() + (args.waitSeconds ?? DEFAULT_WAIT_SECONDS) * 1000;
      let status = await orchestrator.getRunStatus(args.sessionId);
      while (!isStop(status.run.status) && Date.now() < deadline) {
        if (started.engineKick === "unavailable") {
          break;
        }
        await sleep(POLL_INTERVAL_MS);
        status = await orchestrator.getRunStatus(args.sessionId);
      }
      const pending = !isStop(status.run.status);
      return json({
        ...status,
        outcome: status.run.status,
        pending,
        engineKick: started.engineKick,
        ...(pending
          ? {
              note:
                started.engineKick === "unavailable"
                  ? "当前宿主无法拉起执行引擎（stdio 直连时请连接应用内 MCP，或改用 CLI / 界面推进）"
                  : "尚未到下一个停点，可再次调用 workshop_run_to_next_stop 继续等待",
            }
          : {}),
      });
    },
  );
}
