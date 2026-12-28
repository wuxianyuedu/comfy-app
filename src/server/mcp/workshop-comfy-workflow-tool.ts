/** 注册 `workshop_set_comfy_workflow`：ComfyUI 默认图参数与自定义工作流模板。 */
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { saveComfySettings } from "~/server/workshop/comfyui";
import { PROMPT_DIALECTS } from "~/lib/workshop/prompt-dialect";
import { DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS } from "./mcp-tool-annotations";

export function registerComfyWorkflowTool(
  server: McpServer,
  json: (value: unknown) => { content: Array<{ text: string; type: "text" }> },
): void {
  server.registerTool(
    "workshop_set_comfy_workflow",
    {
      title: "配置 ComfyUI 工作流",
      description:
        "保存 ComfyUI 通道配置：默认动漫向 SDXL txt2img 的 checkpoint/steps/cfg/samplerName/scheduler，以及自定义图（ComfyUI API 格式，支持 {{prompt}}/{{negative}}/{{image}}/{{width}}/{{height}}/{{seed}}/{{steps}}/{{cfg}}/{{checkpoint}}/{{samplerName}}/{{scheduler}} 占位）、i2v 视频图与口型工作流。视频通道必须有 videoWorkflow 才能用；口型通道还需 lipSyncWorkflow（含 {{audio}}）。destructive：整幅覆盖全局 ComfyUI 通道配置（影响所有会话后续生成，旧自定义工作流被替换），不删除任何项目；相同参数重复保存结果一致。",
      annotations: DESTRUCTIVE_IDEMPOTENT_ANNOTATIONS,
      inputSchema: {
        checkpoint: z
          .string()
          .optional()
          .describe(
            "默认 txt2img 使用的模型文件名；缺省用动漫向预设 animagineXL40_v4.safetensors（缺失时报错会指引去模型库或 search_models 找可用动漫底模）",
          ),
        steps: z.number().positive().optional().describe("默认 txt2img 采样步数（缺省 28）"),
        cfg: z.number().positive().optional().describe("默认 txt2img CFG（缺省 5.5）"),
        samplerName: z.string().optional().describe("默认 txt2img 采样器（缺省 euler_ancestral）"),
        scheduler: z
          .string()
          .optional()
          .describe("默认 txt2img 调度器（缺省 normal；也可用 karras 等）"),
        imageWorkflow: z
          .unknown()
          .optional()
          .describe(
            "自定义生图工作流（ComfyUI API 格式图，含 {{prompt}}/{{negative}} 及可选 {{seed}}/{{width}}/{{height}}/{{steps}}/{{cfg}}/{{checkpoint}} 等占位）",
          ),
        videoWorkflow: z
          .unknown()
          .optional()
          .describe("自定义图生视频工作流（含 {{prompt}}/{{negative}}/{{image}}）"),
        lipSyncWorkflow: z
          .unknown()
          .optional()
          .describe(
            "口型同步工作流（含 {{prompt}}/{{image}}/{{audio}} 占位）：镜头有对白音轨时优先用它驱动嘴部运动",
          ),
        promptDialect: z
          .enum(PROMPT_DIALECTS)
          .optional()
          .describe(
            "模型提示词方言声明：tag=英文 tag（质量前缀+画风触发词前置）、natural=英文短句、video=视频画面描述；缺省按 checkpoint / 底模族推断",
          ),
      },
    },
    async (args) =>
      json(
        await saveComfySettings({
          ...(args.checkpoint === undefined ? {} : { checkpoint: args.checkpoint }),
          ...(args.steps === undefined ? {} : { steps: args.steps }),
          ...(args.cfg === undefined ? {} : { cfg: args.cfg }),
          ...(args.samplerName === undefined ? {} : { samplerName: args.samplerName }),
          ...(args.scheduler === undefined ? {} : { scheduler: args.scheduler }),
          ...(args.imageWorkflow === undefined ? {} : { imageWorkflow: args.imageWorkflow }),
          ...(args.videoWorkflow === undefined ? {} : { videoWorkflow: args.videoWorkflow }),
          ...(args.lipSyncWorkflow === undefined ? {} : { lipSyncWorkflow: args.lipSyncWorkflow }),
          ...(args.promptDialect === undefined ? {} : { promptDialect: args.promptDialect }),
        }),
      ),
  );
}
