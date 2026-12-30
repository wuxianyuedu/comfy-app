import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as orchestrator from "~/server/workshop/orchestrator";
import { READ_ONLY_ANNOTATIONS } from "./mcp-tool-annotations";

/** 读取工坊项目的变更活动流与在场读数（只读）。 */
export function registerWorkshopActivityTool(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  server.registerTool(
    "workshop_get_activity",
    {
      title: "读取变更活动流与在场读数",
      description:
        "只读：按时间倒序返回该工坊项目的变更活动流（来自 auditLog）：每条含 at / actor / action / objectType / objectId / summary / changes（before/after 已压成「改了哪项、从什么到什么」的摘要，不返回整包 JSON）。可用 sessionId 或 projectId 指定项目；since / before 支持 ISO 时间或毫秒时间戳，before 作为分页游标；actor 过滤指定写者。回包还带 activeActors：近 windowMinutes（默认 10）分钟有动作的 actor 与最后活动时间，用于判断同伴是否刚动过手。不写库。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().optional().describe("会话 id（与 projectId 二选一）"),
        projectId: z.string().optional().describe("项目 id（与 sessionId 二选一）"),
        since: z
          .union([z.string(), z.number()])
          .optional()
          .describe("只返回该时间之后的活动（ISO 时间或毫秒时间戳）"),
        before: z
          .union([z.string(), z.number()])
          .optional()
          .describe("分页游标：只返回该时间之前的活动（取上一页末尾条目的 at）"),
        limit: z.number().int().min(1).max(100).optional().describe("返回条数，默认 20，上限 100"),
        actor: z.string().optional().describe("只返回该 actor 的活动"),
        windowMinutes: z
          .number()
          .int()
          .min(1)
          .max(1440)
          .optional()
          .describe("在场读数窗口（分钟），默认 10"),
      },
    },
    async (args) => json(await orchestrator.getWorkshopActivity(args)),
  );
}
