import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import { WORKFLOW_CATALOG_KINDS } from "~/lib/workflow/workflow-catalog";
import { READ_ONLY_ANNOTATIONS } from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";

function requireDiscoveryMethod<K extends keyof WorkshopMediaExecutor>(
  media: WorkshopMediaExecutor | undefined,
  key: K,
): NonNullable<WorkshopMediaExecutor[K]> {
  if (!media) {
    throw new Error("目录工具需要应用媒体执行器（请通过带执行器的 MCP 入口调用）");
  }
  const fn = media[key];
  if (typeof fn !== "function") {
    throw new Error(`应用媒体执行器未实现 ${String(key)}（请升级应用或使用应用内 MCP 入口）`);
  }
  return fn;
}

/** 工坊目录发现面：工作流目录与风格 / 技能 slug 目录（必填 id 的候选来源）。 */
export function registerDiscoveryTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });

  server.registerTool(
    "workshop_list_workflows",
    {
      title: "列出工作流目录",
      description:
        "列出当前用户启用且属于某类的工作流目录（含内置工作流），返回 id / name / model（主模型）/ models / referenceSlots（参考口数）/ taskType / modes / defaultMode。所有要求传 workflowId / imageWorkflowId / videoWorkflowId / ttsWorkflowId 的参数都从这里选对应 kind 的 id：image 图类 / video 视频类 / tts 配音 / lipsync 口型（视频类且模板含 {{audio}} 占位）。目录读取失败会如实报错。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        kind: z
          .enum(WORKFLOW_CATALOG_KINDS)
          .describe("目录类别：image 图类 / video 视频类 / tts 配音 / lipsync 口型"),
        sessionId: z.string().optional().describe("可选：按该会话所属用户读取工作流目录"),
      },
    },
    async (args) => json(await requireDiscoveryMethod(media, "listWorkflows")(args)),
  );

  server.registerTool(
    "workshop_list_skills",
    {
      title: "列出风格 / 技能目录",
      description:
        "列出可用的风格与技能 slug 目录（风格与技能共用同一份 skill slug）：返回 slug / name / description / category / tags / recommendedModel。所有要求传 styleSlug / skillSlug 的参数都从这里选 slug。目录读取失败会如实报错。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        category: z
          .string()
          .optional()
          .describe("可选：按分类过滤（如 style / video / photo / comic / design）"),
        q: z.string().optional().describe("可选：关键词过滤（名称 / 描述 / 标签）"),
      },
    },
    async (args) => json(await requireDiscoveryMethod(media, "listSkills")(args)),
  );
}
