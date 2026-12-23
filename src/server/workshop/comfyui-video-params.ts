// ── comfyui 视频提交的数值档：画幅折算 + 参数 ↔ 占位符对账（自 comfyui.ts 拆出）──
// 生图链路的尺寸 / 种子在 `-txt2img` 与设置层收口；视频通道只需要「给了就注入、
// 缺省不注入」这一小段，独立成模块让 comfyui.ts 留在网络层与运行层。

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

/**
 * 口型通道选择判据（ISSUE 6262，纯函数）：镜头有对白音轨 **且** 配了口型工作流才走口型通道；
 * 缺任一项回落常规图生视频。口径同「缺模型落没量到」——不冒充已同步，也不凭空生成。
 */
export function shouldUseLipSyncChannel(input: {
  hasAudio: boolean;
  hasLipSyncWorkflow: boolean;
}): boolean {
  return input.hasAudio === true && input.hasLipSyncWorkflow === true;
}

/**
 * 有对白但没配口型工作流时的**可见回落读数**（ISSUE 6262）：不阻断生成，
 * 但必须能指到「这一镜的嘴没被音频驱动」。没有对白 / 配了工作流 ⇒ `null`。
 */
export function lipSyncFallbackNotice(input: {
  hasAudio: boolean;
  hasLipSyncWorkflow: boolean;
}): string | null {
  if (input.hasAudio !== true || input.hasLipSyncWorkflow === true) {
    return null;
  }
  return "本镜有对白音轨，但未配置 lipSyncWorkflow ⇒ 本镜回落图生视频，口型未同步；在 data/workshop-comfy-settings.json 配置含 {{audio}} 的口型工作流后重出即可。";
}

/** 视频提交的回包读数：`paramsNote` 是「数值入参 ↔ 模板占位符」的对账提示（缺省 = 全对上）。 */
export type ComfyVideoSubmitResult = {
  lipSyncFallback?: string;
  paramsNote?: string;
  url?: string;
  via?: "lipSync" | "i2v";
};
