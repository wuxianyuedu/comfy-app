import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { clamp } from "~/lib/clamp";
import { asRecord } from "~/lib/is-record";
import { toSizeSpec } from "~/lib/media/size-presets";
import { REFERENCE_ROLES } from "~/lib/workshop/reference-roles";
import * as orchestrator from "~/server/workshop/orchestrator";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import {
  jsonWithImageContent,
  loadImageContentBlock,
  resolveGetImageSrc,
} from "./workshop-image-content";
import * as ann from "./mcp-tool-annotations";
import type { WorkshopMediaExecutor } from "./media-executor";
import { runImageBatch } from "./workshop-media-batch-run";
import { pollVideoBatch, waitVideoOne } from "./workshop-media-video-poll";
import {
  promptDialectArg,
  sizeArgWarnings,
  sizeArgs,
  sizeSpecOf,
} from "./workshop-media-tool-args";
import { registerSubmitVideoTool } from "./workshop-submit-video-tool";
import { assertShotImageAllowed } from "./workshop-storyboard-gate";

/** 尺寸短标签/别名归一或回落时，把提示附到成功回包（模块级 helper，避免撑长注册函数）。 */
function withWarn(
  payload: unknown,
  args: Parameters<typeof sizeArgWarnings>[0],
  size: Parameters<typeof sizeArgWarnings>[1],
): unknown {
  const base = asRecord(payload);
  const warnings = sizeArgWarnings(args, size);
  return warnings.length > 0 && base !== null ? { ...base, warnings } : payload;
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
        characterId: z
          .string()
          .optional()
          .describe(
            "目标角色 id（取自 workshop_get_session 的 characters[].id；与 shotId 二选一，仅单次模式）",
          ),
        channel: z.enum(["api", "comfyui"]).optional().describe("生图通道，默认 api"),
        force: z.boolean().optional().describe("镜头已有图片时是否强制重新生成，默认 false"),
        workflowId: z
          .string()
          .optional()
          .describe(
            '图类工作流 id（取自 workshop_list_workflows(kind="image") 返回条目的 id；走应用执行器时用于创建任务）',
          ),
        referenceImages: z
          .array(z.string())
          .optional()
          .describe("参考图 URL/数据地址列表（身份/场景/道具等）"),
        referenceRoles: z
          .array(z.enum(REFERENCE_ROLES))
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
          ? toSizeSpec({ ratio: "3:4", clarity: "2k" })
          : toSizeSpec({});
      if (args.shotIds !== undefined || args.only !== undefined) {
        const directSize = media ? undefined : sizeSpecOf(args, await loadSizePresetTable());
        return json(withWarn(await runImageBatch(args, media, size, directSize), args, size));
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
          return resultWithImage(withWarn(rendered, args, size), rendered.imageUrl);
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
          ...asRecord(withWarn(submitted, args, size)),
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
        return json(withWarn(generated, args, size));
      }
      const generatedUrl = asRecord(generated)?.["url"];
      return resultWithImage(
        withWarn(generated, args, size),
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
        "轮询某个或批量镜头的异步视频任务状态；完成时回写 clipUrl。单个传 shotId，批量传 shotIds 返回 { ok, pending, failed:[{shotId,error}] }。" +
        "可带 waitSeconds（0–60，默认 0 立即返回）做有界等待，到点未完成回 pending=true 与当前进度（不是失败，可再次调用继续等），并给出 nextPollSeconds 建议间隔。",
      annotations: ann.WRITE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        sessionId: z.string(),
        shotId: z
          .string()
          .optional()
          .describe(
            "单个目标镜头 id（取自 workshop_get_session 的 shots[].id；与 shotIds 二选一）",
          ),
        shotIds: z
          .array(z.string())
          .optional()
          .describe("批量目标镜头 id 列表；逐镜汇总 ok / pending / failed"),
        waitSeconds: z
          .number()
          .min(0)
          .max(60)
          .optional()
          .describe(
            "本次最多等待的秒数（0–60，默认 0 立即返回）；超时回 pending 并给出下次建议间隔",
          ),
      },
    },
    async (args) => {
      const budget = clamp(args.waitSeconds ?? 0, 0, 60);
      if (args.shotIds !== undefined) {
        if (args.shotId !== undefined) {
          throw new Error("shotId 与 shotIds 不能同时提供");
        }
        return json(await pollVideoBatch(media, args.sessionId, args.shotIds, budget));
      }
      if (!args.shotId) {
        throw new Error("需要 shotId 或 shotIds");
      }
      return json(await waitVideoOne(media, args.sessionId, args.shotId, budget));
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
