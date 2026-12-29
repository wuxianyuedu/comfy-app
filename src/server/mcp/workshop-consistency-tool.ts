import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { checkSessionConsistency } from "~/server/workshop/consistency-check";
import { READ_ONLY_ANNOTATIONS } from "./mcp-tool-annotations";

/** 只读一致性读数查询：让 AI 自己问「这一集的一致性读数是多少」。 */
export function registerCheckConsistencyTool(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  server.registerTool(
    "workshop_check_consistency",
    {
      title: "检查会话一致性",
      description:
        "只读：按会话绑定项目核对硬一致性门禁与提示词合规，返回逐镜色板直方图命中、圣经锚点检查、返修队列与 promptLint 问题。没有人脸/道具/画风评测器的维度显式标「未实现」，缺图或解码失败标「没量到」，两者都不冒充通过。不写库、不起生成。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => json(await checkSessionConsistency(args.sessionId)),
  );
}
