import { z } from "zod";

/** 定稿图的带修改重跑历史（FR-QA-09）：局部重绘 / 放大的新任务与原任务追溯链。新的在前。 */
export const shotReworkHistorySchema = z
  .array(
    z.object({
      kind: z.enum(["local-redraw", "upscale"]),
      mask: z.string().optional(),
      maskRegion: z
        .object({
          height: z.number(),
          width: z.number(),
          x: z.number(),
          y: z.number(),
        })
        .optional(),
      parentTaskId: z.string(),
      prompt: z.string().optional(),
      resultImage: z.string().optional(),
      sourceImage: z.string().optional(),
      taskId: z.string().optional(),
      upscaleFactor: z.union([z.literal(2), z.literal(4)]).optional(),
    }),
  )
  .transform((value) => value.slice(0, 50))
  .optional()
  .describe("带修改重跑历史（局部重绘 / 放大）：每项 parentTaskId 指回原任务，新的在前");
