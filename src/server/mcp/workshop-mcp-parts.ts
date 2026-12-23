import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as orchestrator from "~/server/workshop/orchestrator";
import { registerWorkshopRunStatusTool } from "~/server/mcp/workshop-run-status-tool";
import { registerWorkshopRunControlTool } from "~/server/mcp/workshop-run-control-tool";
import type { WorkshopMediaExecutor } from "./media-executor";

/** 尺寸参数（两种类别任选其一）：
 *   · 比例 + 分辨率          —— `ratio` + `clarity`（"1k"/"2k"/"4k"）；
 *   · 比例 + 百万像素 + 倍数  —— `ratio` + `clarity`（"1M"/"2M"/"4M"）+ `multiple`。
 *  另外保留 `size`（"1024x1024"）作为老口径入参：识别得出比例/像素档就等价换算，
 *  识别不出（模型需要的怪尺寸）就回退默认档 —— 尺寸只有那两种表达，不再有第三套。 */
export const sizeArgs = {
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
 * 注册「剧本改动影响面 + 执行前预估」三件分析工具。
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

export const SERVER_INSTRUCTIONS = `工坊（Workshop）创作流水线工具集。标准编排顺序：
1) workshop_create_session 创建会话（可带 idea 灵感）
2) workshop_generate_script 由灵感扩写为剧本（或 workshop_set_script 直接写入）
3) workshop_extract_characters 从剧本提取角色卡（或 workshop_set_characters 直接写入）
4) workshop_build_storyboard 拆分分镜（或 workshop_set_storyboard 直接写入）
5) workshop_generate_image 为镜头 / 角色生图（channel: "api"；默认提交即回 taskId，不等出图）；
   批量传 shotIds 或 only:"missing"|"stale"（可单独用 = 全量过滤），逐镜返回 { ok, failed:[{shotId,error}] }
   生图后可先 workshop_get_image(shotId/characterId 或 url) 把图作为 MCP image 内容取回来看看（默认最长边 ≤1024），
   确认构图 / 角色一致后再决定是否重出；单镜也可直接 workshop_generate_image(returnImage: true) 同步取回 image 块
6) workshop_submit_video 提交视频任务（channel: "api"，提交即回 taskId）；同样支持 shotIds 批量与 only 过滤；
   逐镜可带 duration / 画幅（ratio+clarity，视频场景尺寸表折算）/ frames / fps / seed / continuityFromShotId（尾帧接力），
   数值入参与模板占位符在 comfyui 通道经 paramsNote 对账回包，入参不被静默吞；时长与画幅最终由成片层统一
7) workshop_poll_task（taskId 或 taskIds 批量）有界等待 waitSeconds≤60，未完成回 pending（超时不是失败）；
   视频也可 workshop_poll_video 按 shotId / shotIds 批量查
8) 音频面（有对白的镜头）：workshop_list_voices 看可用 TTS 工作流 / 角色音色 / BGM 曲目；
   workshop_set_shot_audio 逐镜 TTS（台词缺省取 shot.dialogue，成功写回 shot.audioUrl）；
   workshop_upload_audio 导入外部音频；workshop_set_bgm 设会话 BGM；workshop_set_subtitles 设字幕
9) workshop_compose_final 把分镜按序交给应用内成片管线：render=true 时后台合成 mp4（可指定 resolution/fps/audio，保留并混入音轨、字幕与 BGM，经 ffprobe 质量闸、交付自检与黑帧/静音观感自检，审计读数随回包 audit 返回；缺镜默认报错不产出）；提交即回 taskId，结果用 workshop_poll_task 查询
读会话先 workshop_get_session（默认只回镜头摘要）：include 选 script/characters/scenes/shots；
镜头用 shotOffset/shotLimit 分页，镜头全文才用 shotDetail:"full"；不要每次都拉整份剧本与全部镜头全文。
自主执行优先用复合工具 workshop_run_to_next_stop（薄封装 run.start + 有界轮询到下一停点），
不必逐阶段手动串；也可 workshop_get_run_status 看状态，workshop_run_pause / resume / approve / cancel 干预同一份 run。
评审与重出单镜：workshop_review_script / workshop_revise_script / workshop_review_shot / workshop_review_shot_image / workshop_review_character / workshop_autoselect_shot / workshop_regenerate_shot（mode=gacha|reprompt，可选 newPrompt）；裁决写回与界面同一份 production。
所有写操作都需要 sessionId 参数（来自 create_session 的返回）。
每个会话绑定一个界面项目（projectId）：人与 AI 读写同一份 production——
外部 AI 写入的内容在界面刷新即见，界面里的改动 AI 下一次 get_session 就能读到。`;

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
  audio: z
    .object({
      dialogue: z
        .boolean()
        .optional()
        .describe("是否混入逐镜对白轨，默认 true（有 shot.audioUrl 才混入）"),
      bgm: z
        .union([
          z.boolean(),
          z.object({
            ducking: z.boolean().optional().describe("对白下是否自动闪避，默认沿用会话设置"),
            volume: z.number().min(0).max(2).optional().describe("BGM 音量倍率 0–2"),
          }),
        ])
        .optional()
        .describe("false 关闭 BGM；对象覆写音量/闪避；缺省沿用 workshop_set_bgm 的会话设置"),
      loudnorm: z.boolean().optional().describe("混音后是否加 loudnorm（-16 LUFS），默认 false"),
    })
    .optional()
    .describe("音频混音配置：dialogue / bgm / loudnorm"),
};

export function registerWorkshopComposeTool(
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
        "把分镜按序交给应用内成片管线（composeFilm）：写出合成清单（JSON）；render=true 时后台合成 mp4，可指定 resolution/fps 与 audio（dialogue/bgm/loudnorm），片段统一转码，保留并混入对白音轨，并带字幕/BGM、ffprobe 质量闸、交付自检与黑帧/静音观感自检（audit 随结果回包）；会话级 BGM/字幕由 workshop_set_bgm / workshop_set_subtitles 配置。" +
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
          audio: args.audio,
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
