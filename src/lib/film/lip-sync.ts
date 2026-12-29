/**
 * 逐镜口型同步通道的跨端口径（纯函数，无 IO）：
 * 模式归一 / 工作流是否声明 `{{audio}}` 占位 / 成片口型覆盖汇总。
 */
import { asRecord } from "~/lib/is-record";

export const LIP_SYNC_MODES = ["auto", "on", "off"] as const;
export type LipSyncMode = (typeof LIP_SYNC_MODES)[number];
export const DEFAULT_LIP_SYNC_MODE: LipSyncMode = "auto";

/** 镜头口型开关：缺省 / 脏值一律 auto（沿用「有对白且配了口型工作流」的现行判定）。 */
export function normalizeLipSyncMode(raw: unknown): LipSyncMode {
  return raw === "on" || raw === "off" ? raw : "auto";
}

/** 工作流模板（API / UI 图或 JSON 文本）是否声明了 `{{audio}}` 占位。 */
export function hasAudioPlaceholder(raw: unknown): boolean {
  if (typeof raw === "string") {
    return raw.includes("{{audio}}");
  }
  try {
    return JSON.stringify(raw ?? null).includes("{{audio}}");
  } catch {
    /* catch-ignore: 不可序列化的外来模板按「没有 audio 占位」处理，不阻断调用方 */
    return false;
  }
}

export type LipSyncCoverage = {
  /** 有对白且确实走了口型通道的镜头数。 */
  coveredShots: number;
  /** 有对白的镜头总数。 */
  dialogueShots: number;
  /** 有对白但未走口型通道的镜头数（关闭 / 未配置 / 回落）。 */
  missedShots: number;
};

/** 成片口型覆盖读数：只数有对白的镜头，`videoVia=lipSync` 才算走上口型通道。 */
export function lipSyncCoverageOf(shots: ReadonlyArray<{ params: unknown }>): LipSyncCoverage {
  let dialogueShots = 0;
  let coveredShots = 0;
  for (const shot of shots) {
    const rec = asRecord(shot.params);
    if (rec === null) {
      continue;
    }
    const dialogue = typeof rec["dialogue"] === "string" ? rec["dialogue"].trim() : "";
    if (dialogue === "") {
      continue;
    }
    dialogueShots += 1;
    if (rec["videoVia"] === "lipSync") {
      coveredShots += 1;
    }
  }
  return { coveredShots, dialogueShots, missedShots: dialogueShots - coveredShots };
}

/**
 * 口型通道选择判据（ISSUE 6262）：镜头有对白音轨 **且** 配了口型工作流才走口型通道；
 * 逐镜 mode=off 强制关闭，缺音频或工作流回落常规图生视频。
 */
export function shouldUseLipSyncChannel(input: {
  hasAudio: boolean;
  hasLipSyncWorkflow: boolean;
  mode?: LipSyncMode;
}): boolean {
  if (input.mode === "off") {
    return false;
  }
  return input.hasAudio === true && input.hasLipSyncWorkflow === true;
}

/**
 * 有对白但没配口型工作流 / 逐镜关闭时的**可见回落读数**（ISSUE 6262）：不阻断生成，
 * 但必须能指到「这一镜的嘴没被音频驱动」。没有对白且非手动关闭 ⇒ `null`。
 */
export function lipSyncFallbackNotice(input: {
  hasAudio: boolean;
  hasLipSyncWorkflow: boolean;
  mode?: LipSyncMode;
}): string | null {
  if (input.mode === "off") {
    return input.hasAudio === true
      ? "已手动关闭口型同步：本镜走图生视频，口型未由音频驱动。"
      : null;
  }
  if (input.mode === "on") {
    if (input.hasAudio !== true) {
      return "本镜已开启口型同步，但没有对白音轨 ⇒ 走图生视频，口型未同步。";
    }
    if (input.hasLipSyncWorkflow !== true) {
      return "本镜已开启口型同步，但未配置口型工作流 ⇒ 走图生视频，口型未同步；在成片配置或全局设置里选择含 {{audio}} 的口型工作流后重出即可。";
    }
    return null;
  }
  if (input.hasAudio !== true || input.hasLipSyncWorkflow === true) {
    return null;
  }
  return "本镜有对白音轨，但未配置 lipSyncWorkflow ⇒ 本镜回落图生视频，口型未同步；在成片配置或 data/workshop-comfy-settings.json 配置含 {{audio}} 的口型工作流后重出即可。";
}
