import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import * as orchestrator from "~/server/workshop/orchestrator";
import { registerWorkshopRunStatusTool } from "~/server/mcp/workshop-run-status-tool";
import { registerWorkshopRunControlTool } from "~/server/mcp/workshop-run-control-tool";
import {
  DESTRUCTIVE_ANNOTATIONS,
  DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
  READ_ONLY_ANNOTATIONS,
} from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";
import { expectedUpdatedAtSchema, withWriteMeta, writeOptionsFor } from "./workshop-write-options";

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
  multiple: z
    .union([z.literal(8), z.literal(16), z.literal(32), z.literal(64)])
    .optional()
    .describe("宽高对齐倍数（8/16/32/64），仅百万像素档使用"),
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
  schemaGuard: () => void | Promise<void>,
): void {
  server.registerTool(
    "workshop_preview_script_impact",
    {
      title: "预览剧本改动影响面",
      description:
        "只读：给定新剧本 Markdown，回答「哪些镜头会受影响」——replanShotIds（需重规划，所在场景实质变/增删场景/改类型基调）、reimageShotIds（仅重出图，角色外观变）、untouchedShotIds（含已定稿，绝不牵连）、tier（none/character/scene/structural）。不写库、不起生成。用于决定「仅重规划受影响镜」还是「全量重拆」。",
      annotations: READ_ONLY_ANNOTATIONS,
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
        "把剧本改动落成选择性重生成：整幅覆盖当前剧本正文与场景列表（原正文不保留），受影响镜头标 stale 并重指向新场景（按标题匹配，已有评审与产物不再视为最新），未受影响的已定稿镜头原样保留、绝不重算；随后生图/生视频批量按 stale 挑重跑目标。不删除绑定项目与磁盘产物。返回同 preview 的影响面结论。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        markdown: z.string().describe("改成的新剧本 Markdown"),
        expectedUpdatedAt: expectedUpdatedAtSchema,
      },
    },
    async (args) => {
      await schemaGuard();
      return json(
        withWriteMeta(
          await orchestrator.applyScriptImpact(
            args.sessionId,
            args.markdown,
            ...writeOptionsFor(args.expectedUpdatedAt),
          ),
        ),
      );
    },
  );

  server.registerTool(
    "workshop_estimate_run",
    {
      title: "预估这一集要跑多少",
      description:
        "只读：按当前镜头数投影生图/生视频次数（含 gacha/reprompt 上界 REVIEW_MAX_RETRY）与费用，用与事后成本归集同一把尺计价。传 localOnly=true 表示只跑本机 ComfyUI（无远端按次成本，费用如实落 null 而非 0 元）。不写库、不起生成。用于自主成片前给用户看「预计 N 镜 / M 次生图 / K 次生视频 / 成本 ≈ X 元」。",
      annotations: READ_ONLY_ANNOTATIONS,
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

export const SERVER_INSTRUCTIONS = `工坊（Workshop）创作流水线工具集。除 workshop_create_session / 系列与目录建档等少数工具外，大多数写操作都需要 sessionId（来自 workshop_create_session）。工具按族列出：
一、会话与元信息：workshop_create_session（可带 projectId / episodeId）、workshop_list_sessions、workshop_get_session（按 include 投影，默认只回镜头摘要，可用 shotOffset / shotLimit 分页；回包含 workflowDefaults）、workshop_set_workflow_defaults（按 sessionId 设置项目默认图/视频/对口型/TTS 工作流，校验 id 存在且类型匹配）、workshop_get_activity（只读变更活动流与 activeActors 在场读数，写前可查同伴刚做了什么）、workshop_delete_session（只删会话行，绑定项目仍在列表）、workshop_delete_project（按 projectId 删项目并级联清理绑定会话 / production / 成片 / 任务与磁盘产物，不可恢复）、workshop_set_idea、workshop_set_meta（标题 / 类型 / 基调 / 梗概 / visualBible / negativeExtra）。
二、剧本 / 角色 / 分镜：workshop_generate_script、workshop_set_script、workshop_extract_characters、workshop_set_characters、workshop_patch_character、workshop_build_storyboard、workshop_set_storyboard、workshop_patch_shot。
三、剧本改动分析（改剧本前先跑）：workshop_preview_script_impact（只读预览受影响镜头与档位）、workshop_apply_script_impact（按影响面选择性重生成），确认后再重新生图 / 生视频。
四、媒体生成与轮询（长任务提交即回 taskId）：workshop_generate_image（支持 shotIds / only 批量与 returnImage 同步取图）、workshop_get_image（按 shotId / characterId / url 取 MCP image 内容块）、workshop_submit_video（支持 shotIds / only 批量；逐镜 duration / 画幅（ratio+clarity，视频场景尺寸表折算）/ frames / fps / seed / continuityFromShotId 尾帧接力，comfyui 通道数值占位经 paramsNote 对账回包，入参不被静默吞；回包 taskId 是成片 id 且带 pollWith:"workshop_poll_video"，用 workshop_poll_video(sessionId, shotId, waitSeconds≤60) 等结果并回写 clipUrl，也可用 workshop_poll_task(taskId, waitSeconds≤60) 查询）、workshop_poll_task（waitSeconds ≤ 60 有界等待，超时回 pending 与 nextPollSeconds，不是失败；也认视频成片 id）、workshop_poll_video（单个/批量，waitSeconds ≤ 60 有界等待，超时回 pending 与进度及下次建议间隔）、workshop_get_queue（只读共享 GPU 队列：当前排队 / 运行任务、FIFO 排位 queuePosition、预计等待 etaSeconds 估算；可按 sessionId / projectId 过滤，提交生成任务前先查）、workshop_get_task_status、workshop_cancel_task。
五、音频与成片：workshop_list_voices、workshop_set_shot_audio（逐镜 TTS）、workshop_upload_audio、workshop_set_bgm、workshop_set_subtitles、workshop_compose_final（render=true 交应用内成片管线合成 mp4，提交即回 taskId，结果用 workshop_poll_task 查询）。
六、评审与重出：workshop_review_script、workshop_revise_script、workshop_list_script_revisions、workshop_restore_script_revision、workshop_review_shot、workshop_review_shot_image、workshop_review_character、workshop_autoselect_shot、workshop_regenerate_shot（mode=gacha|reprompt，可选 newPrompt）、workshop_check_consistency（只读查会话的色板命中 / 锚点 / promptLint / 返修队列，未实现维度与没量到分开报）。
七、自主执行与费用：workshop_estimate_run（只读预估次数与费用，建议自主成片前先看）、workshop_get_run_status（查看 run 状态与下一步动作；可带 wait/waitSeconds≤60 续等）、workshop_start_run（启动自主成片，默认立即返回 runId/handle；可带 wait=true 或 waitSeconds 有界等到下一停点，approvalMode=auto + wait 即一键跑完）、workshop_control_run（统一控制：action=pause|resume|approve|cancel|regenerate_shot，与 tRPC run.* 同一份 production.run；regenerate_shot 需 shotId 与 mode）、workshop_run_to_next_stop（兼容旧入口：启动并跑到下一停点；run 仍在 running 时复用当前 run 只续等，不重启也不清空审批与镜头裁决）、workshop_run_pause、workshop_run_resume、workshop_run_approve、workshop_run_cancel。
八、系列 / 集 / 资产目录：workshop_list_workflows（必填 id 先查这里：kind=image|video|tts|lipsync，返回 id / 名称 / 模型 / 参考口数）、workshop_list_skills（风格与技能 slug 目录，styleSlug / skillSlug 都从这里取）、workshop_list_series、workshop_create_series、workshop_list_episodes、workshop_create_episode、workshop_list_series_assets、workshop_create_series_asset、workshop_link_series_asset、workshop_unlink_series_asset、workshop_promote_character_to_series、workshop_list_assets、workshop_add_to_asset_library（所有 id 类入参请先查对应 list 工具：workflowId / imageWorkflowId / videoWorkflowId / ttsWorkflowId → workshop_list_workflows，styleSlug / skillSlug → workshop_list_skills，voiceId → workshop_list_voices 的 voiceCatalog，episodeId → workshop_list_episodes，seriesId → workshop_list_series，series 资产 → workshop_list_series_assets）。
九、工作流与 codefilm：workshop_set_comfy_workflow（配置 ComfyUI 通道）、codefilm_generate_contract、codefilm_validate_contract、codefilm_preview_shots、codefilm_start_render（保存合同并逐镜入队，立即回影片 id）、codefilm_get_status（可带 wait / waitSeconds 等完成，超时回 pending 不是失败）、codefilm_cancel（取消单次渲染或整片进行中的渲染）、codefilm_get_film（取成片地址 / 路径与各镜采用版本）。
推荐用法：自主成片前先 workshop_estimate_run；改剧本先 workshop_preview_script_impact 再 workshop_apply_script_impact；提交生成任务前先 workshop_get_queue 查队列与排位，多 AI 并行时按队列消耗安排分工与提交顺序；长任务（生图 / 视频 / 合成）用返回的 taskId 走 workshop_poll_task（超时不是失败，可继续等；pending 项带 queuePosition 与 etaSeconds；视频也可用 workshop_poll_video 并自动回写 clipUrl）或 workshop_get_task_status / workshop_cancel_task；生图后可用 workshop_get_image 或 returnImage 看图确认再决定是否重出。
每个会话绑定一个界面项目（projectId）：人与 AI 读写同一份 production——外部 AI 写入的内容在界面刷新即见，界面里的改动 AI 下一次 workshop_get_session 就能读到。
同机多 AI 协同：请在你的 MCP 客户端配置里带上请求头 \`x-comfy-agent: <你的名字>\`（如 claude-code / zcode / codex；纯 Node 入口设环境变量 \`COMFYAPP_AGENT_ID\`）——写入审计的 actorId 记为 agent:<名>（不带时为 workshop-bridge），同机多个 AI 写同一个项目时才能按身份归因。`;

const composeFinalInputSchema = {
  sessionId: z.string(),
  render: z
    .boolean()
    .optional()
    .describe("是否经应用内成片管线合成 mp4，默认 false（只写出合成清单）"),
  encodeProfile: z
    .enum(["master", "review"])
    .optional()
    .describe("编码档：master 母版（crf 17 / preset slow，默认）/ review 审片（crf 20 / medium）"),
  resolution: z
    .string()
    .optional()
    .describe("成片分辨率：1k/2k/4k，或别名 720p/1080p/1440p/2160p/4K；默认 16:9 1080p"),
  interpolate: z
    .boolean()
    .optional()
    .describe("是否显式开启 minterpolate 运动插帧；默认 false（按输出帧率做帧保持）"),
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
      loudnorm: z.boolean().optional().describe("混音后是否加 loudnorm（-16 LUFS），默认 true"),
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
        "把分镜按序交给应用内成片管线（composeFilm）：写出合成清单（JSON）；render=true 时后台合成 mp4 并覆盖同名成片产物（旧成片文件可能被替换、不再被引用，不删除绑定项目与分镜），可指定 resolution/fps/encodeProfile/interpolate 与 audio（dialogue/bgm/loudnorm），片段统一转码，保留并混入对白音轨，并带字幕/BGM、ffprobe 质量闸、交付自检与黑帧/静音观感自检（audit 随结果回包）；会话级 BGM/字幕由 workshop_set_bgm / workshop_set_subtitles 配置。" +
        "缺镜默认严格报错且不产出（回包里列出缺镜镜号与原因）；零镜头 / 缺片段在提交前同步校验并直接报错，不建任务；通过预检后提交即回 taskId，结果用 workshop_poll_task 等待或查询。",
      annotations: DESTRUCTIVE_ANNOTATIONS,
      inputSchema: composeFinalInputSchema,
    },
    async (args) => {
      if (media) {
        const submitted = await media.submitCompose({
          sessionId: args.sessionId,
          ...(args.render === undefined ? {} : { render: args.render }),
          ...(args.encodeProfile === undefined ? {} : { encodeProfile: args.encodeProfile }),
          ...(args.resolution === undefined ? {} : { resolution: args.resolution }),
          ...(args.interpolate === undefined ? {} : { interpolate: args.interpolate }),
          ...(args.fps === undefined ? {} : { fps: args.fps }),
          ...(args.strict === undefined ? {} : { strict: args.strict }),
          ...(args.title === undefined ? {} : { title: args.title }),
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
