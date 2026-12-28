/**
 * Animatic 预览序列（ISSUE #5508 / G-ANIMATIC / #5486）：纯函数层。
 *
 * 低草图 / 关键帧占位 → 可播放的镜头序列 + 临时音频挂接清单：
 *   ① 预览帧序列 `animaticPlaybackFrames`（缺预览 / 缺时长镜头跳过并给原因）；
 *   ② 临时配音 / BGM 挂接清单 `animaticOverlayCues`。
 *
 * 纯函数口径：只吃数据、吐行数组 / 数字，不碰 IO、DB、时钟；导出 MP4 / PDF 联系表等
 * 带 IO 的动作由后续切片接 ffmpeg / 文件系统，不进本模块。
 */
/** Animatic 预演消费的镜头形状（从 `Shot` 归一，缺字段当缺省）。 */
export type AnimaticShotInput = {
  /** 临时配音 / BGM 产物地址；缺省 = 无覆盖。 */
  audioUrl?: string;
  /** 对白原文（中英可混排）；空串 / 缺省 = 无台词。 */
  dialogue?: string;
  /** 本镜预演时长（秒）；非正数 = 不可播放。 */
  duration?: number;
  /** 镜头 id。 */
  id: string;
  /** 低草图 / 关键帧占位预览地址；缺省 = 不可播放。 */
  previewUrl?: string;
  /** 到下一镜的转场；末镜 / 缺省 = 无转场。 */
  transition?: string;
};

/** 一条可播放的 Animatic 帧：低草图 / 关键帧占位 + 本镜时长 + 转场。 */
export type AnimaticFrame = {
  durationSec: number;
  id: string;
  previewUrl: string;
  transition?: string;
};

/** 预览序列计划：可播放帧 + 被跳过镜头及其原因（不静默跳过）。 */
export type AnimaticPlaybackPlan = {
  frames: Array<AnimaticFrame>;
  skipped: Array<{ id: string; reason: string }>;
};

/**
 * 低草图 / 关键帧占位 → 预览帧序列：按调用方保证的镜头顺序产帧，缺预览 / 缺时长
 * 的镜头不进帧、给原因。`transition` 回填到帧上（末镜 / 无转场为缺省）。
 */
export function animaticPlaybackFrames(
  shots: ReadonlyArray<AnimaticShotInput>,
): AnimaticPlaybackPlan {
  const frames: Array<AnimaticFrame> = [];
  const skipped: Array<{ id: string; reason: string }> = [];
  for (const shot of shots) {
    const previewUrl = shot.previewUrl;
    const hasPreview = typeof previewUrl === "string" && previewUrl !== "";
    const duration = shot.duration;
    const hasDuration = typeof duration === "number" && Number.isFinite(duration) && duration > 0;
    if (!hasPreview) {
      skipped.push({ id: shot.id, reason: "missing-preview" });
      continue;
    }
    if (!hasDuration) {
      skipped.push({ id: shot.id, reason: "invalid-duration" });
      continue;
    }
    const frame: AnimaticFrame = { durationSec: duration, id: shot.id, previewUrl };
    if (typeof shot.transition === "string" && shot.transition !== "") {
      frame.transition = shot.transition;
    }
    frames.push(frame);
  }
  return { frames, skipped };
}

/** Animatic 总时长 = 可播放帧时长之和（被跳过的镜头不计入）。 */
export function animaticTotalDurationSec(frames: ReadonlyArray<AnimaticFrame>): number {
  return frames.reduce((sum, frame) => sum + frame.durationSec, 0);
}

/** 临时配音 / BGM 挂接清单：带 `dialogue` / `audioUrl` 的镜头生成一条覆盖节拍；无覆盖的跳过。 */
export type AnimaticOverlayCue = {
  audioUrl?: string | undefined;
  dialogue?: string;
  shotId: string;
};

export function animaticOverlayCues(
  shots: ReadonlyArray<AnimaticShotInput>,
): Array<AnimaticOverlayCue> {
  const cues: Array<AnimaticOverlayCue> = [];
  for (const shot of shots) {
    const dialogue = (shot.dialogue ?? "").trim();
    const hasDialogue = dialogue !== "";
    const hasAudio = typeof shot.audioUrl === "string" && shot.audioUrl !== "";
    if (!hasDialogue && !hasAudio) {
      continue;
    }
    const cue: AnimaticOverlayCue = { shotId: shot.id };
    if (hasDialogue) {
      cue.dialogue = dialogue;
    }
    if (hasAudio) {
      cue.audioUrl = shot.audioUrl;
    }
    cues.push(cue);
  }
  return cues;
}
