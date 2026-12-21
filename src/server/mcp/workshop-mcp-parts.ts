import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { sizeSpecFromText, toSizeSpec } from "~/lib/media/size-presets";
import type { SizePresetTable, SizeSpec } from "~/lib/media/size-presets";
import * as orchestrator from "~/server/workshop/orchestrator";
import { registerWorkshopRunStatusTool } from "~/server/mcp/workshop-run-status-tool";
import { registerWorkshopRunControlTool } from "~/server/mcp/workshop-run-control-tool";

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
5) workshop_generate_image 为镜头 / 角色生图（channel: "api"）
6) workshop_submit_video + workshop_poll_video 生成视频片段（channel: "api"）
7) workshop_compose_final 把分镜按序合成为成片（JSON 清单，render=true 且 ffmpeg 可用时合成 mp4）
所有写操作都需要 sessionId 参数（来自 create_session 的返回）。
每个会话绑定一个界面项目（projectId）：人与 AI 读写同一份 production——
外部 AI 写入的内容在界面刷新即见，界面里的改动 AI 下一次 get_session 就能读到。
自主执行的 run 可观测也可干预：workshop_get_run_status 看状态与停点原因，
workshop_run_pause / resume / approve / cancel 四个动词写回与界面同一份 run
（approve/resume 转入 running 后应用内宿主会拉起引擎推进）。`;
