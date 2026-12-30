import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { asRecord } from "~/lib/is-record";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import * as orchestrator from "~/server/workshop/orchestrator";
import * as ann from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";
import { runVideoBatch } from "./workshop-media-batch-run";
import { promptDialectArg, sizeArgs, sizeSpecOf } from "./workshop-media-tool-args";

export type JsonFn = (value: unknown) => { content: Array<{ text: string; type: "text" }> };

function submittedVideoReply(value: unknown): unknown {
  const record = asRecord(value);
  if (
    record === null ||
    record["status"] !== "submitted" ||
    typeof record["taskId"] !== "string" ||
    record["taskId"] === ""
  ) {
    return value;
  }
  const note = typeof record["note"] === "string" ? record["note"] : "";
  return {
    ...record,
    pollWith: "workshop_poll_video",
    ...(note === ""
      ? {
          note: "视频任务已提交：用 workshop_poll_video(sessionId, shotId, waitSeconds≤60) 等结果并回写 clipUrl，也可用 workshop_poll_task(taskId, waitSeconds≤60) 查询；超时不是失败",
        }
      : {}),
  };
}

/** 提交视频工具：自 registerMediaTools 拆出（函数增长棘轮；入参语义见工具描述）。 */
export function registerSubmitVideoTool(
  server: McpServer,
  json: JsonFn,
  media: WorkshopMediaExecutor | undefined,
): void {
  server.registerTool(
    "workshop_submit_video",
    {
      title: "提交视频生成",
      description:
        '为镜头提交图生视频 / 文生视频任务（channel 默认 "api"）。可指定首帧图。' +
        "逐镜入参：duration（秒）/ 画幅（ratio+clarity 或老口径 size，按视频场景尺寸表折算）/ frames / fps / seed 两通道同语义生效：api 通道透传上游；comfyui 通道由模板的 {{duration}}/{{width}}/{{height}}/{{fps}}/{{frames}}/{{seed}} 占位承接——模板缺哪个占位、或占位在但参数没给，都在回包 paramsNote 注明，入参不被静默吞。" +
        "尾帧接力：给 continuityFromShotId（或分镜定稿已存该字段）时，先抽来源镜头片段的尾帧当本镜首帧（生成本镜前完成，不靠模型自觉），抽帧失败回落定稿首帧并回包 continuityNotice。注意：时长与画幅最终由成片层统一，逐镜入参只管生成。" +
        "提交前同步校验视频工作流、首帧图与会话 / 镜头是否存在，不满足直接返回错误且不创建任务；提交成功后用 workshop_poll_video(shotId 或 shotIds) 轮询（不要用 workshop_poll_task 查影片 taskId）。" +
        '批量：传 shotIds 或 only:"missing"|"stale"（可单独用 = 全量过滤；stale 自动 force 重出），返回 { ok, failed:[{shotId,error}] }。' +
        '回包 taskId 是成片 id，随包给出 pollWith:"workshop_poll_video"；用 workshop_poll_video(sessionId, shotId, waitSeconds≤60) 等结果并回写 clipUrl，也可用 workshop_poll_task(taskId, waitSeconds≤60) 查询，超时不是失败。' +
        'destructive：force=true 或 only:"stale" 会重出并覆盖镜头已有视频（旧片不再被视为当前产物，不可恢复），不删除绑定项目与磁盘文件。',
      annotations: ann.DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        shotId: z
          .string()
          .optional()
          .describe("单镜模式：目标镜头 id（批量模式改用 shotIds / only）"),
        shotIds: z
          .array(z.string())
          .optional()
          .describe("批量镜头 id 列表；逐镜提交并返回 ok / failed 汇总"),
        only: z
          .enum(["missing", "stale"])
          .optional()
          .describe(
            "批量过滤：missing 仅无片镜头 / stale 仅需重跑镜头；不给 shotIds 时作用于全部镜头",
          ),
        channel: z.enum(["api", "comfyui"]).optional().describe("生视频通道，默认 api"),
        prompt: z.string().optional().describe("视频提示词，默认用镜头描述"),
        promptDialect: promptDialectArg,
        negative: z.string().optional().describe("负面提示词（不想出现的内容）"),
        duration: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "片段时长（秒），两通道同语义：api 直接透传上游，comfyui 需模板含 {{duration}} 占位；成片阶段按叙事统一，逐镜时长只管生成",
          ),
        frames: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("总帧数（正整数；api 透传，comfyui 需模板含 {{frames}} 占位）"),
        fps: z
          .number()
          .int()
          .positive()
          .optional()
          .describe("帧率 fps（正整数；api 透传，comfyui 需模板含 {{fps}} 占位）"),
        seed: z
          .number()
          .int()
          .min(0)
          .optional()
          .describe("随机种子：api 通道填了才透传上游；comfyui 需模板含 {{seed}} 占位"),
        ...sizeArgs,
        continuityFromShotId: z
          .string()
          .optional()
          .describe(
            "尾帧接力：把来源镜头（通常是上一镜）已生成片段的尾帧当本镜首帧；缺省读分镜定稿存的 continuityFromShotId；来源镜头无片段或抽帧失败时回落定稿首帧并在回包注明",
          ),
        useFirstFrame: z
          .boolean()
          .optional()
          .describe(
            "是否用该镜头已生成的图片作为首帧（模型可能微调首帧、尾帧不保证衔接——要真衔接用 continuityFromShotId）",
          ),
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
      if (args.shotIds !== undefined || args.only !== undefined) {
        const videoSize = sizeSpecOf(args, await loadSizePresetTable(), "video");
        return json(await runVideoBatch({ ...args, size: videoSize }, media));
      }
      if (!args.shotId) {
        throw new Error("单镜模式需要 shotId；批量请传 shotIds 或 only");
      }
      if (media) {
        const submitted = await media.renderShotVideo({
          sessionId: args.sessionId,
          shotId: args.shotId,
          prompt: args.prompt,
          promptDialect: args.promptDialect,
          negative: args.negative,
          useFirstFrame: args.useFirstFrame,
          frames: args.frames,
          fps: args.fps,
          force: args.force,
        });
        if (submitted.status === "failed" || typeof submitted.error === "string") {
          throw new Error(submitted.error ?? "视频提交失败");
        }
        return json(submittedVideoReply(submitted));
      }
      const submitted = await orchestrator.submitVideo(args.sessionId, {
        shotId: args.shotId,
        channel: args.channel,
        prompt: args.prompt,
        promptDialect: args.promptDialect,
        negative: args.negative,
        frames: args.frames,
        fps: args.fps,
        duration: args.duration,
        seed: args.seed,
        // 画幅按视频场景尺寸表折算：老口径 "WxH" 反解也走视频档。
        size: sizeSpecOf(args, await loadSizePresetTable(), "video"),
        continuityFromShotId: args.continuityFromShotId,
        useFirstFrame: args.useFirstFrame,
        useLipSync: args.useLipSync,
        force: args.force,
      });
      const submittedRecord = asRecord(submitted);
      if (submittedRecord?.["status"] === "failed") {
        const error = submittedRecord["error"];
        throw new Error(typeof error === "string" && error !== "" ? error : "视频提交失败");
      }
      return json(submittedVideoReply(submitted));
    },
  );
}
