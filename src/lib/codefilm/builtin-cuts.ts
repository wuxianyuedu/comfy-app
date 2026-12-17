/** 剪辑节奏（P4-D / L3）：切点类型枚举。切点只能落在时间轴切片边界上。 */
import { z } from "zod";

export const CUT_KIND_IDS = ["hard", "dissolve", "fade_black", "fade_white", "wipe"] as const;

export const cutSpecSchema = z
  .object({
    /** 切点帧（必须等于某个切片的 endFrame，且不能是片尾）。 */
    atFrame: z.number().int().positive(),
    kind: z.enum(CUT_KIND_IDS),
    /** 转场时长（秒）；hard 必须为 0 / 缺省，其余软转场必须 > 0。 */
    duration: z.number().nonnegative().optional(),
  })
  .strict();

export type CutSpec = z.output<typeof cutSpecSchema>;
