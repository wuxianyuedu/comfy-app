// ── Workshop MCP 服务端（工具定义，双 transport 共用）───────────
// buildWorkshopMcpServer() 返回已注册全部工坊工具的 McpServer，stdio 与
// HTTP(Streamable) 两种 transport 共用同一份工具定义；覆盖工坊全流程（会话 →
// 脚本 → 角色 → 分镜 → 生图 → 生视频），AI 客户端可按顺序调用指挥端到端创作。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCodeFilmTools } from "./codefilm-tools";
import { z } from "zod";

import { APP_VERSION } from "~/lib/app-version";

import { characterListInputSchema, isProjectType, shotListInputSchema } from "~/lib/workshop/types";
import { storyboardFieldWarnings } from "~/lib/workshop/storyboard-field-warnings";
import { logger } from "~/lib/core/logger";
import { saveComfySettings } from "~/server/workshop/comfyui";
import * as orchestrator from "~/server/workshop/orchestrator";
import {
  registerMediaTools,
  registerRunAnalysisTools,
  registerTaskTools,
  SERVER_INSTRUCTIONS,
} from "./workshop-mcp-parts";
import type { WorkshopMediaExecutor } from "./media-executor";

export type WorkshopMcpServerOptions = {
  /** 注入后，生图/生视频/轮询/合成/取消/任务状态走应用任务系统；缺省则走原直投编排。 */
  media?: WorkshopMediaExecutor;
};

/** create_session 工具说明（放在函数外：buildWorkshopMcpServer 受函数增长棘轮约束）。 */
const CREATE_SESSION_DESCRIPTION =
  "创建工坊会话，返回 sessionId 与真实 projectId（proj_*，可直接喂给 agent:film --project）。" +
  "未传 projectId 时新建一对 project + production；同参重试 5 分钟内幂等，开新会话请换参数。";

/** 构造并注册全部工坊工具的 MCP server。 */
export function buildWorkshopMcpServer(opts: WorkshopMcpServerOptions = {}): McpServer {
  const media = opts.media;
  const server = new McpServer(
    { name: "comfy-workshop", version: APP_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  server.registerTool(
    "workshop_create_session",
    {
      title: "创建工坊会话",
      description: CREATE_SESSION_DESCRIPTION,
      inputSchema: {
        title: z.string().optional().describe("项目标题"),
        type: z
          .string()
          .optional()
          .describe("项目类型：short_video/micro_film/animation/ad/comic/other"),
        tone: z.string().optional().describe("基调，如「温暖治愈」"),
        logline: z.string().optional().describe("一句话梗概"),
        idea: z.string().optional().describe("灵感 / 梗概，后续可由 LLM 扩写为剧本"),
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
            "可选：绑定界面侧既有项目（proj_*，来自界面项目列表）。缺省新建一个项目；" +
              "绑定后人与 AI 读写同一份 production（界面刷新即见 AI 的写入）",
          ),
      },
    },
    async (args) => {
      return json(
        await orchestrator.createSession({
          title: args.title,
          type: args.type,
          tone: args.tone,
          logline: args.logline,
          idea: args.idea,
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
      inputSchema: {},
    },
    async () => json(await orchestrator.listSessions()),
  );

  server.registerTool(
    "workshop_get_session",
    {
      title: "获取会话完整状态",
      description: "返回某会话的完整流水线状态（idea / 剧本 / 场景 / 角色 / 分镜 / 阶段）。",
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => {
      const state = await orchestrator.getSession(args.sessionId);
      if (!state) {
        throw new Error(`工坊会话不存在：${args.sessionId}`);
      }
      return json(state);
    },
  );

  server.registerTool(
    "workshop_delete_session",
    {
      title: "删除工坊会话",
      description: "删除一个工坊会话。",
      inputSchema: { sessionId: z.string().describe("会话 id") },
    },
    async (args) => json({ deleted: await orchestrator.deleteSession(args.sessionId) }),
  );

  server.registerTool(
    "workshop_set_meta",
    {
      title: "设置会话元信息",
      description: "更新标题 / 类型 / 基调 / 梗概。",
      inputSchema: {
        sessionId: z.string(),
        title: z.string().optional(),
        type: z.string().optional(),
        tone: z.string().optional(),
        logline: z.string().optional(),
      },
    },
    async (args) =>
      json(
        await orchestrator.setMeta(args.sessionId, {
          title: args.title,
          // type 入参是外来字符串：不在词表按「未给」回落（setMeta 的 patch 语义）。
          type: isProjectType(args.type) ? args.type : undefined,
          tone: args.tone,
          logline: args.logline,
        }),
      ),
  );

  server.registerTool(
    "workshop_set_idea",
    {
      title: "设置灵感",
      description: "写入 / 覆盖灵感文本（后续用于 generate_script）。",
      inputSchema: {
        sessionId: z.string(),
        idea: z.string().describe("灵感 / 梗概"),
      },
    },
    async (args) => json(await orchestrator.setIdea(args.sessionId, args.idea)),
  );

  server.registerTool(
    "workshop_generate_script",
    {
      title: "生成剧本",
      description:
        "调用 LLM 把 idea 扩写为 Markdown 剧本，并解析出场景列表。已有剧本时默认直接返回既有剧本，force=true 才重新生成。",
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有剧本时是否强制重新生成，默认 false"),
      },
    },
    async (args) => json(await orchestrator.generateScript(args.sessionId, args.force ?? false)),
  );

  server.registerTool(
    "workshop_set_script",
    {
      title: "写入剧本",
      description: "直接写入剧本 Markdown（可选同步解析场景）。",
      inputSchema: {
        sessionId: z.string(),
        markdown: z.string().describe("剧本 Markdown"),
        parse: z.boolean().optional().describe("是否同步解析场景，默认 true"),
      },
    },
    async (args) =>
      json(await orchestrator.setScript(args.sessionId, args.markdown, args.parse ?? true)),
  );

  server.registerTool(
    "workshop_extract_characters",
    {
      title: "提取角色卡",
      description:
        "调用 LLM 从剧本提取角色卡，重名跳过并自动重算提示词。已有角色卡时默认直接返回，force=true 才重新提取。",
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有角色卡时是否强制重新提取，默认 false"),
      },
    },
    async (args) => json(await orchestrator.extractCharacters(args.sessionId, args.force ?? false)),
  );

  server.registerTool(
    "workshop_set_characters",
    {
      title: "写入角色卡",
      description: "直接写入角色卡数组（自动重算 positive/negative 提示词）。",
      inputSchema: {
        sessionId: z.string(),
        characters: characterListInputSchema.describe(
          "Character 数组（整幅覆盖该会话的角色卡；positive/negative 提示词由服务端按字段重算，传了也不信）",
        ),
      },
    },
    async (args) => json(await orchestrator.setCharacters(args.sessionId, args.characters)),
  );

  server.registerTool(
    "workshop_build_storyboard",
    {
      title: "拆分分镜",
      description:
        "调用 LLM 把剧本拆为镜头序列，自动匹配场景与角色并重算提示词。已有分镜时默认直接返回，force=true 才重新拆分。",
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有分镜时是否强制重新拆分，默认 false"),
      },
    },
    async (args) => json(await orchestrator.buildStoryboard(args.sessionId, args.force ?? false)),
  );

  if (media) {
    registerTaskTools(server, media);
  }
  registerRunAnalysisTools(server, json);
  server.registerTool(
    "workshop_set_storyboard",
    {
      title: "写入分镜",
      description:
        "直接写入镜头数组（自动重算 prompt/negativePrompt）。高级字段：referenceRoles 逐槽职责（identity/texture/background/wardrobe/prop）；segments 选段（start/end/purpose，成片取第一段）；anchors 五锚（light/wardrobe/timeOfDay/geography/ambience，须逐字复制）；coverageFromShotId + coveragePreset 机位覆盖；screenDirection / axisSide 轴线约束。字段不自洽会记 warn 但不阻断写入。",
      inputSchema: {
        sessionId: z.string(),
        shots: shotListInputSchema.describe(
          "Shot 数组（整幅覆盖分镜；prompt/negativePrompt 由服务端按场景与角色重算）",
        ),
      },
    },
    async (args) => {
      /* 联动校验只提示不阻断（ISSUE #5333）：形状合法但字段之间不自洽时记可读 warn。 */
      const warnings = storyboardFieldWarnings(args.shots);
      if (warnings.length > 0) {
        logger.warn(`workshop_set_storyboard 字段联动提示：${warnings.join("；")}`);
      }
      return json(await orchestrator.setStoryboard(args.sessionId, args.shots));
    },
  );

  registerMediaTools(server, media);
  server.registerTool(
    "workshop_set_comfy_workflow",
    {
      title: "配置 ComfyUI 工作流",
      description:
        "保存 ComfyUI 通道配置：默认 SDXL txt2img 之外的自定义图（ComfyUI API 格式，支持 {{prompt}}/{{negative}}/{{image}} 占位）、i2v 视频图与口型工作流。视频通道必须有 videoWorkflow 才能用；口型通道还需 lipSyncWorkflow（含 {{audio}}）。",
      inputSchema: {
        checkpoint: z
          .string()
          .optional()
          .describe("默认 txt2img 使用的模型文件名，如 sd_xl_base_1.0.safetensors"),
        imageWorkflow: z
          .unknown()
          .optional()
          .describe("自定义生图工作流（ComfyUI API 格式图，含 {{prompt}}/{{negative}}）"),
        videoWorkflow: z
          .unknown()
          .optional()
          .describe("自定义图生视频工作流（含 {{prompt}}/{{negative}}/{{image}}）"),
        lipSyncWorkflow: z
          .unknown()
          .optional()
          .describe(
            "口型同步工作流（ISSUE #6262；含 {{prompt}}/{{image}}/{{audio}} 占位）：镜头有对白音轨时优先用它驱动嘴部运动",
          ),
      },
    },
    async (args) =>
      json(
        await saveComfySettings({
          checkpoint: args.checkpoint,
          imageWorkflow: args.imageWorkflow,
          videoWorkflow: args.videoWorkflow,
          lipSyncWorkflow: args.lipSyncWorkflow,
        }),
      ),
  );

  registerCodeFilmTools(server);
  return server;
}
