/**
 * 素材库生成面板的「宽高比 + 分辨率档」尺寸口径（维度 A · Stage 1）。
 *
 * 只复用工坊已有的尺寸表达（`lib/media/size-presets` 的比例预设 + 分辨率档），
 * 不在工作流里新造端口：
 *   · 远端通道 → 折进 `apiGenerateImage` 的 `aspectRatio` / `resolution`；
 *   · 本地通道 → 折进 `buildLibraryWorkflowInput` 的 `size`（`SizeSpec`），落点仍由
 *     作者连线决定（封装层负责折算宽高 / 比例 / 分辨率档，见 `workflow-encapsulation`）。
 * 五库（服饰 / 装饰 / 特效 / 脸 / 风格）共用这一份换算与选项表，避免在各生成 hook 里
 * 重复拼字段（硬规则 20）。本模块无 React、无副作用，可直接单测。
 */
import {
  DEFAULT_ALIGN_MULTIPLE,
  RESOLUTION_TIERS,
  SIZE_RATIO_PRESETS,
  shortRatio,
  type SizeSpec,
} from "~/lib/media/size-presets";

/** 尺寸两参数在 `generationParams` 里的键，与工坊表单值同名（`aspect-ratio` / `resolution`）。 */
export const RESEARCH_ASPECT_KEY = "aspect-ratio";
export const RESEARCH_RESOLUTION_KEY = "resolution";

/** 读出来的尺寸值（未选 = 空串）。 */
export type ResearchSizeValue = {
  aspectRatio: string;
  resolution: string;
};

/** 比例芯片可选项：`value` 存工坊用的整条预设 label（尺寸表行键），`label` 显示短标签。 */
export const RESEARCH_ASPECT_OPTIONS: ReadonlyArray<{ label: string; value: string }> =
  SIZE_RATIO_PRESETS.map((preset) => ({ label: shortRatio(preset.label), value: preset.label }));

/** 分辨率档可选项：档位名（"1k" / "2k" / "4k"）既是显示值也是落库值。 */
export const RESEARCH_RESOLUTION_OPTIONS: ReadonlyArray<{ label: string; value: string }> =
  RESOLUTION_TIERS.map((tier) => ({ label: tier, value: tier }));

/** 默认宽高比：竖屏 3:4（动漫立绘常用，且 3:4 无方位后缀、与表行键同值）。 */
export const RESEARCH_DEFAULT_ASPECT = "3:4";
/** 默认分辨率档：清晰度目录首档（1k）。 */
export const RESEARCH_DEFAULT_RESOLUTION: string = RESOLUTION_TIERS[0];

/** 从结构化生成参数里读尺寸；缺省键按空串。 */
export function readResearchSize(params: Readonly<Record<string, string>>): ResearchSizeValue {
  return {
    aspectRatio: params[RESEARCH_ASPECT_KEY] ?? "",
    resolution: params[RESEARCH_RESOLUTION_KEY] ?? "",
  };
}

/**
 * 远端 `apiGenerateImage` 的尺寸字段：未选定的键不下发（回落服务端默认），
 * 保持「没选 = 和以前一样」的语义。
 */
export function researchRemoteSize(params: Readonly<Record<string, string>>): {
  aspectRatio?: string;
  resolution?: string;
} {
  const { aspectRatio, resolution } = readResearchSize(params);
  return {
    ...(aspectRatio === "" ? {} : { aspectRatio }),
    ...(resolution === "" ? {} : { resolution }),
  };
}

/**
 * 本地工作流封装的尺寸 `SizeSpec`：至少选定比例才带（比例是尺寸表行键，缺了无法换算）；
 * 分辨率缺省取首档。作者没连尺寸口时封装层把这值归入 unmatched，不影响其余参数。
 */
export function researchLocalSize(params: Readonly<Record<string, string>>): SizeSpec | undefined {
  const { aspectRatio, resolution } = readResearchSize(params);
  if (aspectRatio === "") {
    return undefined;
  }
  return {
    clarity: resolution === "" ? RESEARCH_DEFAULT_RESOLUTION : resolution,
    multiple: DEFAULT_ALIGN_MULTIPLE,
    ratio: aspectRatio,
  };
}

/** 配方显示用：把尺寸两参数折成一句「16:9 · 2k」；两键全空 → null。 */
export function describeResearchSize(params: Readonly<Record<string, string>>): string | null {
  const { aspectRatio, resolution } = readResearchSize(params);
  const parts: Array<string> = [];
  if (aspectRatio !== "") {
    parts.push(shortRatio(aspectRatio));
  }
  if (resolution !== "") {
    parts.push(resolution);
  }
  return parts.length === 0 ? null : parts.join(" · ");
}
