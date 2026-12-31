import { z } from "zod";
import { sizeSpecFromText, toSizeSpec } from "~/lib/media/size-presets";
import type { SizePresetTable, SizeSpec } from "~/lib/media/size-presets";
import { PROMPT_DIALECTS } from "~/lib/workshop/prompt-dialect";

export const promptDialectArg = z
  .enum(PROMPT_DIALECTS)
  .optional()
  .describe(
    "模型提示词方言：tag=英文 tag（质量前缀+画风触发词前置）、natural=英文短句、video=视频画面描述（只留画面可见信息）；缺省按工作流条目声明 / 底模族推断，回包会说明实际用了哪一种",
  );

const multipleArg = z
  .union([z.literal(8), z.literal(16), z.literal(32), z.literal(64)])
  .optional()
  .describe("宽高对齐倍数（8/16/32/64），仅百万像素档使用");

export const sizeArgs = {
  ratio: z
    .string()
    .optional()
    .describe('比例（16:9 / 3:4 / 1:1 …），与 clarity 一起构成尺寸；如 "16:9"'),
  clarity: z
    .string()
    .optional()
    .describe('像素档：分辨率 "1k"/"2k"/"4k"，或百万像素 "1M"/"2M"/"4M"'),
  multiple: multipleArg,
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
