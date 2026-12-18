// ── Workshop MCP 服务端（工具定义，双 transport 共用）───────────
// buildWorkshopMcpServer() 返回已注册全部工坊工具的 McpServer，stdio 与
// HTTP(Streamable) 两种 transport 共用同一份工具定义；覆盖工坊全流程（会话 →
// 脚本 → 角色 → 分镜 → 生图 → 生视频），AI 客户端可按顺序调用指挥端到端创作。
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { registerCodeFilmTools } from "./codefilm-tools";
import { z } from "zod";

import { APP_VERSION } from "~/lib/app-version";

import {
  sizeSpecFromText,
  toSizeSpec,
  type SizePresetTable,
  type SizeSpec,
} from "~/lib/media/size-presets";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import { characterListInputSchema, isProjectType, shotListInputSchema } from "~/lib/workshop/types";
import { storyboardFieldWarnings } from "~/lib/workshop/storyboard-field-warnings";
import { logger } from "~/lib/core/logger";
import { saveComfySettings } from "~/server/workshop/comfyui";
import * as orchestrator from "~/server/workshop/orchestrator";

/** 尺寸参数（两种类别任选其一）：
 *   · 比例 + 分辨率          —— `ratio` + `clarity`（"1k"/"2k"/"4k"）；
 *   · 比例 + 百万像素 + 倍数  —— `ratio` + `clarity`（"1M"/"2M"/"4M"）+ `multiple`。
 *  另外保留 `size`（"1024x1024"）作为老口径入参：识别得出比例/像素档就等价换算，
 *  识别不出（模型需要的怪尺寸）就回退默认档 —— 尺寸只有那两种表达，不再有第三套。 */
const sizeArgs = {
  ratio: z
    .string()
    .optional()
    .describe('比例（16:9 / 3:4 / 1:1 …），与 clarity 一起构成尺寸；如 "16:9"'),
  clarity: z
    .string()
    .optional()
    .describe('像素档：分辨率 "1k"/"2k"/"4k"，或百万像素 "1M"/"2M"/"4M"'),
  multiple: z.number().int().optional().describe("宽高对齐倍数（8/16/32/64），仅百万像素档使用"),
  size: z
    .string()
    .optional()
    .describe('老口径尺寸「宽x高」，如 "1024x1024"（能用 ratio + clarity 就别用它）'),
};

/** 工具入参 → 尺寸表达；一个都没给时返回 undefined（各通道走自己的默认档）。
 *
 *  `table` 传**生效的**尺寸表（ISSUE #3972）：老口径 "WxH" 反解像素档时按它
 *  就近落档 —— 与后续「表达 → 宽高」的正向换算同一份表，来回去不会漂。 */
function sizeSpecOf(
  args: {
    clarity?: string;
    multiple?: number;
    ratio?: string;
    size?: string;
  },
  table?: SizePresetTable,
): SizeSpec | undefined {
  if (
    (args.ratio !== undefined && args.ratio !== "") ||
    (args.clarity !== undefined && args.clarity !== "") ||
    args.multiple !== undefined
  ) {
    return toSizeSpec({
      ratio: args.ratio,
      clarity: args.clarity,
      multiple: args.multiple,
    });
  }
  if (args.size !== undefined && args.size !== "") {
    return sizeSpecFromText(args.size, "image", table);
  }
  return undefined;
}

const SERVER_INSTRUCTIONS = `工坊（Workshop）创作流水线工具集。标准编排顺序：
1) workshop_create_session 创建会话（可带 idea 灵感）
2) workshop_generate_script 由灵感扩写为剧本（或 workshop_set_script 直接写入）
3) workshop_extract_characters 从剧本提取角色卡（或 workshop_set_characters 直接写入）
4) workshop_build_storyboard 拆分分镜（或 workshop_set_storyboard 直接写入）
5) workshop_generate_image 为镜头 / 角色生图（channel: "api"）
6) workshop_submit_video + workshop_poll_video 生成视频片段（channel: "api"）
7) workshop_compose_final 把分镜按序合成为成片（JSON 清单，render=true 且 ffmpeg 可用时合成 mp4）
所有写操作都需要 sessionId 参数（来自 create_session 的返回）。
每个会话绑定一个界面项目（projectId）：人与 AI 读写同一份 production——
外部 AI 写入的内容在界面刷新即见，界面里的改动 AI 下一次 get_session 就能读到。`;

/**
 * 注册「剧本改动影响面 + 执行前预估」三件分析工具（ISSUE #6263 / #6265）。
 * 从 `buildWorkshopMcpServer` 拆出来按职责切（规范 §12.13：巨型函数按职责拆子函数，
 * 不在一个函数里加注释分段）。`json` 信封由调用方注入，与主函数同一份。
 */
function registerRunAnalysisTools(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  server.registerTool(
    "workshop_preview_script_impact",
    {
      title: "预览剧本改动影响面",
      description:
        "只读：给定新剧本 Markdown，回答「哪些镜头会受影响」——replanShotIds（需重规划，所在场景实质变/增删场景/改类型基调）、reimageShotIds（仅重出图，角色外观变）、untouchedShotIds（含已定稿，绝不牵连）、tier（none/character/scene/structural）。不写库、不起生成。用于决定「仅重规划受影响镜」还是「全量重拆」。",
      inputSchema: {
        sessionId: z.string(),
        markdown: z.string().describe("拟改成的新剧本 Markdown"),
      },
    },
    async (args) => json(await orchestrator.previewScriptImpact(args.sessionId, args.markdown)),
  );

  server.registerTool(
    "workshop_apply_script_impact",
    {
      title: "按影响面选择性重生成",
      description:
        "把剧本改动落成选择性重生成：受影响镜头标 stale 并重指向新场景（按标题匹配），未受影响镜头（含已定稿）原样返回、绝不重算；随后生图/生视频批量按 stale 挑重跑目标。写回新剧本与场景。返回同 preview 的影响面结论。",
      inputSchema: {
        sessionId: z.string(),
        markdown: z.string().describe("改成的新剧本 Markdown"),
      },
    },
    async (args) => json(await orchestrator.applyScriptImpact(args.sessionId, args.markdown)),
  );

  server.registerTool(
    "workshop_estimate_run",
    {
      title: "预估这一集要跑多少",
      description:
        "只读：按当前镜头数投影生图/生视频次数（含 gacha/reprompt 上界 REVIEW_MAX_RETRY）与费用，用与事后成本归集同一把尺计价。传 localOnly=true 表示只跑本机 ComfyUI（无远端按次成本，费用如实落 null 而非 0 元）。不写库、不起生成。用于自主成片前给用户看「预计 N 镜 / M 次生图 / K 次生视频 / 成本 ≈ X 元」。",
      inputSchema: {
        apiCallsPerGeneration: z.number().optional().describe("每次生成预计 API 调用数，默认 1"),
        gpuSecondsPerImage: z.number().optional().describe("每张生图预计 GPU 秒，默认 0"),
        gpuSecondsPerVideo: z.number().optional().describe("每段生视频预计 GPU 秒，默认 0"),
        localOnly: z.boolean().optional().describe("只跑本机 GPU（无按次成本），默认 false"),
        sessionId: z.string(),
        unitApiPerCall: z.number().optional().describe("API 每次单价（缺=没量到）"),
        unitGpuPerSecond: z.number().optional().describe("GPU 每秒单价（缺=没量到）"),
      },
    },
    async (args) =>
      json(
        await orchestrator.estimateRun(args.sessionId, {
          apiCallsPerGeneration: args.apiCallsPerGeneration ?? 1,
          gpuSecondsPerImage: args.gpuSecondsPerImage ?? 0,
          gpuSecondsPerVideo: args.gpuSecondsPerVideo ?? 0,
          localOnly: args.localOnly ?? false,
          prices: {
            apiPerCall: args.unitApiPerCall,
            gpuPerSecond: args.unitGpuPerSecond,
          },
        }),
      ),
  );

  server.registerTool(
    "workshop_get_run_status",
    {
      title: "查看 AI 执行状态",
      description:
        "只读：返回绑定项目的 run 状态（status/stage/currentStep/source/log/action）。用于查看 AI（界面/CLI/MCP）当前在做什么、做到哪一步、是否等待确认。会话未绑定项目时返回 idle。",
      inputSchema: {
        sessionId: z.string(),
      },
    },
    async (args) => json(await orchestrator.getRunStatus(args.sessionId)),
  );
}

/** 构造并注册全部工坊工具的 MCP server。 */
export function buildWorkshopMcpServer(): McpServer {
  /* 版本号不在源码里另写一份：它此前是硬编码的 `"0.1.0"`，而**没有人读它**
   * （MCP 客户端只把它显示在 `serverInfo` 里），于是它和 package.json 的版本
   * 各自漂移也无人发现 —— 同 D7（`scripts/gates/check-app-version.cjs`）治的是同一族
   * 「同一个数手抄多处」的账。这里直接读发布版本，那三处由 D7 守着相等。 */
  const server = new McpServer(
    { name: "comfy-workshop", version: APP_VERSION },
    { instructions: SERVER_INSTRUCTIONS },
  );

  const json = (value: unknown) => ({
    content: [
      {
        /* SAFETY: 类型断言已复核 */
        type: "text" as const,
        text: JSON.stringify(value, null, 2),
      },
    ],
  });

  server.registerTool(
    "workshop_create_session",
    {
      title: "创建工坊会话",
      description:
        "创建一个新的工坊创作会话，返回 sessionId。可附带标题、类型、基调、梗概与灵感。" +
        "幂等边界：同参数重试在 5 分钟窗口内返回同一会话、不重复建（#3852）；要开新会话请换参数。",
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
      const id = await orchestrator.createSession({
        title: args.title,
        type: args.type,
        tone: args.tone,
        logline: args.logline,
        idea: args.idea,
        userId: args.userId,
        projectId: args.projectId,
      });
      return json({ sessionId: id, projectId: args.projectId ?? null });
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

  server.registerTool(
    "workshop_generate_image",
    {
      title: "生图",
      description:
        '为某个镜头或角色生成图片。channel 默认 "api"；"comfyui" 走本地 ComfyUI（需 ComfyUI 在运行，可选 data/workshop-comfy-settings.json 的 imageWorkflow 模板，默认内置 SDXL txt2img 图）。尺寸用「比例 + 分辨率（1k/2k/4k）」或「比例 + 百万像素（1M/2M/4M）+ 倍数」表达，具体像素按图片场景尺寸表算。',
      inputSchema: {
        sessionId: z.string(),
        shotId: z.string().optional().describe("目标镜头 id（与 characterId 二选一）"),
        characterId: z.string().optional().describe("目标角色 id（与 shotId 二选一）"),
        channel: z.enum(["api", "comfyui"]).optional().describe("生图通道，默认 api"),
        force: z.boolean().optional().describe("镜头已有图片时是否强制重新生成，默认 false"),
        ...sizeArgs,
      },
    },
    async (args) =>
      json(
        await orchestrator.generateImage(args.sessionId, {
          shotId: args.shotId,
          characterId: args.characterId,
          channel: args.channel,
          size: sizeSpecOf(args, await loadSizePresetTable()),
          force: args.force,
        }),
      ),
  );

  server.registerTool(
    "workshop_submit_video",
    {
      title: "提交视频生成",
      description: '为镜头提交图生视频 / 文生视频任务（channel 默认 "api"）。可指定首帧图。',
      inputSchema: {
        sessionId: z.string(),
        shotId: z.string().describe("目标镜头 id"),
        channel: z.enum(["api", "comfyui"]).optional().describe("生视频通道，默认 api"),
        prompt: z.string().optional().describe("视频提示词，默认用镜头描述"),
        negative: z.string().optional(),
        frames: z.number().optional(),
        fps: z.number().optional(),
        useFirstFrame: z.boolean().optional().describe("是否用该镜头已生成的图片作为首帧"),
        useLipSync: z
          .boolean()
          .optional()
          .describe(
            "逐镜口型通道开关（ISSUE #6262）：缺省 = 镜头有对白音轨且配了口型工作流就走口型通道；false = 本镜强制走图生视频（不喂音频）",
          ),
        force: z
          .boolean()
          .optional()
          .describe("镜头已有产物或在跑任务时是否强制重新提交，默认 false（重试安全）"),
      },
    },
    async (args) =>
      json(
        await orchestrator.submitVideo(args.sessionId, {
          shotId: args.shotId,
          channel: args.channel,
          prompt: args.prompt,
          negative: args.negative,
          frames: args.frames,
          fps: args.fps,
          useFirstFrame: args.useFirstFrame,
          useLipSync: args.useLipSync,
          force: args.force,
        }),
      ),
  );

  server.registerTool(
    "workshop_poll_video",
    {
      title: "轮询视频任务",
      description: "轮询某个镜头的异步视频任务状态；完成时回写 clipUrl。",
      inputSchema: {
        sessionId: z.string(),
        shotId: z.string().describe("目标镜头 id"),
      },
    },
    async (args) => json(await orchestrator.pollVideo(args.sessionId, args.shotId)),
  );

  server.registerTool(
    "workshop_compose_final",
    {
      title: "成片合成",
      description:
        "把分镜按序合成为成片：写出合成清单（JSON）。render=true 且 ffmpeg 可用时额外合成 mp4。",
      inputSchema: {
        sessionId: z.string(),
        render: z
          .boolean()
          .optional()
          .describe("是否调用 ffmpeg 合成 mp4（需本地片段为文件路径），默认 false"),
        title: z.string().optional().describe("成片标题，默认用会话标题"),
      },
    },
    async (args) =>
      json(
        await orchestrator.composeFinal(args.sessionId, {
          render: args.render,
          title: args.title,
        }),
      ),
  );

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
