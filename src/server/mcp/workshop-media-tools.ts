import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { asRecord } from "~/lib/is-record";
import { sizeSpecFromText, toSizeSpec } from "~/lib/media/size-presets";
import type { SizePresetTable, SizeSpec } from "~/lib/media/size-presets";
import * as orchestrator from "~/server/workshop/orchestrator";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import {
  jsonWithImageContent,
  loadImageContentBlock,
  resolveGetImageSrc,
} from "./workshop-image-content";
import * as ann from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";
import { pollVideoBatch, runImageBatch, runVideoBatch } from "./workshop-media-batch-run";
import { PROMPT_DIALECTS } from "~/lib/workshop/prompt-dialect";
import { assertShotImageAllowed } from "./workshop-storyboard-gate";

const promptDialectArg = z
  .enum(PROMPT_DIALECTS)
  .optional()
  .describe(
    "模型提示词方言：tag=英文 tag（质量前缀+画风触发词前置）、natural=英文短句、video=视频画面描述（只留画面可见信息）；缺省按工作流条目声明 / 底模族推断，回包会说明实际用了哪一种",
  );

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
 *  `table` 传生效的尺寸表：老口径 "WxH" 反解像素档时按它就近落档 ——
 *  与后续「表达 → 宽高」的正向换算同一份表，来回去不会漂。
 *  `scene` 决定反解与正向换算用哪一档尺寸表：生图 "image"（默认）/ 生视频 "video"。 */
export function sizeSpecOf(
  args: {
    clarity?: string | undefined;
    multiple?: number | undefined;
    ratio?: string | undefined;
    size?: string | undefined;
  },
  table?: SizePresetTable,
  scene: "image" | "video" = "image",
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
    return sizeSpecFromText(args.size, scene, table);
  }
  return undefined;
}

export function registerMediaTools(
  server: McpServer,
  media: WorkshopMediaExecutor | undefined,
): void {
  const json = (value: unknown) => ({
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  });
  const textResult = json;
  const resultWithImage = async (value: unknown, imageUrl?: string) => {
    const src = typeof imageUrl === "string" ? imageUrl.trim() : "";
    if (src === "") {
      return textResult(value);
    }
    try {
      const { block, meta } = await loadImageContentBlock({ src });
      const base = asRecord(value);
      const payload = base ? { ...base, imageMeta: meta } : { result: value, imageMeta: meta };
      return jsonWithImageContent(block, payload);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      const base = asRecord(value);
      return textResult(
        base ? { ...base, imageError: detail } : { result: value, imageError: detail },
      );
    }
  };
  server.registerTool(
    "workshop_generate_image",
    {
      title: "生图",
      description:
        "为某个镜头或角色生成图片，默认提交即回 taskId（不在本次调用内等出图；结果用 workshop_poll_task 等待或查询）。" +
        "镜头被人工驳回（approved=false）或分镜质量判据 blocking 时拒绝提交并在回包列出原因；" +
        "returnImage=true 时单镜同步等到出图并在回包里附带 MCP image 内容块（适合多模态 AI 看图做视觉 QA，默认 false）。" +
        '批量：传 shotIds 或 only:"missing"|"stale"（可单独用 = 全量过滤；stale 自动 force 重出），返回 { ok, failed:[{shotId,error}] }。' +
        'destructive：force=true 或 only:"stale" 会重出并覆盖镜头已有图片（旧图不再被视为当前产物，不可恢复），不删除绑定项目与磁盘文件。' +
        'channel 默认 "api"；"comfyui" 走本地 ComfyUI（需 ComfyUI 在运行；默认内置动漫向 SDXL txt2img 图，seed 缺省随机、传 seed 可复现，回包带实际 seed；可用 data/workshop-comfy-settings.json 或 workshop_set_comfy_workflow 配置 checkpoint/steps/cfg/sampler 与自定义 imageWorkflow 模板）。尺寸用「比例 + 分辨率（1k/2k/4k）」或「比例 + 百万像素（1M/2M/4M）+ 倍数」表达，具体像素按图片场景尺寸表算。',
      annotations: ann.DESTRUCTIVE_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        shotId: z
          .string()
          .optional()
          .describe("单镜模式：目标镜头 id（与 characterId 二选一；批量模式改用 shotIds / only）"),
        shotIds: z
          .array(z.string())
          .optional()
          .describe("批量镜头 id 列表；逐镜提交并返回 ok / failed 汇总"),
        only: z
          .enum(["missing", "stale"])
          .optional()
          .describe(
            "批量过滤：missing 仅无图镜头 / stale 仅需重跑镜头；不给 shotIds 时作用于全部镜头",
          ),
        characterId: z.string().optional().describe("目标角色 id（与 shotId 二选一，仅单次模式）"),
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
          .describe("参考图逐槽职责（identity/texture/background/wardrobe/prop/performance）"),
        prompt: z.string().optional().describe("覆盖镜头/角色的默认提示词"),
        promptDialect: promptDialectArg,
        negative: z.string().optional().describe("覆盖默认负面提示词"),
        seed: z.number().optional().describe("固定 seed（可复现；缺省随机，回包返回实际 seed）"),
        returnImage: z
          .boolean()
          .optional()
          .describe(
            "true 时在回包附带 MCP image 内容块（默认 false）；单镜同步等出图，批量模式仍只回提交汇总",
          ),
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
      if (args.shotIds !== undefined || args.only !== undefined) {
        const directSize = media ? undefined : sizeSpecOf(args, await loadSizePresetTable());
        return json(await runImageBatch(args, media, size, directSize));
      }
      await assertShotImageAllowed(args.sessionId, args.shotId);
      if (media) {
        if (args.returnImage === true) {
          const rendered = await media.renderShotImage({
            sessionId: args.sessionId,
            shotId: args.shotId,
            characterId: args.characterId,
            force: args.force,
            size,
            workflowId: args.workflowId,
            referenceImages: args.referenceImages,
            referenceRoles: args.referenceRoles,
            prompt: args.prompt,
            promptDialect: args.promptDialect,
            negative: args.negative,
            seed: args.seed,
          });
          return resultWithImage(rendered, rendered.imageUrl);
        }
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
          promptDialect: args.promptDialect,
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
      const generated = await orchestrator.generateImage(args.sessionId, {
        shotId: args.shotId,
        characterId: args.characterId,
        channel: args.channel,
        prompt: args.prompt,
        promptDialect: args.promptDialect,
        negative: args.negative,
        seed: args.seed,
        size: sizeSpecOf(args, await loadSizePresetTable()),
        force: args.force,
      });
      if (args.returnImage !== true) {
        return json(generated);
      }
      const generatedUrl = asRecord(generated)?.url;
      return resultWithImage(
        generated,
        typeof generatedUrl === "string" ? generatedUrl : undefined,
      );
    },
  );
  registerGetImageTool(server);
  registerSubmitVideoTool(server, json, media);
  server.registerTool(
    "workshop_poll_video",
    {
      title: "轮询视频任务",
      description:
        "轮询某个或批量镜头的异步视频任务状态；完成时回写 clipUrl。单个传 shotId，批量传 shotIds 返回 { ok, pending, failed:[{shotId,error}] }。",
      annotations: ann.WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        shotId: z.string().optional().describe("单个目标镜头 id（与 shotIds 二选一）"),
        shotIds: z
          .array(z.string())
          .optional()
          .describe("批量目标镜头 id 列表；逐镜汇总 ok / pending / failed"),
      },
    },
    async (args) => {
      if (args.shotIds !== undefined) {
        if (args.shotId !== undefined) {
          throw new Error("shotId 与 shotIds 不能同时提供");
        }
        return json(await pollVideoBatch(media, args.sessionId, args.shotIds));
      }
      if (!args.shotId) {
        throw new Error("需要 shotId 或 shotIds");
      }
      if (media) {
        return json(await media.getVideoStatus({ sessionId: args.sessionId, shotId: args.shotId }));
      }
      return json(await orchestrator.pollVideo(args.sessionId, args.shotId));
    },
  );
}

/** 注册取图工具：把产物图以 MCP image 内容块返回给多模态客户端（默认最长边 ≤1024）。 */
export function registerGetImageTool(server: McpServer): void {
  server.registerTool(
    "workshop_get_image",
    {
      title: "查看图片（MCP image 内容）",
      description:
        "读取一张工坊产物图并返回 MCP image 内容块（base64 + mimeType），让多模态 AI 能真正看见自己生成的图。" +
        "来源三选一：sessionId + shotId 取镜头图、sessionId + characterId 取角色定妆照、或直接传 url（/api/generated/...、file://、data:、http(s)）。" +
        "默认把最长边降采样到 1024（maxWidth 可调 64–4096）；回包同时附一段文本 JSON 说明尺寸、类型与是否降采样。",
      annotations: ann.READ_ONLY_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string().optional().describe("会话 id；按 shotId/characterId 取图时必填"),
        shotId: z.string().optional().describe("镜头 id（返回 shot.imageUrl）"),
        characterId: z.string().optional().describe("角色 id（返回角色定妆照地址）"),
        url: z
          .string()
          .optional()
          .describe("直接图片引用：/api/generated/...、file://、data: 或 http(s)"),
        maxWidth: z
          .number()
          .int()
          .min(64)
          .max(4096)
          .optional()
          .describe("降采样后最长边上限（像素），默认 1024"),
      },
    },
    async (args) => {
      const src = await resolveGetImageSrc(args);
      const loaded = await loadImageContentBlock({
        src,
        ...(args.maxWidth === undefined ? {} : { maxWidth: args.maxWidth }),
      });
      return jsonWithImageContent(loaded.block, loaded.meta);
    },
  );
}

/** 提交视频工具：自 registerMediaTools 拆出（函数增长棘轮；入参语义见工具描述）。 */
type JsonFn = (value: unknown) => { content: Array<{ text: string; type: "text" }> };

function registerSubmitVideoTool(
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
        '批量：传 shotIds 或 only:"missing"|"stale"（可单独用 = 全量过滤；stale 自动 force 重出），返回 { ok, failed:[{shotId,error}] }。' +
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
        negative: z.string().optional(),
        duration: z
          .number()
          .int()
          .positive()
          .optional()
          .describe(
            "片段时长（秒），两通道同语义：api 直接透传上游，comfyui 需模板含 {{duration}} 占位；成片阶段按叙事统一，逐镜时长只管生成",
          ),
        frames: z.number().optional(),
        fps: z.number().optional(),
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
        // oxfmt-ignore
        return json(await media.renderShotVideo({ sessionId: args.sessionId, shotId: args.shotId, prompt: args.prompt, promptDialect: args.promptDialect, negative: args.negative, useFirstFrame: args.useFirstFrame, frames: args.frames, fps: args.fps, force: args.force }));
      }
      return json(
        await orchestrator.submitVideo(args.sessionId, {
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
        }),
      );
    },
  );
}
