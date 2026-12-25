import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import type { RunControlVerb } from "~/lib/production/run-control";

export type WorkshopRunController = {
  controlRun(
    sessionId: string,
    verb: RunControlVerb,
    opts?: { appendBudget?: number },
  ): Promise<unknown>;
};

const json = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }],
});

const VERBS: ReadonlyArray<{
  description: string;
  title: string;
  verb: RunControlVerb;
}> = [
  {
    description:
      "暂停绑定项目的自主执行 run（running / awaiting_approval → paused）。写回与界面操纵台同一份 production.run 列，界面刷新即见。",
    title: "暂停 AI 执行",
    verb: "pause",
  },
  {
    description:
      "从 paused 恢复绑定项目的自主执行 run（paused → running）。应用内宿主会拉起执行引擎；stdio 宿主返回 engineKick=unavailable，改用 pnpm agent:film --resume 或界面推进。",
    title: "继续 AI 执行",
    verb: "resume",
  },
  {
    description:
      "对等待中的审批停点点头放行（awaiting_approval → running）。应用内宿主会拉起执行引擎继续推进；stdio 宿主返回 engineKick=unavailable，改用 pnpm agent:film --approve 或界面点头。",
    title: "批准 AI 执行停点",
    verb: "approve",
  },
  {
    description:
      "取消绑定项目的自主执行 run（终态幂等：done / failed / cancelled 原样回显）。写回与界面同一份 run。",
    title: "取消 AI 执行",
    verb: "cancel",
  },
];

/** 控制：run 的 pause / resume / approve / cancel 四动词（写回与界面同一份 run）。 */
export function registerWorkshopRunControlTool(
  server: McpServer,
  controller: WorkshopRunController,
): void {
  for (const item of VERBS) {
    server.registerTool(
      `workshop_run_${item.verb}`,
      {
        title: item.title,
        description: item.description,
        inputSchema: {
          sessionId: z.string(),
          appendBudget: z
            .number()
            .positive()
            .optional()
            .describe("approve 时追加的预算额度（单位同 run.spend.unit）；仅预算超限停点使用"),
        },
      },
      async (args) =>
        json(
          await controller.controlRun(
            args.sessionId,
            item.verb,
            args.appendBudget === undefined ? undefined : { appendBudget: args.appendBudget },
          ),
        ),
    );
  }
}
