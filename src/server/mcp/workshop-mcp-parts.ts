/* sequential-await: poll_task 轮询必须逐轮等状态读数，轮内没有可并行的动作 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sizeSpecFromText, toSizeSpec } from "~/lib/media/size-presets";
import type { SizePresetTable, SizeSpec } from "~/lib/media/size-presets";
import * as orchestrator from "~/server/workshop/orchestrator";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import { registerWorkshopRunStatusTool } from "~/server/mcp/workshop-run-status-tool";
import { registerWorkshopRunControlTool } from "~/server/mcp/workshop-run-control-tool";
import type { WorkshopMediaExecutor } from "./media-executor";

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

/**
 * 注册「剧本改动影响面 + 执行前预估」三件分析工具（相关记录 / 相关记录）。
 * 从 `buildWorkshopMcpServer` 拆出来按职责切（规范 §12.13：巨型函数按职责拆子函数，
 * 不在一个函数里加注释分段）。`json` 信封由调用方注入，与主函数同一份。
 */
export function registerRunAnalysisTools(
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
  registerWorkshopRunStatusTool(server, orchestrator);
  registerWorkshopRunControlTool(server, orchestrator);
}

/** 工具入参 → 尺寸表达；一个都没给时返回 undefined（各通道走自己的默认档）。
 *
 *  `table` 传**生效的**尺寸表（相关记录）：老口径 "WxH" 反解像素档时按它
 *  就近落档 —— 与后续「表达 → 宽高」的正向换算同一份表，来回去不会漂。 */
export function sizeSpecOf(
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

export const SERVER_INSTRUCTIONS = `工坊（Workshop）创作流水线工具集。标准编排顺序：
1) workshop_create_session 创建会话（可带 idea 灵感）
2) workshop_generate_script 由灵感扩写为剧本（或 workshop_set_script 直接写入）
3) workshop_extract_characters 从剧本提取角色卡（或 workshop_set_characters 直接写入）
4) workshop_build_storyboard 拆分分镜（或 workshop_set_storyboard 直接写入）
5) workshop_generate_image 为镜头 / 角色生图（channel: "api"；提交即回 taskId，不等出图）
6) workshop_submit_video 提交视频任务（channel: "api"，提交即回 taskId）
7) workshop_poll_task 有界等待（waitSeconds≤60）任一已提交任务；未完成回 pending（超时不是失败），反复调用直到成功；视频也可 workshop_poll_video 按镜头查
8) workshop_compose_final 把分镜按序交给应用内成片管线：render=true 时后台合成 mp4（可指定 resolution/fps，保留并混入音轨、字幕与 BGM，经 ffprobe 质量闸与交付自检；缺镜默认报错不产出）；提交即回 taskId，结果用 workshop_poll_task 查询
所有写操作都需要 sessionId 参数（来自 create_session 的返回）。
每个会话绑定一个界面项目（projectId）：人与 AI 读写同一份 production——
外部 AI 写入的内容在界面刷新即见，界面里的改动 AI 下一次 get_session 就能读到。
自主执行的 run 可观测也可干预：workshop_get_run_status 看状态与停点原因，
workshop_run_pause / resume / approve / cancel 四个动词写回与界面同一份 run
（approve/resume 转入 running 后应用内宿主会拉起引擎推进）。`;

export function registerTaskTools(server: McpServer, media: WorkshopMediaExecutor): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  // oxfmt-ignore
  server.registerTool("workshop_cancel_task", { title: "取消生成任务", description: "取消一个由工坊媒体执行器提交的任务（taskId）。", inputSchema: { taskId: z.string().describe("任务 id") } }, async (args) => json(await media.cancelTask(args.taskId)));
  // oxfmt-ignore
  server.registerTool("workshop_get_task_status", { title: "查询任务状态", description: "查询一个由工坊媒体执行器提交的任务状态。", inputSchema: { taskId: z.string().describe("任务 id") } }, async (args) => json(await media.getTaskStatus(args.taskId)));
  server.registerTool(
    "workshop_poll_task",
    {
      title: "等待 / 查询任务结果",
      description:
        "有界等待一个已提交的媒体任务（workshop_generate_image / workshop_compose_final 的返回 taskId）。" +
        "到点仍未完成时回 pending 与当前进度 —— 超时不是失败，再次调用即可继续等。",
      inputSchema: {
        taskId: z.string().describe("任务 id（提交类工具的返回）"),
        waitSeconds: z
          .number()
          .int()
          .min(1)
          .max(60)
          .optional()
          .describe("本次最多等多少秒（≤60，默认 30）；MCP 客户端默认 60s 超时，别给满"),
      },
    },
    async (args) => {
      const budget = Math.min(args.waitSeconds ?? 30, 60);
      const deadline = Date.now() + budget * 1000;
      for (;;) {
        const status = await media.getTaskStatus(args.taskId);
        if (status.status === "succeeded" || status.status === "failed") {
          return json(status);
        }
        if (Date.now() >= deadline) {
          /* 超时 ≠ 失败（comfy-mcp 同款语义）：回 pending + 当前进度，等不等由客户端决定。 */
          return json({
            ...status,
            note: "本次等待到点，任务仍在进行；再次调用 workshop_poll_task 继续等，取消用 workshop_cancel_task",
          });
        }
        await new Promise((resolve) => setTimeout(resolve, 1500));
      }
    },
  );
}

export function registerMediaTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  server.registerTool(
    "workshop_generate_image",
    {
      title: "生图",
      description:
        '为某个镜头或角色生成图片，提交即回 taskId（不在本次调用内等出图；结果用 workshop_poll_task 等待或查询）。channel 默认 "api"；"comfyui" 走本地 ComfyUI（需 ComfyUI 在运行；默认内置动漫向 SDXL txt2img 图，seed 缺省随机、传 seed 可复现，回包带实际 seed；可用 data/workshop-comfy-settings.json 或 workshop_set_comfy_workflow 配置 checkpoint/steps/cfg/sampler 与自定义 imageWorkflow 模板）。尺寸用「比例 + 分辨率（1k/2k/4k）」或「比例 + 百万像素（1M/2M/4M）+ 倍数」表达，具体像素按图片场景尺寸表算。',
      inputSchema: {
        sessionId: z.string(),
        shotId: z.string().optional().describe("目标镜头 id（与 characterId 二选一）"),
        characterId: z.string().optional().describe("目标角色 id（与 shotId 二选一）"),
        channel: z.enum(["api", "comfyui"]).optional().describe("生图通道，默认 api"),
        force: z.boolean().optional().describe("镜头已有图片时是否强制重新生成，默认 false"),
        workflowId: z.string().optional().describe("图类工作流库 id（走应用执行器时用于创建任务）"),
        referenceImages: z
          .array(z.string())
          .optional()
          .describe("参考图 URL/数据地址列表（身份/场景/道具等）"),
        referenceRoles: z
          .array(z.string())
          .optional()
          .describe("参考图逐槽职责（identity/texture/background/wardrobe/prop）"),
        prompt: z.string().optional().describe("覆盖镜头/角色的默认提示词"),
        negative: z.string().optional().describe("覆盖默认负面提示词"),
        seed: z.number().optional().describe("固定 seed（可复现；缺省随机，回包返回实际 seed）"),
        ...sizeArgs,
      },
    },
    async (args) => {
      const hasSizeArg =
        args.ratio !== undefined || args.clarity !== undefined || args.multiple !== undefined;
      const size = hasSizeArg
        ? toSizeSpec({ ratio: args.ratio, clarity: args.clarity, multiple: args.multiple })
        : args.characterId && !args.shotId
          ? toSizeSpec({ ratio: "3:4", clarity: "2K" })
          : toSizeSpec({});
      if (media) {
        const submitted = await media.submitShotImage({
          sessionId: args.sessionId,
          shotId: args.shotId,
          characterId: args.characterId,
          force: args.force,
          size,
          workflowId: args.workflowId,
          referenceImages: args.referenceImages,
          referenceRoles: args.referenceRoles,
          prompt: args.prompt,
          negative: args.negative,
          seed: args.seed,
        });
        return json({
          ...submitted,
          ...(submitted.taskId
            ? {
                note: "任务已提交（不在本次调用内等出图）：用 workshop_poll_task(taskId, waitSeconds≤60) 等结果或查进度，超时不是失败；取消用 workshop_cancel_task",
              }
            : {}),
        });
      }
      return json(
        await orchestrator.generateImage(args.sessionId, {
          shotId: args.shotId,
          characterId: args.characterId,
          channel: args.channel,
          prompt: args.prompt,
          negative: args.negative,
          seed: args.seed,
          size: sizeSpecOf(args, await loadSizePresetTable()),
          force: args.force,
        }),
      );
    },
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
            "逐镜口型通道开关：缺省 = 镜头有对白音轨且配了口型工作流就走口型通道；false = 本镜强制走图生视频（不喂音频）",
          ),
        force: z
          .boolean()
          .optional()
          .describe("镜头已有产物或在跑任务时是否强制重新提交，默认 false（重试安全）"),
      },
    },
    async (args) => {
      if (media) {
        // oxfmt-ignore
        return json(await media.renderShotVideo({ sessionId: args.sessionId, shotId: args.shotId, prompt: args.prompt, negative: args.negative, useFirstFrame: args.useFirstFrame, frames: args.frames, fps: args.fps, force: args.force }));
      }
      return json(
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
      );
    },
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
    async (args) => {
      if (media) {
        return json(await media.getVideoStatus({ sessionId: args.sessionId, shotId: args.shotId }));
      }
      return json(await orchestrator.pollVideo(args.sessionId, args.shotId));
    },
  );
  registerWorkshopComposeTool(server, media);
}

const composeFinalInputSchema = {
  sessionId: z.string(),
  render: z
    .boolean()
    .optional()
    .describe("是否经应用内成片管线合成 mp4，默认 false（只写出合成清单）"),
  resolution: z
    .string()
    .optional()
    .describe("成片分辨率：1k/2k/4k，或别名 720p/1080p/1440p/2160p/4K；默认 16:9 1k"),
  fps: z
    .number()
    .int()
    .min(1)
    .max(120)
    .optional()
    .describe("成片帧率（1–120 的整数），默认沿用应用成片默认值"),
  strict: z
    .boolean()
    .optional()
    .describe(
      "缺镜是否严格拒绝合成，默认 true（缺镜不产出并报出镜号）；false 时用其余镜头合成并回包列出缺镜",
    ),
  title: z.string().optional().describe("成片标题，默认用会话标题"),
};

function registerWorkshopComposeTool(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  server.registerTool(
    "workshop_compose_final",
    {
      title: "成片合成",
      description:
        "把分镜按序交给应用内成片管线（composeFilm）：写出合成清单（JSON）；render=true 时后台合成 mp4，可指定 resolution/fps，片段统一转码，保留并混入音轨，并带字幕/BGM、ffprobe 质量闸与交付自检。" +
        "缺镜默认严格报错且不产出（回包里列出缺镜镜号与原因）；提交即回 taskId，结果用 workshop_poll_task 等待或查询。",
      inputSchema: composeFinalInputSchema,
    },
    async (args) => {
      if (media) {
        const submitted = await media.submitCompose({
          sessionId: args.sessionId,
          render: args.render,
          resolution: args.resolution,
          fps: args.fps,
          strict: args.strict,
          title: args.title,
        });
        return json({
          ...submitted,
          ...(submitted.taskId
            ? {
                note: "合成已提交（render=true 时应用内成片管线在后台跑）：用 workshop_poll_task(taskId, waitSeconds≤60) 等结果，超时不是失败",
              }
            : {}),
        });
      }
      return json(
        await orchestrator.composeFinal(args.sessionId, { render: args.render, title: args.title }),
      );
    },
  );
}
