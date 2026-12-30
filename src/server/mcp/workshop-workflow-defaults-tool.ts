import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { EMPTY_WORKFLOW_DEFAULTS, mergeWorkflowDefaults } from "~/lib/production/workflow-defaults";
import {
  matchesWorkflowCatalogKind,
  type WorkflowCatalogKind,
} from "~/lib/workflow/workflow-catalog";
import { workflowTemplate } from "~/server/db/schema";
import * as orchestrator from "~/server/workshop/orchestrator";
import { workshopDb } from "~/server/workshop/db";
import {
  getProjectOwnerByProjectId,
  readProjectWorkflowDefaultsByProjectId,
  upsertProjectWorkflowDefaultsByProjectId,
} from "~/server/workshop/production-bridge";

import { WRITE_IDEMPOTENT_ANNOTATIONS } from "./mcp-tool-annotations";

const DEFAULT_FIELDS = [
  ["imageWorkflowId", "image"],
  ["videoWorkflowId", "video"],
  ["lipSyncWorkflowId", "lipsync"],
  ["ttsWorkflowId", "tts"],
] as const satisfies ReadonlyArray<readonly [string, WorkflowCatalogKind]>;

type DefaultField = (typeof DEFAULT_FIELDS)[number][0];

function emptyToUndefined(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  return trimmed === "" ? "" : trimmed;
}

export function registerSetWorkflowDefaultsTool(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  server.registerTool(
    "workshop_set_workflow_defaults",
    {
      title: "设置项目默认工作流",
      description:
        "设置当前会话绑定项目的默认工作流（图 / 视频 / 对口型 / TTS）。" +
        "传入的 workflowId 必须存在于工作流库、属于当前用户、且类型匹配；空字符串表示清空该槽位。" +
        "与 tRPC project.setWorkflowDefaults 同一落点（production.workflowDefaults）。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().min(1).describe("会话 id（用于定位绑定项目）"),
        imageWorkflowId: z.string().max(100).optional().describe("图像工作流 id（空字符串清空）"),
        videoWorkflowId: z.string().max(100).optional().describe("视频工作流 id（空字符串清空）"),
        lipSyncWorkflowId: z
          .string()
          .max(100)
          .optional()
          .describe("对口型工作流 id（空字符串清空）"),
        ttsWorkflowId: z.string().max(100).optional().describe("TTS 工作流 id（空字符串清空）"),
      },
    },
    async (args) => {
      const state = await orchestrator.getSession(args.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${args.sessionId}`);
      }
      const projectId = state.projectId;
      if (!projectId) {
        throw new Error(
          `会话 ${args.sessionId} 未绑定项目（projectId 为空），无法设置项目默认工作流；请先把会话绑定到项目`,
        );
      }

      const proj = await getProjectOwnerByProjectId(projectId);
      if (!proj) {
        throw new Error(`项目不存在：${projectId}`);
      }

      const patch: Partial<Record<DefaultField, string>> = {};
      for (const [field] of DEFAULT_FIELDS) {
        const value = emptyToUndefined(args[field]);
        if (value !== undefined) {
          patch[field] = value;
        }
      }

      for (const [field, kind] of DEFAULT_FIELDS) {
        const workflowId = patch[field];
        if (workflowId === undefined || workflowId === "") continue;
        const rows = await workshopDb
          .select()
          .from(workflowTemplate)
          .where(and(eq(workflowTemplate.id, workflowId), eq(workflowTemplate.userId, proj.userId)))
          .limit(1);
        const row = rows[0];
        if (!row) {
          throw new Error(
            `工作流不存在或无权使用：${field}=${workflowId}（请用 workshop_list_workflows 确认 id）`,
          );
        }
        if (!matchesWorkflowCatalogKind(row, kind)) {
          throw new Error(
            `工作流类型不匹配：${field}=${workflowId}（${row.name}）不是 ${kind} 工作流`,
          );
        }
      }

      const current = await readProjectWorkflowDefaultsByProjectId(projectId);
      const defaults = mergeWorkflowDefaults(current, patch);
      await upsertProjectWorkflowDefaultsByProjectId({
        defaults,
        projectId,
        projectName: proj.name,
        userId: proj.userId,
      });
      return json({ projectId, defaults });
    },
  );
}
