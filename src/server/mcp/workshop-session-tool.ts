import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  EMPTY_WORKFLOW_DEFAULTS,
  normalizeProjectWorkflowDefaults,
} from "~/lib/production/workflow-defaults";
import { productionRepository, projectRepository } from "~/lib/core/repository";
import * as orchestrator from "~/server/workshop/orchestrator";
import { READ_ONLY_ANNOTATIONS } from "./mcp-tool-annotations";
import {
  DEFAULT_SHOT_LIMIT,
  MAX_SHOT_LIMIT,
  SESSION_INCLUDES,
  projectWorkshopSession,
} from "./workshop-session-projection";

export function registerGetSessionTool(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  server.registerTool(
    "workshop_get_session",
    {
      title: "获取会话状态（按需投影）",
      description:
        "按 include 投影返回会话状态：默认只回镜头摘要（id / 序号 / 状态 / 有无图 / 有无片 / 有无音轨 / 评审结论，以及 description / sceneHeading / sceneId / shotType / cameraMove / dialogue / duration / characterIds / promptOverridden / motion / transition / lipSync / actionBeat / dialogueTiming / soundMood / notes / cameraFocalLength 等创作字段），剧本、角色、场景按需取；镜头支持 shotOffset/shotLimit 分页，shotDetail=full 才回完整镜头（含提示词与服务端状态）。回包还带 workflowDefaults（项目默认图/视频/对口型/TTS 工作流 id，空字符串表示未设置）。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().describe("会话 id"),
        include: z
          .array(z.enum(SESSION_INCLUDES))
          .optional()
          .describe('要包含的集合：script / characters / scenes / shots；缺省 ["shots"]'),
        shotDetail: z
          .enum(["summary", "full"])
          .optional()
          .describe("镜头详情级别：summary 摘要（默认）/ full 完整镜头"),
        shotOffset: z.number().int().min(0).optional().describe("镜头分页偏移，默认 0"),
        shotLimit: z
          .number()
          .int()
          .min(1)
          .max(MAX_SHOT_LIMIT)
          .optional()
          .describe(`镜头分页大小，默认 ${DEFAULT_SHOT_LIMIT}，上限 ${MAX_SHOT_LIMIT}`),
        offset: z.number().int().min(0).optional().describe("shotOffset 的别名"),
        limit: z.number().int().min(1).max(MAX_SHOT_LIMIT).optional().describe("shotLimit 的别名"),
      },
    },
    async (args) => {
      const state = await orchestrator.getSession(args.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${args.sessionId}`);
      }
      const updatedAt = (state as { updatedAt?: unknown }).updatedAt;
      const projected = projectWorkshopSession(state, {
        include: args.include ?? ["shots"],
        shotDetail: args.shotDetail ?? "summary",
        shotOffset: args.shotOffset ?? args.offset ?? 0,
        shotLimit: args.shotLimit ?? args.limit ?? DEFAULT_SHOT_LIMIT,
      });
      let workflowDefaults = { ...EMPTY_WORKFLOW_DEFAULTS };
      if (projected.projectId) {
        const project = await projectRepository.findById(projected.projectId);
        if (project) {
          const row = await productionRepository.getForUser(project.userId, projected.projectId);
          workflowDefaults = row
            ? normalizeProjectWorkflowDefaults(row.workflowDefaults)
            : { ...EMPTY_WORKFLOW_DEFAULTS };
        }
      }
      return json({
        sessionId: args.sessionId,
        ...(typeof updatedAt === "string" ? { updatedAt } : {}),
        ...projected,
        workflowDefaults,
      });
    },
  );
}
