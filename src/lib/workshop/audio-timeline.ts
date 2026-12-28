/**
 * 音频制作链纯函数层（ISSUE #5510 / G-AUDIO / #5486）：分轨 + 响度 + 口型时间轴数据层。
 *
 *   ① 对白分轨：`audioDialogueTracks`（镜头 → 口型 / 字幕同源的时间轴）；
 *   ② 响度判据：`loudnessVerdict`（实测 LUFS vs 可配置目标，默认 -14，缺实测落 unmeasured）。
 *
 * 纯函数口径：只吃数据、吐行数组 / 结论，不碰 IO、DB、时钟；TTS / 口型生成走现有模型通道，
 * 分轨导出与 ffmpeg 响度处理（loudnorm）由后续切片接线。
 */
/** 对白分轨条目：来自一镜的台词内容 + 口型 / 字幕同源的时间跨度。 */
export type AudioDialogueTrack = {
  audioUrl?: string | undefined;
  dialogue: string;
  endSec: number;
  shotId: string;
  startSec: number;
};

/** 口型 / 字幕时间轴消费的镜头形状（从 `Shot` 归一，缺字段当缺省）。 */
export type AudioShotInput = {
  /** 临时配音 / BGM 产物地址。 */
  audioUrl?: string;
  /** 对白原文（中英可混排）；空串 / 缺省 = 无台词。 */
  dialogue?: string;
  /** 本镜时长（秒）；口型时间轴与字幕时间码共用。 */
  duration?: number;
  /** 镜头 id。 */
  id: string;
};

/** 成片响度状态：达标 / 低于目标待归一 / 没实测到（不冒充达标）。 */
export type LoudnessStatus = "met" | "needs-normalize" | "unmeasured";

export type LoudnessVerdict = {
  measuredLufs: number | null;
  status: LoudnessStatus;
  /** 可配置目标；默认 -14 LUFS。 */
  targetLufs: number;
};

/** 默认响度归一目标（商业平台硬要求口径）。 */
export const DEFAULT_LOUDNESS_TARGET_LUFS = -14;

/** 响度达标容差（LUFS），超出视为待归一。 */
export const LOUDNESS_TOLERANCE_LUFS = 0.5;

/**
 * 对白分轨：带台词且时长合法的镜头生成一条分轨条目；台词去空白、时长不合法跳过。
 * `startSec / endSec` 是本镜内的口型 / 字幕时间跨度；多镜展开顺序由调用方保证。
 */
export function audioDialogueTracks(
  shots: ReadonlyArray<AudioShotInput>,
): Array<AudioDialogueTrack> {
  const tracks: Array<AudioDialogueTrack> = [];
  for (const shot of shots) {
    const dialogue = (shot.dialogue ?? "").trim();
    const duration = shot.duration;
    const endSec =
      typeof duration === "number" && Number.isFinite(duration) && duration > 0 ? duration : 0;
    if (dialogue === "" || endSec <= 0) {
      continue;
    }
    tracks.push({ audioUrl: shot.audioUrl, dialogue, endSec, shotId: shot.id, startSec: 0 });
  }
  return tracks;
}

/**
 * 响度判据：没实测 → unmeasured（不判）；实测在目标 ± 容差内 → met；低于目标 → needs-normalize。
 */
export function loudnessVerdict(
  measuredLufs: number | null | undefined,
  targetLufs: number = DEFAULT_LOUDNESS_TARGET_LUFS,
): LoudnessVerdict {
  if (typeof measuredLufs !== "number" || !Number.isFinite(measuredLufs)) {
    return { measuredLufs: null, status: "unmeasured", targetLufs };
  }
  const withinTolerance =
    measuredLufs >= targetLufs - LOUDNESS_TOLERANCE_LUFS &&
    measuredLufs <= targetLufs + LOUDNESS_TOLERANCE_LUFS;
  const status: LoudnessStatus = withinTolerance ? "met" : "needs-normalize";
  return { measuredLufs, status, targetLufs };
}
