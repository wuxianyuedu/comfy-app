import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { waitForRunStop, waitSecondsBudget, type RunStatusSource } from "./workshop-run-wait";
import { READ_ONLY_ANNOTATIONS } from "./mcp-tool-annotations";

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

/** 查看 run 状态（含 currentStep/source/liveActivity）与下一步动作；可带 wait 续等。 */
export function registerWorkshopRunStatusTool(
  server: McpServer,
  orchestrator: RunStatusSource,
): void {
  server.registerTool(
    "workshop_get_run_status",
    {
      title: "查看 AI 执行状态",
      description:
        "返回绑定项目 run 状态与下一步动作（含 currentStep/source/liveActivity/log）；未绑定项目返回 idle。liveActivity 表示 MCP 分阶段工具的实时活性。只读；传入 wait=true 或 waitSeconds（1–60，默认 50）可阻塞等待到下一停点，超时回 pending=true（不是失败，可再次调用续等）。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        wait: z.boolean().optional().describe("是否等待到下一停点或预算耗尽；缺省 false"),
        waitSeconds: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe("本次最多等待秒数（给了即视为等待；默认 50，上限 60）"),
      },
    },
    async (args): Promise<{ content: Array<{ text: string; type: "text" }> }> => {
      const waitSeconds = waitSecondsBudget(args.wait, args.waitSeconds);
      if (waitSeconds === 0) {
        return json(await orchestrator.getRunStatus(args.sessionId));
      }
      const waited = await waitForRunStop(orchestrator, args.sessionId, { waitSeconds });
      return json({
        ...waited.status,
        outcome: waited.status.run.status,
        pending: waited.pending,
        waitSeconds,
        ...(waited.pending
          ? { note: "尚未到下一个停点，可再次调用 workshop_get_run_status(wait=true) 续等" }
          : {}),
      });
    },
  );
}
