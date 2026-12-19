import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

type WorkshopOrchestrator = {
  getRunStatus(sessionId: string): Promise<unknown>;
};

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

/** 只读：返回绑定项目的 run 状态（含 currentStep/source/liveActivity）与下一步动作。 */
export function registerWorkshopRunStatusTool(
  server: McpServer,
  orchestrator: WorkshopOrchestrator,
): void {
  server.registerTool(
    "workshop_get_run_status",
    {
      title: "查看 AI 执行状态",
      description:
        "只读：返回绑定项目 run 状态与下一步动作（含 currentStep/source/liveActivity/log）；未绑定项目返回 idle。liveActivity 表示 MCP 分阶段工具的实时活性。",
      inputSchema: { sessionId: z.string() },
    },
    async (args) => json(await orchestrator.getRunStatus(args.sessionId)),
  );
}
