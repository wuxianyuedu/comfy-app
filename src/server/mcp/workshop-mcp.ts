// ── Workshop MCP 服务端（工具定义，双 transport 共用）───────────
// buildWorkshopMcpServer() 返回已注册全部工坊工具的 McpServer，stdio 与
// HTTP(Streamable) 两种 transport 共用同一份工具定义；覆盖工坊全流程（会话 →
// 脚本 → 角色 → 分镜 → 生图 → 生视频），AI 客户端可按顺序调用指挥端到端创作。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCodeFilmTools } from "./codefilm-tools";
import {
  DESTRUCTIVE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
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
import { characterListInputSchema, shotListInputSchema } from "~/lib/workshop/write-input";

import { logger } from "~/lib/core/logger";
import * as orchestrator from "~/server/workshop/orchestrator";
import { fieldWarningsOfShots, storyboardWriteQuality } from "./workshop-storyboard-gate";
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

type TextToolResult = { content: Array<{ text: string; type: "text" }> };

/** 写内容工具统一前置守卫：未就绪时抛出可行动错误，MCP SDK 会转成 isError 结果。 */
function withSchemaWriteGuard<Args>(
  schemaGuard: () => void | Promise<void>,
  handler: (args: Args) => Promise<TextToolResult>,
): (args: Args) => Promise<TextToolResult> {
  return async (args) => {
    await schemaGuard();
    return handler(args);
  };
}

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

/** 注册会话元信息工具（放在函数外：buildWorkshopMcpServer 受函数增长棘轮约束）。 */
function registerMetaTools(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_set_meta",
    {
      title: "设置会话元信息",
      description:
        "更新标题 / 类型 / 基调 / 梗概 / 视觉圣经（visualBible）/ 额外负面清单（negativeExtra）。写视觉圣经会重算角色与镜头提示词；项目已挂集时同步落一份系列级风格资产。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        title: z.string().optional(),
        type: z
          .string()
          .optional()
          .describe("项目类型：short_video/micro_film/animation/ad/comic/other（不在词表报错）"),
        tone: z.string().optional(),
        logline: z.string().optional(),
        visualBible: z.string().max(8000).optional().describe("跨镜头统一的视觉圣经"),
        negativeExtra: z.string().max(4000).optional().describe("跨镜头统一的额外负面提示词"),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(
        await orchestrator.setMeta(args.sessionId, {
          title: args.title,
          type: args.type === undefined ? undefined : parseProjectType(args.type),
          tone: args.tone,
          logline: args.logline,
          visualBible: args.visualBible,
          negativeExtra: args.negativeExtra,
        }),
      ),
    ),
  );
}

function registerWriteContentTools(
  server: McpServer,
  json: (value: unknown) => TextToolResult,
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_set_idea",
    {
      title: "设置灵感",
      description: "写入 / 覆盖灵感文本（后续用于 generate_script）。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        idea: z.string().describe("灵感 / 梗概"),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(await orchestrator.setIdea(args.sessionId, args.idea)),
    ),
  );

  server.registerTool(
    "workshop_generate_script",
    {
      title: "生成剧本",
      description:
        "调用 LLM 把 idea 扩写为 Markdown 剧本，并解析出场景列表。已有剧本时默认直接返回既有剧本；force=true 会用新生成结果覆盖现有剧本正文与场景（原剧本不保留、会消耗 LLM 调用；不删除绑定项目）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有剧本时是否强制重新生成，默认 false"),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(await orchestrator.generateScript(args.sessionId, args.force ?? false)),
    ),
  );

  server.registerTool(
    "workshop_set_script",
    {
      title: "写入剧本",
      description:
        "直接写入剧本 Markdown（可选同步解析场景）。会整幅覆盖当前剧本正文（原正文不保留），parse=true 时同步重建场景列表；不删除绑定项目与已有分镜。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        markdown: z.string().describe("剧本 Markdown"),
        parse: z.boolean().optional().describe("是否同步解析场景，默认 true"),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(await orchestrator.setScript(args.sessionId, args.markdown, args.parse ?? true)),
    ),
  );

  server.registerTool(
    "workshop_extract_characters",
    {
      title: "提取角色卡",
      description:
        "调用 LLM 从剧本提取角色卡，重名跳过并自动重算提示词。已有角色卡时默认直接返回；force=true 会重新调用 LLM 提取并合并进现有角色卡、重算提示词（可能改变已有角色卡内容；不删除绑定项目）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有角色卡时是否强制重新提取，默认 false"),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(await orchestrator.extractCharacters(args.sessionId, args.force ?? false)),
    ),
  );

  server.registerTool(
    "workshop_set_characters",
    {
      title: "写入角色卡",
      description:
        "整幅覆盖该会话的角色卡列表：被省略的角色卡会从角色卡列表中移除（原创作内容不保留），并自动重算 positive/negative 提示词；不删除绑定项目与磁盘产物。" +
        "写面剥离服务端产出字段：portraitUrl / performanceUrl / threeViewUrl / review / rev 等不可写，给已有 id = 覆盖该角色时会按旧数组回填其定妆照 / 表演参考 / 三视图 / 评审 / 裁决（不会抹掉）；portraits 可显式写入候选参考图数组，省略时同样保留旧值；省略 id = 服务端分配唯一 char_ 前缀 id。重复角色 id 写入前校验拒绝（VALIDATION）。" +
        '每项 id 可省略（不要自编 id，复用旧 id 会让参考图与评审张冠李戴）；只想改单个角色请用 workshop_patch_character。最小可用示例：{"sessionId":"<id>","characters":[{"name":"炼","appearance":"黑发少年","costume":"黑色风衣"}]}。',
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        characters: characterListInputSchema.describe(
          "Character 数组（整幅覆盖该会话的角色卡；每项 id 可省略，省略 = 服务端新建并分配唯一 id，给已有 id = 覆盖该角色；positive/negative 提示词由服务端按字段重算，传了也不信）",
        ),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) =>
      json(await orchestrator.setCharacters(args.sessionId, args.characters)),
    ),
  );

  server.registerTool(
    "workshop_build_storyboard",
    {
      title: "拆分分镜",
      description:
        "调用 LLM 把剧本拆为镜头序列，自动匹配场景与角色并重算提示词。已有分镜时默认直接返回，force=true 才重新拆分并整幅覆盖现有分镜（原镜头 id、图片/视频产物与评审不再被引用，不保留；不删除绑定项目）。回包带 quality: { blocking, warnings }（与自主 run 同一口径的分镜质量判据与字段不自洽提示）。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        force: z.boolean().optional().describe("已有分镜时是否强制重新拆分，默认 false"),
      },
    },
    withSchemaWriteGuard(schemaGuard, async (args) => {
      const built = await orchestrator.buildStoryboard(args.sessionId, args.force ?? false);
      // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- 必须先等分镜落库，再回读会话状态算质量
      const session = await orchestrator.getSession(args.sessionId);
      const shots = Array.isArray(built.shots) ? built.shots : [];
      const quality = storyboardWriteQuality(session, shots);
      return json({ ...built, quality });
    }),
  );
}

function registerStoryboardWriteTool(
  server: McpServer,
  json: (value: unknown) => TextToolResult,
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_set_storyboard",
    {
      title: "写入分镜",
      description:
        "整幅覆盖现有分镜列表：被省略的镜头会从分镜列表中移除（原创作内容不保留），不删除绑定项目与磁盘产物；同 id 既有镜头按旧数组回填图片 / 视频片段 / 评审 / 审批 / 重试账 / 任务号（不会抹掉）。" +
        "写面只接受创作字段，服务端产出字段（status / taskId / imageUrl / audioUrl / approved / review / videoQC / previewUrl / clipStatus / clipUrl / videoVia / lipSyncNotice / reworkHistory / clipTaskId 等）不可写。" +
        "prompt 默认由服务端按场景与角色重算，显式带 promptOverridden:true 且给出非空 prompt 时保留该覆盖值，negativePrompt 仍重算。" +
        "写入前校验重复 id / 重复 index / 悬空 characterIds 或 sceneId，不通过回 VALIDATION 错误且不写入；其余质量判据与字段不自洽提示随回包 quality: { blocking, warnings } 返回（不阻断写入）。" +
        "高级字段：referenceRoles 逐槽职责（identity/texture/background/wardrobe/prop/performance）；segments 选段（start/end/purpose，成片取第一段）；anchors 五锚（light/wardrobe/timeOfDay/geography/ambience，须逐字复制）；coverageFromShotId + coveragePreset 机位覆盖；screenDirection / axisSide 轴线约束。" +
        '每镜 id / index 均可省略：id 省略 = 服务端分配唯一 shot_ 前缀 id（不要自编 id，复用旧 id 会让参考图与评审张冠李戴）；index 省略 = 按数组顺序补 1..N；给已有 id = 覆盖该镜头。只想改单个镜头请用 workshop_patch_shot。最小可用示例：{"sessionId":"<id>","shots":[{"sceneHeading":"场景1 · 清晨的咖啡馆","shotType":"wide","description":"镜头描述"}]}。',
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        shots: shotListInputSchema.describe(
          "Shot 数组（整幅覆盖分镜；每镜 id 可省略：省略 = 服务端新建并分配唯一 id，给已有 id = 覆盖该镜头；index 可省略，按数组顺序自动补 1..N；prompt 默认由服务端按场景与角色重算，带 promptOverridden:true 时保留传入的 prompt）",
        ),
      },
    },
    async (args) => {
      /* 联动校验只提示不阻断：形状合法但字段之间不自洽时记可读 warn，并随回包返回。 */
      const fieldWarnings = fieldWarningsOfShots(args.shots);
      if (fieldWarnings.length > 0) {
        logger.warn(`workshop_set_storyboard 字段联动提示：${fieldWarnings.join("；")}`);
      }
      await schemaGuard();
      const saved = await orchestrator.setStoryboard(args.sessionId, args.shots);
      // oxlint-disable-next-line react-doctor/server-sequential-independent-await -- 必须先等分镜落库，再回读会话状态算质量
      const session = await orchestrator.getSession(args.sessionId);
      const quality = storyboardWriteQuality(session, args.shots, fieldWarnings);
      return json({ shots: saved, quality });
    },
  );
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
