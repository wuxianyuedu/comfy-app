/**
 * 镜头低草图：复用正式生图通道与同一份提示词 / 参考图 / 种子，
 * 只把画幅压到草图预设。失败返回 null 由调用方记 warn，绝不阻断正式生图——这是廉价试错层，不是判据。
 */
import "server-only";

import { synthesizeFirstFrame } from "~/lib/comfyui/firstframe";
import { previewSizeOf } from "~/lib/workshop/storyboard-quality";
import type { CharacterLora } from "~/lib/workshop/character-loras";
import type { SizeSpec } from "~/lib/media/size-presets";

export async function generateShotPreview(opts: {
  loras?: ReadonlyArray<CharacterLora> | undefined;
  negative?: string | undefined;
  projectId: string;
  prompt: string;
  referenceImages?: Array<string> | undefined;
  seed: number;
  /** 正式图目标画幅：草图沿用同一比例，只把清晰度压到 0.25M。 */
  size?: SizeSpec | null | undefined;
  userId: string;
  workflowId: string;
}): Promise<string | null> {
  try {
    const result = await synthesizeFirstFrame({
      ...(opts.loras === undefined ? {} : { loras: opts.loras }),
      negative: opts.negative,
      projectId: opts.projectId,
      prompt: opts.prompt,
      ...(opts.referenceImages === undefined ? {} : { referenceImages: opts.referenceImages }),
      seed: opts.seed,
      size: previewSizeOf({ size: opts.size ?? undefined }),
      userId: opts.userId,
      workflowId: opts.workflowId,
    });
    return result.imageUrl;
  } catch {
    return null;
  }
}
