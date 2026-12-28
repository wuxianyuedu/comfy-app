/* sequential-await: 停点轮询必须逐轮等状态读数，轮内没有可并行的动作 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { RunStartInput } from "~/lib/production/run-control";
import type { StartRunResult, WorkshopMediaExecutor } from "./media-executor";
import { runStartInputOf, runStartInputShape } from "./workshop-run-input";
import { waitForRunStop, type RunStatusSource } from "./workshop-run-wait";
import { DESTRUCTIVE_ANNOTATIONS } from "./mcp-tool-annotations";

export type RunNextStopOrchestrator = RunStatusSource & {
  startRun(sessionId: string, input?: RunStartInput): Promise<StartRunResult>;
};

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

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
        "启动绑定项目的自主执行 run（与界面 run.start 同一份 run），再用有界轮询等到 awaiting_approval / done / failed / paused / cancelled 任一停点返回当前 run 与下一步动作。waitSeconds 默认 50、上限 60（单次 MCP 调用超时保护）；到点仍在跑会返回 pending=true，再次调用可继续等待。destructive：启动执行会消耗预算并自动生成 / 覆盖项目内产物（旧产物可能不再被采用），不删除绑定项目。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().min(1).describe("工坊会话 id"),
        ...runStartInputShape,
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
      const runInput = runStartInputOf(args);
      const started = media
        ? await media.startRun({ ...runInput, sessionId: args.sessionId })
        : await orchestrator.startRun(args.sessionId, runInput);
      const waited = await waitForRunStop(orchestrator, args.sessionId, {
        engineKick: started.engineKick,
        waitSeconds: args.waitSeconds ?? 50,
      });
      return json({
        ...waited.status,
        outcome: waited.status.run.status,
        pending: waited.pending,
        engineKick: started.engineKick,
        ...(waited.pending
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
