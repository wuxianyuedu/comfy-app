// 本地 ComfyUI 通道的**内置 txt2img 工作流层**（尺寸折算 + 动漫向默认档
// 的 ComfyUI API 格式图）。只依赖尺寸预设与设置层，供 `comfyui.ts` 网络层使用并转出。

import {
  DEFAULT_SIZE_SPEC,
  sizeSpecDims,
  type SizePresetTable,
  type SizeSpec,
} from "~/lib/media/size-presets";

import { loadSettings, resolveTxt2ImgParams } from "./comfyui-settings";

/** 尺寸表达 → 内置 txt2img 图的宽高。
 *
 *  服务端也吃同一套尺寸表达（比例 + 分辨率 / 比例 + 百万像素 + 倍数，见
 *  `lib/size-presets`）：缺省按图片场景的默认档（3:4 1k），不写像素字面量。
 *  查表用**生效的那份**：`table` 缺省才是编译进包的默认快照，
 *  调用方（`generateImageViaComfyUI`）先 `loadSizePresetTable()` 现读 ——
 *  设置里改过的表在 comfyui 通道真的生效。 */
export function sizeDimsForImage(
  spec?: SizeSpec,
  table?: SizePresetTable,
): {
  height: number;
  width: number;
} {
  return sizeSpecDims(spec ?? DEFAULT_SIZE_SPEC, "image", table);
}

/** 动漫向默认 SDXL txt2img 图（SaveImage 输出，供 /api/view 取回）。 */
export function buildTxt2ImgWorkflow(input: {
  cfg?: number;
  checkpoint?: string;
  negative?: string;
  prompt: string;
  samplerName?: string;
  scheduler?: string;
  seed: number;
  size?: SizeSpec;
  steps?: number;
  /** 生效的尺寸表：宽高按它查，不再用编译进包的默认快照。 */
  table?: SizePresetTable;
}): unknown {
  const preset = resolveTxt2ImgParams(loadSettings());
  const ckpt = input.checkpoint ?? preset.checkpoint;
  const steps = input.steps ?? preset.steps;
  const cfg = input.cfg ?? preset.cfg;
  const samplerName = input.samplerName ?? preset.samplerName;
  const scheduler = input.scheduler ?? preset.scheduler;
  const { width, height } = sizeDimsForImage(input.size, input.table);
  return {
    "3": {
      class_type: "KSampler",
      inputs: {
        seed: input.seed,
        steps,
        cfg,
        sampler_name: samplerName,
        scheduler,
        denoise: 1,
        model: ["4", 0],
        positive: ["6", 0],
        negative: ["7", 0],
      },
    },
    "4": { class_type: "CheckpointLoaderSimple", inputs: { ckpt_name: ckpt } },
    "5": {
      class_type: "EmptyLatentImage",
      inputs: { width, height, batch_size: 1 },
    },
    "6": {
      class_type: "CLIPTextEncode",
      inputs: { text: input.prompt, clip: ["4", 1] },
    },
    "7": {
      class_type: "CLIPTextEncode",
      inputs: { text: input.negative ?? "", clip: ["4", 1] },
    },
    "8": {
      class_type: "VAEDecode",
      inputs: { samples: ["3", 0], vae: ["4", 2] },
    },
    "9": {
      class_type: "SaveImage",
      inputs: { images: ["8", 0], filename_prefix: "workshop" },
    },
  };
}
