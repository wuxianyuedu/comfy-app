import "server-only";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { authedProcedure, createTRPCRouter } from "~/server/api/trpc";
import { createAppMediaExecutor } from "~/server/api/workshop-media-executor";
import { sizeSpecFromText, toSizeSpec } from "~/lib/media/size-presets";
import { APPROVAL_MODES, RELAY_MODES, RUN_SOURCES } from "~/lib/production/run-types";
import { executionWindowInputSchema } from "~/lib/production/render-farm";
import { workshopCatalogProcedures } from "./workshop-catalog-procedures";
import { compactRunStartInput, runStartBudgetShape } from "./run-start-input";
import { PROMPT_DIALECTS } from "~/lib/workshop/prompt-dialect";
import { checkProductionConsistency } from "~/server/workshop/consistency-check";

const sizeArgs = z
  .object({
    clarity: z.string().optional(),
    multiple: z.number().int().optional(),
    ratio: z.string().optional(),
    size: z.string().optional(),
  })
  .optional();
function parseSize(
  args:
    | {
        clarity?: string | undefined;
        multiple?: number | undefined;
        ratio?: string | undefined;
        size?: string | undefined;
      }
    | undefined,
) {
  if (!args) {
    return undefined;
  }
  if (
    (args.ratio !== undefined && args.ratio !== "") ||
    (args.clarity !== undefined && args.clarity !== "") ||
    args.multiple !== undefined
  ) {
    return toSizeSpec({ clarity: args.clarity, multiple: args.multiple, ratio: args.ratio });
  }
  if (args.size !== undefined && args.size !== "") {
    return sizeSpecFromText(args.size, "image");
  }
  return undefined;
}
const composeArgs = {
  audio: z
    .object({
      dialogue: z.boolean().optional(),
      bgm: z
        .union([
          z.boolean(),
          z.object({
            ducking: z.boolean().optional(),
            volume: z.number().min(0).max(2).optional(),
          }),
        ])
        .optional(),
      loudnorm: z.boolean().optional(),
    })
    .optional(),
  sessionId: z.string().min(1),
  render: z.boolean().optional(),
  encodeProfile: z.enum(["master", "review"]).optional(),
  resolution: z.string().optional(),
  interpolate: z.boolean().optional(),
  fps: z.number().int().min(1).max(120).optional(),
  strict: z.boolean().optional(),
  title: z.string().optional(),
};
export const workshopRouter = createTRPCRouter({
  checkConsistency: authedProcedure
    .input(z.object({ projectId: z.string().min(1) }))
    .query(async ({ input }) => checkProductionConsistency(input.projectId)),
  renderShotImage: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().optional(),
        characterId: z.string().optional(),
        prompt: z.string().optional(),
        promptDialect: z.enum(PROMPT_DIALECTS).optional(),
        negative: z.string().optional(),
        workflowId: z.string().optional(),
        referenceImages: z.array(z.string()).optional(),
        referenceRoles: z.array(z.string()).optional(),
        seed: z.number().optional(),
        force: z.boolean().optional(),
        size: sizeArgs,
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.renderShotImage({
        sessionId: input.sessionId,
        ...(input.shotId === undefined ? {} : { shotId: input.shotId }),
        characterId: input.characterId,
        prompt: input.prompt,
        ...(input.promptDialect === undefined ? {} : { promptDialect: input.promptDialect }),
        negative: input.negative,
        ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
        referenceImages: input.referenceImages,
        referenceRoles: input.referenceRoles,
        ...(input.seed === undefined ? {} : { seed: input.seed }),
        force: input.force,
        size: parseSize(input.size ?? undefined),
      });
    }),
  renderShotVideo: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().min(1),
        channel: z.enum(["api", "comfyui"]).optional(),
        continuityFromShotId: z.string().optional(),
        duration: z.number().int().positive().optional(),
        prompt: z.string().optional(),
        promptDialect: z.enum(PROMPT_DIALECTS).optional(),
        negative: z.string().optional(),
        frames: z.number().optional(),
        fps: z.number().optional(),
        seed: z.number().int().min(0).optional(),
        size: sizeArgs.optional(),
        useFirstFrame: z.boolean().optional(),
        useLipSync: z.boolean().optional(),
        force: z.boolean().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.renderShotVideo({
        ...input,
        size: parseSize(input.size ?? undefined),
      });
    }),
  getVideoStatus: authedProcedure
    .input(z.object({ sessionId: z.string().min(1), shotId: z.string().min(1) }))
    .query(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.getVideoStatus(input);
    }),
  composeFinal: authedProcedure.input(z.object(composeArgs)).mutation(async ({ input }) => {
    const media = createAppMediaExecutor();
    return media.compose(input);
  }),

  /* 提交即回（ISSUE 7032）：stdio 的 HTTP 执行器经这两个过程把提交交给应用内
   * 同一入口 —— 与 renderShotImage / composeFinal（阻塞版，UI 用）并存不互代。 */
  submitShotImage: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().optional(),
        characterId: z.string().optional(),
        prompt: z.string().optional(),
        promptDialect: z.enum(PROMPT_DIALECTS).optional(),
        negative: z.string().optional(),
        workflowId: z.string().optional(),
        referenceImages: z.array(z.string()).optional(),
        referenceRoles: z.array(z.string()).optional(),
        seed: z.number().optional(),
        force: z.boolean().optional(),
        size: sizeArgs,
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.submitShotImage({
        sessionId: input.sessionId,
        ...(input.shotId === undefined ? {} : { shotId: input.shotId }),
        characterId: input.characterId,
        prompt: input.prompt,
        ...(input.promptDialect === undefined ? {} : { promptDialect: input.promptDialect }),
        negative: input.negative,
        ...(input.workflowId === undefined ? {} : { workflowId: input.workflowId }),
        referenceImages: input.referenceImages,
        referenceRoles: input.referenceRoles,
        ...(input.seed === undefined ? {} : { seed: input.seed }),
        force: input.force,
        size: parseSize(input.size ?? undefined),
      });
    }),

  submitCompose: authedProcedure.input(z.object(composeArgs)).mutation(async ({ input }) => {
    const media = createAppMediaExecutor();
    return media.submitCompose(input);
  }),

  /* 统一任务状态查询：成片合成任务的账本在应用进程里（compose:<sessionId>），
   * stdio 那侧查不到 task 表 ⇒ 状态查询也收口到应用执行器（task.get 只认
   * 工作流任务行）。 */
  getTaskStatus: authedProcedure
    .input(z.object({ taskId: z.string().min(1) }))
    .query(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.getTaskStatus(input.taskId);
    }),

  getQueue: authedProcedure
    .input(
      z
        .object({
          projectId: z.string().nullable().optional(),
          sessionId: z.string().optional(),
        })
        .optional(),
    )
    .query(async ({ input }) => {
      const media = createAppMediaExecutor();
      if (media.getQueue === undefined) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "当前工坊执行器不支持共享队列查询",
        });
      }
      return media.getQueue(input ?? {});
    }),

  reviewScript: authedProcedure
    .input(z.object({ sessionId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.reviewScript(input);
    }),

  reviseScript: authedProcedure
    .input(z.object({ sessionId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.reviseScript(input);
    }),

  scriptRevisions: authedProcedure
    .input(z.object({ sessionId: z.string().min(1) }))
    .query(async ({ input }) => {
      const media = createAppMediaExecutor();
      if (!media.listScriptRevisions) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "当前工坊执行器不支持剧本历史版本查询",
        });
      }
      return media.listScriptRevisions(input);
    }),

  restoreScriptRevision: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        revisionId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      if (!media.restoreScriptRevision) {
        throw new TRPCError({
          code: "PRECONDITION_FAILED",
          message: "当前工坊执行器不支持剧本版本回退",
        });
      }
      return media.restoreScriptRevision(input);
    }),

  reviewShot: authedProcedure
    .input(z.object({ sessionId: z.string().min(1), shotId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.reviewShot(input);
    }),

  reviewShotImage: authedProcedure
    .input(z.object({ sessionId: z.string().min(1), shotId: z.string().min(1) }))
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.reviewShotImageReview(input);
    }),

  reviewCharacter: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        characterId: z.string().min(1),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.reviewCharacter(input);
    }),

  autoselectShot: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().min(1),
        taskIds: z.array(z.string().min(1)).min(2).max(4),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.autoselectShot(input);
    }),

  regenerateShot: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().min(1),
        mode: z.enum(["gacha", "reprompt"]),
        newPrompt: z.string().max(2000).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.regenerateShot(input);
    }),

  startRun: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        episodeId: z.string().min(1).optional(),
        approvalMode: z.enum(APPROVAL_MODES).optional(),
        autoReview: z.boolean().optional(),
        draftFirst: z.boolean().optional(),
        executionWindow: executionWindowInputSchema.nullable().optional(),
        goal: z.string().max(500).optional(),
        imageWorkflowId: z.string().optional(),
        videoWorkflowId: z.string().optional(),
        source: z.enum(RUN_SOURCES).optional(),
        relay: z.enum(RELAY_MODES).optional(),
        visualBible: z.string().max(8000).optional(),
        negativeExtra: z.string().max(4000).optional(),
        styleSlug: z.string().min(1).optional(),
        skillSlug: z.string().min(1).optional(),
        size: z
          .object({
            ratio: z.string().min(1).optional(),
            clarity: z.string().min(1).optional(),
            multiple: z.number().int().positive().optional(),
          })
          .optional(),
        fps: z.number().int().positive().optional(),
        ttsWorkflowId: z.string().max(100).optional(),
        ...runStartBudgetShape,
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      return media.startRun({ ...compactRunStartInput(input), sessionId: input.sessionId });
    }),

  listVoices: authedProcedure
    .input(z.object({ sessionId: z.string().min(1) }))
    .query(async ({ input }) => {
      const media = createAppMediaExecutor();
      if (media.listVoices === undefined) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "应用媒体执行器未实现 listVoices",
        });
      }
      return media.listVoices(input);
    }),

  synthesizeShotAudio: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().min(1),
        text: z.string().optional(),
        voiceId: z.string().optional(),
        speed: z.number().positive().optional(),
        ttsWorkflowId: z.string().optional(),
        waitSeconds: z.number().int().min(1).max(55).optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      if (media.synthesizeShotAudio === undefined) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "应用媒体执行器未实现 synthesizeShotAudio",
        });
      }
      return media.synthesizeShotAudio(input);
    }),

  uploadShotAudio: authedProcedure
    .input(
      z.object({
        sessionId: z.string().min(1),
        shotId: z.string().min(1),
        dataUrl: z.string().optional(),
        path: z.string().optional(),
        fileName: z.string().optional(),
      }),
    )
    .mutation(async ({ input }) => {
      const media = createAppMediaExecutor();
      if (media.uploadShotAudio === undefined) {
        throw new TRPCError({
          code: "INTERNAL_SERVER_ERROR",
          message: "应用媒体执行器未实现 uploadShotAudio",
        });
      }
      return media.uploadShotAudio(input);
    }),

  ...workshopCatalogProcedures,
});
