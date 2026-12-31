import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
  WRITE_ANNOTATIONS,
  WRITE_IDEMPOTENT_ANNOTATIONS,
} from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";

const CATEGORY_KEYS = [
  "reference",
  "scene",
  "storyboard",
  "style",
  "character",
  "effect",
  "document",
  "music",
] as const;

/** 资产库 category 入参（`workshop_list_assets`）：现成 8 值词表 + all，非法值校验层报错。 */
const listAssetsCategoryArg = z
  .enum(["all", ...CATEGORY_KEYS])
  .optional()
  .describe("分类键（或 all）");

function requireMethod<K extends keyof WorkshopMediaExecutor>(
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

export function registerCatalogTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });

  server.registerTool(
    "workshop_list_series",
    {
      title: "列出系列",
      description:
        "列出当前应用的系列（含 id / title / styleSlug），用于给新会话或资产选系列归属。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().optional().describe("可选：按该会话所属用户读取系列"),
      },
    },
    async (args) => json(await requireMethod(media, "listSeries")({ sessionId: args.sessionId })),
  );

  server.registerTool(
    "workshop_create_series",
    {
      title: "新建系列",
      description: "创建一个系列（剧集容器）。返回含 id 的系列行，可继续建集 / 登记跨集资产。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        title: z.string().min(1).max(120).describe("系列标题"),
        description: z.string().max(2000).optional().describe("系列简介"),
        styleSlug: z.string().optional().describe("风格 slug（取自 workshop_list_skills 的 slug）"),
        sessionId: z.string().optional().describe("可选：按该会话所属用户创建"),
      },
    },
    async (args) => json(await requireMethod(media, "createSeries")(args)),
  );

  server.registerTool(
    "workshop_list_episodes",
    {
      title: "列出剧集",
      description:
        "列出集（可传 seriesId 列出该系列全部季的集，或传 seasonId 列某季的集）；不传则列当前用户所有集。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        seriesId: z.string().optional().describe("系列 id（workshop_list_series）"),
        seasonId: z.string().optional().describe("季 id（workshop_list_episodes）"),
        sessionId: z.string().optional().describe("可选：按该会话所属用户读取"),
      },
    },
    async (args) => json(await requireMethod(media, "listEpisodes")(args)),
  );

  server.registerTool(
    "workshop_create_episode",
    {
      title: "新建剧集",
      description:
        "新建一集。可传 seasonId，或传 seriesId（自动用该系列首季，没有季则建首季）。返回含 id 的集行。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        seasonId: z.string().optional().describe("季 id（workshop_list_episodes）"),
        seriesId: z.string().optional().describe("系列 id（workshop_list_series；缺季建首季）"),
        title: z.string().max(120).optional().describe("集标题"),
        synopsis: z.string().max(4000).optional().describe("集简介"),
        episodeNumber: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("集号，缺省按本季最大集号 +1"),
        sessionId: z.string().optional().describe("可选：按该会话所属用户创建"),
      },
    },
    async (args) =>
      json(
        await requireMethod(
          media,
          "createEpisode",
        )({
          ...args,
          title: args.title ?? "",
        }),
      ),
  );

  server.registerTool(
    "workshop_list_series_assets",
    {
      title: "列出系列资产",
      description: "列出某系列的跨集资产（风格 / 场景 / 镜头模板），可按 kind 过滤。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        seriesId: z.string().min(1).describe("系列 id（workshop_list_series）"),
        kind: z.enum(["style", "scene", "shot"]).optional().describe("资产种类"),
      },
    },
    async (args) => json(await requireMethod(media, "listSeriesAssets")(args)),
  );

  server.registerTool(
    "workshop_create_series_asset",
    {
      title: "登记系列资产",
      description:
        "在系列资产库登记一份跨集可复用的风格 / 场景 / 镜头资产（同系列同 kind 同名唯一）。返回资产行。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        seriesId: z.string().min(1).describe("系列 id（workshop_list_series）"),
        kind: z.enum(["style", "scene", "shot"]).describe("资产种类"),
        name: z.string().min(1).max(120).describe("资产名"),
        alias: z.string().max(200).optional().describe("别名"),
        data: z.record(z.string(), z.unknown()).optional().describe("资产正文（JSON 对象）"),
      },
    },
    async (args) => json(await requireMethod(media, "createSeriesAsset")(args)),
  );

  server.registerTool(
    "workshop_link_series_asset",
    {
      title: "引用系列资产",
      description:
        "把一份系列资产挂到某一集（episodeId），或挂到会话所在项目所属的集（sessionId 反查）。",
      annotations: WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        assetId: z.string().min(1).describe("系列资产 id（workshop_list_series_assets）"),
        episodeId: z.string().min(1).optional().describe("集 id（workshop_list_episodes）"),
        sessionId: z.string().min(1).optional().describe("会话 id（workshop_list_sessions）"),
      },
    },
    async (args) => json(await requireMethod(media, "linkSeriesAsset")(args)),
  );

  server.registerTool(
    "workshop_unlink_series_asset",
    {
      title: "解除系列资产引用",
      description:
        "解除某一集（或会话所在项目所属的集）对某份系列资产的引用：移除集与资产的关联（不再继承该资产，可重新 link），不删除资产本体与绑定项目；重复解除无额外效果。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        assetId: z.string().min(1).describe("系列资产 id（workshop_list_series_assets）"),
        episodeId: z.string().min(1).optional().describe("集 id（workshop_list_episodes）"),
        sessionId: z.string().min(1).optional().describe("会话 id（workshop_list_sessions）"),
      },
    },
    async (args) => json(await requireMethod(media, "unlinkSeriesAsset")(args)),
  );

  server.registerTool(
    "workshop_promote_character_to_series",
    {
      title: "角色提升到系列角色库",
      description:
        "把工坊会话项目里的角色卡（可只指定 characterId）提升 / 合并进该集所属系列的角色库，并关联到集。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().min(1).describe("会话 id（workshop_list_sessions）"),
        characterId: z.string().min(1).optional().describe("角色 id（workshop_get_session）"),
      },
    },
    async (args) => json(await requireMethod(media, "promoteCharacterToSeries")(args)),
  );

  server.registerTool(
    "workshop_list_assets",
    {
      title: "列出资产库",
      description:
        "列出与界面资产库同一张表的资产，可按 scope / category / mediaType / 项目 / 关键词 / 目录前缀筛选。",
      annotations: READ_ONLY_ANNOTATIONS,
      inputSchema: {
        scope: z.enum(["all", "public", "project"]).optional().describe("归属范围"),
        category: listAssetsCategoryArg,
        mediaType: z
          .enum(["all", "image", "video", "audio", "document"])
          .optional()
          .describe("媒体类型"),
        projectId: z.string().optional().describe("项目 id（workshop_list_sessions 的 projectId）"),
        q: z.string().optional().describe("关键词"),
        subdirPrefix: z.string().optional().describe("目录前缀"),
        skip: z.number().int().min(0).optional().describe("跳过条数"),
        take: z.number().int().min(1).max(200).optional().describe("返回条数上限"),
        sessionId: z.string().optional().describe("可选：按该会话所属用户读取"),
      },
    },
    async (args) => json(await requireMethod(media, "listAssets")(args)),
  );

  server.registerTool(
    "workshop_add_to_asset_library",
    {
      title: "镜头图加入资产库",
      description:
        "把某个已生成图片的镜头产物复制进界面资产库（同界面「加入资产库」）。缺省 scope=project，需项目资产归属。",
      annotations: WRITE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().min(1).describe("会话 id（workshop_list_sessions）"),
        shotId: z.string().min(1).describe("镜头 id（workshop_get_session）"),
        category: z.enum(CATEGORY_KEYS).optional().describe("资产分类，缺省 storyboard"),
        scope: z.enum(["public", "project"]).optional().describe("归档范围，缺省 project"),
        projectId: z.string().optional().describe("可选：覆盖会话绑定项目"),
        subdir: z.string().max(120).optional().describe("资产目录"),
      },
    },
    async (args) => json(await requireMethod(media, "addToAssetLibrary")(args)),
  );
}
