// 视觉评审模型选择：只认显式声明图片输入能力的启用模型；没有就返回 null，不回落主文本模型。
import type { LLMConfig, RemoteModelEntry } from "./types";

/** 模型条目是否具备视觉评审能力：显式 `inputTypes` 含 image，且输出文本（或未标注时不是图像/视频用途）。 */
export function isVisionCapableModel(entry: RemoteModelEntry): boolean {
  if (entry.enabled === false) {
    return false;
  }
  const inputs = entry.inputTypes ?? [];
  if (!inputs.includes("image")) {
    return false;
  }
  const outputs = entry.outputTypes ?? [];
  if (outputs.length > 0) {
    return outputs.includes("text");
  }
  return entry.kind !== "image" && entry.kind !== "video";
}

/**
 * 选视觉评审模型名：优先级 = 调用方显式指定 → 候选中具备显式图像输入能力的模型。
 * 没有任何可确认支持图片输入的模型时返回 null（调用方据此报「无法做视觉评审」），
 * 不再把主文本模型当成多模态模型使用。仅挑名字；连接参数由 `getVisionLLMConfig` 回查。
 */
export function pickVisionModelName(
  cfg: LLMConfig,
  override?: { visionModel?: string | null },
): string | null {
  const explicit = override?.visionModel?.trim();
  if (explicit !== undefined && explicit !== "") {
    const entry = cfg.extraModels?.find((candidate) => candidate.name === explicit);
    return entry !== undefined && isVisionCapableModel(entry) ? explicit : null;
  }
  const entry = cfg.extraModels?.find((candidate) => isVisionCapableModel(candidate));
  return entry?.name ?? null;
}
