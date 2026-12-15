/** 线稿样式（P4-D / L3）：合同只写数值或引用内置预设；引擎按宽度/透明度/笔触参数渲染。 */
import { z } from "zod";

export const LINE_STYLE_IDS = ["clean_anime", "manga_ink", "sketch"] as const;

export const lineStyleSchema = z
  .object({
    /** 内置预设（给了就取其默认，再被下面字段覆盖）。 */
    presetRef: z.enum(LINE_STYLE_IDS).optional(),
    /** 线宽（像素）。 */
    width: z.number().min(1).max(8).optional(),
    /** 收笔收细强度 0..1（引擎实现，当前仅记录）。 */
    taper: z.number().min(0).max(1).optional(),
    /** 线条抖动 0..1（引擎实现，当前仅记录）。 */
    jitter: z.number().min(0).max(1).optional(),
    /** 墨色不透明度 0..1。 */
    opacity: z.number().min(0).max(1).optional(),
  })
  .strict();

export type LineStyleSpec = z.output<typeof lineStyleSchema>;

/** 预设默认值（合同未写的字段从这里取）。 */
export const LINE_STYLE_PRESETS: Record<
  (typeof LINE_STYLE_IDS)[number],
  Required<Pick<LineStyleSpec, "jitter" | "opacity" | "taper" | "width">>
> = {
  clean_anime: { jitter: 0, opacity: 1, taper: 0.2, width: 2 },
  manga_ink: { jitter: 0.15, opacity: 1, taper: 0.5, width: 3 },
  sketch: { jitter: 0.4, opacity: 0.8, taper: 0.6, width: 2 },
};
