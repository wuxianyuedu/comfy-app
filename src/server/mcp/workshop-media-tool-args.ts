import { z } from "zod";
import {
  isClarityLabel,
  nearestRatioPreset,
  parseRatioFromText,
  shortRatio,
  SIZE_CLARITY_PRESETS,
  SIZE_RATIO_PRESETS,
  sizeSpecFromText,
  toSizeSpec,
} from "~/lib/media/size-presets";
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

/** 比例合法写法：预设完整 label（"16:9 横屏"）或短标签（"16:9"）。与 `normalizeRatioLabel`
 *  的吸附口径一致——太离谱的自定义比例（"42:1"、"banana"）在入参校验层就报错，不静默回落。 */
const RATIO_LABELS = SIZE_RATIO_PRESETS.map((preset) => preset.label);
const RATIO_SHORT_LABELS = SIZE_RATIO_PRESETS.map((preset) => shortRatio(preset.label));

/** 清晰度合法写法：尺寸表预设（1k/2k/4k/1M/2M/4M）、自由百万像素（2.5M）、以及视频交付别名
 *  （1080p/720p/1440p/2160p/fhd，与 `~/lib/film/film-output` 的 `CLARITY_ALIASES` 同源）。
 *  区分大小写：合法的是 "2k"，"2K" 不认 —— 此前角色定妆照默认档写错大小写静默落 1k。 */
const CLARITY_ALIASES = ["1440p", "2160p", "4k", "720p", "fhd", "1080p"] as const;
const CLARITY_LABELS = SIZE_CLARITY_PRESETS.map((preset) => preset.label);

function isValidRatioLabel(text: string): boolean {
  if (RATIO_LABELS.includes(text) || RATIO_SHORT_LABELS.includes(text)) {
    return true;
  }
  const ratio = parseRatioFromText(text);
  if (ratio === null) {
    return false;
  }
  const preset = nearestRatioPreset(ratio);
  return Math.abs(preset.ratio - ratio) / ratio <= 0.25;
}

function isValidClarityLabel(text: string): boolean {
  return (
    isClarityLabel(text) || (CLARITY_ALIASES as ReadonlyArray<string>).includes(text.toLowerCase())
  );
}

const ratioArg = z
  .string()
  .optional()
  .superRefine((value, ctx) => {
    if (value !== undefined && !isValidRatioLabel(value)) {
      ctx.addIssue({
        code: "custom",
        message: `比例无效：${value}（合法取值：${RATIO_SHORT_LABELS.join(" / ")}，或预设全称 ${RATIO_LABELS.join(" / ")}，以及 2.39:1 这类邻近比例）`,
      });
    }
  })
  .describe(
    '比例（16:9 / 3:4 / 1:1 …，或预设全称「16:9 横屏」），与 clarity 一起构成尺寸；如 "16:9"',
  );

const clarityArg = z
  .string()
  .optional()
  .superRefine((value, ctx) => {
    if (value !== undefined && !isValidClarityLabel(value)) {
      ctx.addIssue({
        code: "custom",
        message: `清晰度档无效：${value}（合法取值：${CLARITY_LABELS.join(" / ")} 区分大小写，或 ${CLARITY_ALIASES.join(" / ")}，或 2.5M 这类百万像素值）`,
      });
    }
  })
  .describe(
    '像素档：分辨率 "1k"/"2k"/"4k"（区分大小写），百万像素 "1M"/"2M"/"4M"（或 2.5M），或视频别名 1080p/720p',
  );

export const sizeArgs = {
  ratio: ratioArg,
  clarity: clarityArg,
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

/** 尺寸短标签/别名的归一或回落提示，供工具回包 `warnings` 透出：
 *  合法写法里「短标签 → 预设全称」或「别名/自由值回落到某档」不再静默发生，调用方看得见实际用的档。
 *  入参已在 `ratioArg` / `clarityArg` 校验层拦住非法值，这里只覆盖合法但发生转换的情形。 */
export function sizeArgWarnings(
  args: {
    clarity?: string | undefined;
    multiple?: number | undefined;
    ratio?: string | undefined;
    size?: string | undefined;
  },
  size: SizeSpec | undefined,
): Array<string> {
  if (size === undefined) {
    return [];
  }
  const warnings: Array<string> = [];
  if (args.ratio !== undefined && args.ratio !== "" && args.ratio !== size.ratio) {
    warnings.push(`比例 "${args.ratio}" 归一为 "${size.ratio}"`);
  }
  if (args.clarity !== undefined && args.clarity !== "" && args.clarity !== size.clarity) {
    warnings.push(`清晰度 "${args.clarity}" 归一为 "${size.clarity}"`);
  }
  return warnings;
}
