// ── comfyui 视频提交的数值档：画幅折算 + 参数 ↔ 占位符对账（自 comfyui.ts 拆出）──
// 生图链路的尺寸 / 种子在 `-txt2img` 与设置层收口；视频通道只需要「给了就注入、
// 缺省不注入」这一小段，独立成模块让 comfyui.ts 留在网络层与运行层。

export { shouldUseLipSyncChannel, lipSyncFallbackNotice } from "~/lib/film/lip-sync";
import { loadSizePresetTable } from "~/lib/media/size-preset-fs.server";
import { sizeSpecDims, type SizeSpec } from "~/lib/media/size-presets";
import {
  collectPlaceholderTokens,
  numericParamNotes,
  type NumericPlaceholder,
} from "./comfyui-template";

/** 视频提交数值档入参读数（与 SubmitVideoInput 同名，全部可选）。 */
export type VideoNumericInput = {
  duration?: number;
  fps?: number;
  frames?: number;
  seed?: number;
  size?: SizeSpec;
};

/** 画幅按**视频场景**尺寸表折成宽高（与界面 / 成片同一张生效表）：只给 SizeSpec
 *  才算，缺省返回空对象 —— 模板自身的 width/height 默认值继续生效。 */
async function videoSizeValues(
  size?: SizeSpec,
): Promise<Partial<Record<"height" | "width", number>>> {
  if (size === undefined) {
    return {};
  }
  const dims = sizeSpecDims(size, "video", await loadSizePresetTable());
  return { height: dims.height, width: dims.width };
}

/** 拼数值档替换值，并给出「参数 ↔ 模板占位符」对账读数（缺谁多谁点名，不静默吞）。 */
export async function videoNumericParams(
  template: unknown,
  input: VideoNumericInput,
): Promise<{
  notes: Array<string>;
  numericValues: Partial<Record<NumericPlaceholder, number | undefined>>;
}> {
  const numericValues: Partial<Record<NumericPlaceholder, number | undefined>> = {
    duration: input.duration,
    fps: input.fps,
    frames: input.frames,
    seed: input.seed,
    ...(await videoSizeValues(input.size)),
  };
  const notes = numericParamNotes(collectPlaceholderTokens(template), numericValues);
  return { notes, numericValues };
}

/** 视频提交的回包读数：`paramsNote` 是「数值入参 ↔ 模板占位符」的对账提示（缺省 = 全对上）。 */
export type ComfyVideoSubmitResult = {
  lipSyncFallback?: string;
  paramsNote?: string;
  url?: string;
  via?: "lipSync" | "i2v";
};
