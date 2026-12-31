// ── Workshop MCP 服务端（工具定义，双 transport 共用）───────────
// buildWorkshopMcpServer() 返回已注册全部工坊工具的 McpServer，stdio 与
// HTTP(Streamable) 两种 transport 共用同一份工具定义；覆盖工坊全流程（会话 →
// 脚本 → 角色 → 分镜 → 生图 → 生视频），AI 客户端可按顺序调用指挥端到端创作。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCodeFilmTools } from "./codefilm-tools";
import {
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
} from "./mcp-tool-annotations";
import { installMcpToolErrorEnvelope } from "./mcp-tool-errors";
import { z } from "zod";

import { APP_VERSION } from "~/lib/app-version";
import {
  assertWorkshopSchemaWritable,
  buildSchemaAwareInstructions,
  readSchemaStatus,
  type SchemaSyncStatus,
} from "~/server/schema-status";

import { parseProjectType } from "~/lib/workshop/project-type";

import * as orchestrator from "~/server/workshop/orchestrator";
import {
  registerRunAnalysisTools,
  registerWorkshopComposeTool,
  SERVER_INSTRUCTIONS,
} from "./workshop-mcp-parts";
import { registerMediaTools } from "./workshop-media-tools";
import { registerTaskTools } from "./workshop-task-tools";
import { registerComfyWorkflowTool } from "./workshop-comfy-workflow-tool";
import { registerWorkshopRunToNextStopTool } from "./workshop-run-next-stop-tool";
import { registerWorkshopRunTool } from "./workshop-run-tool";
import { registerGetSessionTool } from "./workshop-session-tool";
import { registerSetWorkflowDefaultsTool } from "./workshop-workflow-defaults-tool";
import { registerWorkshopActivityTool } from "./workshop-activity-tool";
import { registerWorkshopPatchTools } from "./workshop-patch-tools";
import { registerReviewTools } from "./workshop-review-tools";
import { registerCheckConsistencyTool } from "./workshop-consistency-tool";
import { registerCatalogTools } from "./workshop-catalog-tools";
import { registerDiscoveryTools } from "./workshop-discovery-tools";
import { registerAudioTools } from "./workshop-audio-tools";
import type { WorkshopMediaExecutor } from "./media-executor";
import type { CodeFilmExecutor } from "./codefilm-executor";

export type WorkshopMcpServerOptions = {
  /** 注入后，代码成片执行面走应用内同一套服务端函数（逐镜渲染 / 状态 / 取消 / 成片）。 */
  codefilm?: CodeFilmExecutor;
  /** 注入后，生图/生视频/轮询/合成/取消/任务状态走应用任务系统；缺省则走原直投编排。 */
  media?: WorkshopMediaExecutor;
  /** 写内容工具（元信息 / 剧本 / 角色 / 分镜）的前置库结构守卫；缺省读本机 schema 状态。 */
  schemaGuard?: () => void | Promise<void>;
  /** initialize 的库结构状态来源；缺省读本机 schema-sync.json（测试可注入固定读数）。 */
  schemaStatus?: () => SchemaSyncStatus;
};

import {
  registerMetaTools,
  registerStoryboardWriteTool,
  registerWriteContentTools,
} from "./workshop-content-tools";

/** create_session 工具说明（放在函数外：buildWorkshopMcpServer 受函数增长棘轮约束）。 */
const CREATE_SESSION_DESCRIPTION =
  "创建工坊会话，返回 sessionId 与真实 projectId（proj_*，可直接喂给 agent:film --project）。" +
  "未传 projectId 时新建一对 project + production，并把 title / type / tone / logline 写入 production；" +
  "传入既有 projectId 时按 patch 语义只改显式给出的元信息字段；type 必须属于项目类型词表，否则报错。" +
  "可传 episodeId 直接把项目挂到某一集。同参重试 5 分钟内幂等，开新会话请换参数。";

/** 注册剩余工具（放在函数外：buildWorkshopMcpServer 受函数增长棘轮约束）。 */
function registerDefaultTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
  codefilm: CodeFilmExecutor | undefined,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  registerMediaTools(server, media);
  registerAudioTools(server, media);
  registerWorkshopComposeTool(server, media);
  registerComfyWorkflowTool(server, json);
  registerCodeFilmTools(server, codefilm);
}

/** 构造并注册全部工坊工具的 MCP server。 */
export function buildWorkshopMcpServer(opts: WorkshopMcpServerOptions = {}): McpServer {
  const media = opts.media;
  const codefilm = opts.codefilm;
  const schemaGuard =
    opts.schemaGuard ??
    (() => {
      assertWorkshopSchemaWritable();
    });
  const schemaStatus = (opts.schemaStatus ?? (() => readSchemaStatus()))();
  const server = new McpServer(
    { name: "comfy-workshop", version: APP_VERSION },
    { instructions: buildSchemaAwareInstructions(SERVER_INSTRUCTIONS, schemaStatus) },
  );
  installMcpToolErrorEnvelope(server);
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  server.registerTool(
    "workshop_create_session",
    {
      title: "创建工坊会话",
      description: CREATE_SESSION_DESCRIPTION,
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        title: z.string().optional().describe("项目标题"),
        type: z
          .string()
          .optional()
          .describe("项目类型：short_video/micro_film/animation/ad/comic/other（不在词表报错）"),
        tone: z.string().optional().describe("基调，如「温暖治愈」"),
        logline: z.string().optional().describe("一句话梗概"),
        idea: z.string().optional().describe("灵感 / 梗概，后续可由 LLM 扩写为剧本"),
        episodeId: z
          .string()
          .nullable()
          .optional()
          .describe(
            "可选：直接把会话项目挂到这一集（episodeId 取自 workshop_list_episodes 返回条目的 id），成片随项目归到集",
          ),
        userId: z
          .string()
          .nullable()
          .optional()
          .describe("可选：关联用户 id（AI 会话通常留空，缺省落本机最早创建的用户）"),
        projectId: z
          .string()
          .nullable()
          .optional()
          .describe(
            "可选：绑定界面侧既有项目（proj_*，来自 workshop_list_sessions / workshop_create_session 返回的 projectId）。缺省新建一个项目；" +
              "绑定后人与 AI 读写同一份 production（界面刷新即见 AI 的写入）",
          ),
      },
    },
    async (args) => {
      return json(
        await orchestrator.createSession({
          title: args.title,
          type: args.type === undefined ? undefined : parseProjectType(args.type),
          tone: args.tone,
          logline: args.logline,
          idea: args.idea,
          episodeId: args.episodeId,
          userId: args.userId,
          projectId: args.projectId,
        }),
      );
    },
  );

  server.registerTool(
    "workshop_list_sessions",
    {
      title: "列出工坊会话",
      description: "列出所有工坊会话（轻量摘要，不含大字段）。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {},
    },
    async () => json(await orchestrator.listSessions()),
  );

  registerGetSessionTool(server, json);
  registerSetWorkflowDefaultsTool(server, json);
  registerWorkshopActivityTool(server, json);

  server.registerTool(
    "workshop_delete_session",
    {
      title: "删除工坊会话",
      description:
        "删除一个工坊会话行（不可恢复）：该会话的剧本、角色卡、分镜与评审一并消失；但绑定项目仍留在项目列表，不删除项目、成片、任务与磁盘产物。" +
        "要连同绑定项目一起删（project / production / 绑定会话 / 成片 / 任务与磁盘产物）请用 workshop_delete_project。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => json({ deleted: await orchestrator.deleteSession(args.sessionId) }),
  );
  server.registerTool(
    "workshop_delete_project",
    {
      title: "删除工坊项目",
      description:
        "删除一个项目（projectId / proj_*）及其全部附属数据：project / production / 绑定该项目的工坊会话 / 成片 / 任务行与磁盘产物，不可恢复。" +
        "与 workshop_delete_session 的差别：后者只删会话行、项目仍留在列表；本工具删整个项目，没有任何可恢复副本。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        projectId: z
          .string()
          .min(1)
          .describe("项目 id（proj_*，来自 workshop_create_session 或项目列表）"),
        userId: z
          .string()
          .nullable()
          .optional()
          .describe(
            "可选：项目归属用户 id（缺省落本机最早创建的用户，与 workshop_create_session 同口径）",
          ),
      },
    },
    async (args) =>
      json({
        deleted: await orchestrator.deleteProject(args.projectId, args.userId),
        projectId: args.projectId,
      }),
  );
  registerMetaTools(server, json, schemaGuard);
  registerWriteContentTools(server, json, schemaGuard);

  if (media) {
    registerTaskTools(server, media);
  }
  registerRunAnalysisTools(server, json, schemaGuard);
  registerWorkshopRunToNextStopTool(server, orchestrator, media);
  registerWorkshopRunTool(server, orchestrator, media);
  registerStoryboardWriteTool(server, json, schemaGuard);
  registerWorkshopPatchTools(server, json, schemaGuard);
  registerDefaultTools(server, media, codefilm, json);
  registerReviewTools(server, media);
  registerCheckConsistencyTool(server, json);
  registerDiscoveryTools(server, media);
  registerCatalogTools(server, media);
  return server;
}
