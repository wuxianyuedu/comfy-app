/** 线稿样式（P4-D / L3）：合同只写数值或引用内置预设；引擎按宽度/透明度/笔触参数渲染。 */
import { z } from "zod";

export const LINE_STYLE_IDS = ["clean_anime", "manga_ink", "sketch"] as const;

export const paperModeSchema = z.enum(["dots", "watercolor"]);

export const lineStyleSchema = z
  .object({
    /** 内置预设（给了就取其默认，再被下面字段覆盖）。 */
    presetRef: z.enum(LINE_STYLE_IDS).optional(),
    /** 线宽（像素）。 */
    width: z.number().min(1).max(8).optional(),
    /** 收笔收细强度 0..1（增强档调沿描边/书法/去尖端；Sobel 档调曲率混宽强度）。 */
    taper: z.number().min(0).max(1).optional(),
    /** 线条抖动 0..1（低幅顶点/墨量抖动；0 = 稳定线）。 */
    jitter: z.number().min(0).max(1).optional(),
    /** 墨色不透明度 0..1。 */
    opacity: z.number().min(0).max(1).optional(),
    /** 纸面颗粒强度 0..1（编码一步按 `paperMode` 叠确定性噪声；0 = 不叠）。 */
    paperGrain: z.number().min(0).max(1).optional(),
    /** 纸面质感档：dots=网点 / watercolor=水彩边缘。 */
    paperMode: paperModeSchema.optional(),
  })
  .strict();

export type LineStyleSpec = z.output<typeof lineStyleSchema>;
export type PaperMode = z.output<typeof paperModeSchema>;

/** 解析后的线稿样式：预设默认值被显式字段覆盖，未写 lineStyle 时回退到旧合同默认。 */
export type ResolvedLineStyle = {
  jitter: number;
  opacity: number;
  paperGrain: number;
  paperMode: PaperMode;
  taper: number;
  width: number;
};

/** BlenderJob 的 outline 形状：解析后的线稿数值 + 墨色（驱动只读这份数值）。 */
export const jobOutlineSchema = z
  .object({
    color: z.string(),
    jitter: z.number(),
    opacity: z.number(),
    paperGrain: z.number(),
    paperMode: paperModeSchema,
    taper: z.number(),
    width: z.number(),
  })
  .strict();

/** 预设默认值（合同未写的字段从这里取）。 */
export const LINE_STYLE_PRESETS: Record<
  (typeof LINE_STYLE_IDS)[number],
  Required<
    Pick<LineStyleSpec, "jitter" | "opacity" | "paperGrain" | "paperMode" | "taper" | "width">
  >
> = {
  clean_anime: { jitter: 0, opacity: 1, paperGrain: 0, paperMode: "dots", taper: 0.2, width: 2 },
  manga_ink: { jitter: 0.15, opacity: 1, paperGrain: 0.2, paperMode: "dots", taper: 0.5, width: 3 },
  sketch: {
    jitter: 0.4,
    opacity: 0.8,
    paperGrain: 0.3,
    paperMode: "watercolor",
    taper: 0.6,
    width: 2,
  },
};

/** 合同 `render.lineStyle` → 完整数值；未写 lineStyle 时回到旧合同的干净线。 */
export function resolveLineStyle(
  style: LineStyleSpec | undefined,
  fallbackWidth: number,
): ResolvedLineStyle {
  const preset = style?.presetRef === undefined ? undefined : LINE_STYLE_PRESETS[style.presetRef];
  return {
    jitter: style?.jitter ?? preset?.jitter ?? 0,
    opacity: style?.opacity ?? preset?.opacity ?? 1,
    paperGrain: style?.paperGrain ?? preset?.paperGrain ?? 0,
    paperMode: style?.paperMode ?? preset?.paperMode ?? "dots",
    taper: style?.taper ?? preset?.taper ?? 0,
    width: style?.width ?? preset?.width ?? fallbackWidth,
  };
}
