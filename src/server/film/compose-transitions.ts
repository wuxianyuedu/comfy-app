/**
 * 成片转场的纯规划与 ffmpeg 参数构造：
 * 镜头的 `transition` 与下一镜的转场（cut / dissolve / fade）；
 * 尾帧接力链上的镜头强制硬切；整片首尾淡入淡出只在首镜 / 末镜做一次。
 */
import { clamp } from "~/lib/clamp";
import { filmVideoEncodeArgs, type FilmEncodeProfileId } from "~/lib/film/film-output";
import { SHOT_PARAM_KEYS } from "~/lib/film/shot-params";
import { asRecord } from "~/lib/is-record";
import { fixed } from "~/lib/number-format";
import type { Transition } from "~/lib/workshop/types";
import { TRANSITIONS } from "~/lib/workshop/types";

/** 叠化过渡时长（秒），占下一镜开头。 */
export const DISSOLVE_DURATION_SEC = 0.5;
/** 镜间淡入淡出插入的黑场时长（秒）。 */
export const FADE_BLACK_DURATION_SEC = 0.4;
/** 镜间黑场两侧的淡出 / 淡入时长（秒）。 */
export const FADE_BLACK_EDGE_SEC = 0.2;
/** 整片首尾各一次的淡入 / 淡出时长（秒）。 */
export const FILM_EDGE_FADE_SEC = 0.5;

/** 把外来值收窄为受控转场词表；脏值或缺省按默认硬切。 */
export function normalizeTransition(value: unknown): Transition {
  for (const candidate of TRANSITIONS) {
    if (candidate === value) {
      return candidate;
    }
  }
  return "cut";
}

/** `filmShot.params.transition` 的唯一读法（与下一镜的转场）。 */
export function transitionOfParams(params: unknown): Transition {
  return normalizeTransition(asRecord(params)?.["transition"]);
}

/** `filmShot.params.continuityFromShotId`：非空字符串才算尾帧接力链上的镜头。 */
export function continuityFromOfParams(params: unknown): string | null {
  const value = asRecord(params)?.[SHOT_PARAM_KEYS.continuityFromShotId];
  return typeof value === "string" && value !== "" ? value : null;
}

export type BoundaryTransition = {
  effective: Transition;
  forcedCutByContinuity: boolean;
  requested: Transition;
};

/** 逐边界（第 i 镜 → 第 i+1 镜）定出生效转场；下一镜是尾帧接力链镜头时强制 cut。 */
export function planBoundaryTransitions(
  shots: ReadonlyArray<{ params: unknown }>,
): Array<BoundaryTransition> {
  const result: Array<BoundaryTransition> = [];
  for (let index = 0; index + 1 < shots.length; index += 1) {
    const requested = transitionOfParams(shots[index]?.params);
    const continuity = continuityFromOfParams(shots[index + 1]?.params) !== null;
    result.push({
      effective: continuity ? "cut" : requested,
      forcedCutByContinuity: continuity && requested !== "cut",
      requested,
    });
  }
  return result;
}

/** 叠化实际重叠秒数：不超过两侧可用时长，极短镜头不会产出非法时长。 */
export function dissolveOverlap(prevDuration: number, nextDuration: number): number {
  const prev = Math.max(0, prevDuration);
  const next = Math.max(0, nextDuration);
  const cap = Math.min(prev, next);
  if (!Number.isFinite(cap) || cap <= 0) {
    return 0;
  }
  return Math.min(DISSOLVE_DURATION_SEC, cap);
}

/** 两个已合并片段经过一次转场后的合计时长（用于拼装与期望时长）。 */
export function mergeTransitionDuration(
  prevDuration: number,
  nextDuration: number,
  transition: Transition,
): number {
  if (transition === "dissolve") {
    return prevDuration + nextDuration - dissolveOverlap(prevDuration, nextDuration);
  }
  if (transition === "fade") {
    return prevDuration + nextDuration + FADE_BLACK_DURATION_SEC;
  }
  return prevDuration + nextDuration;
}

/** 整片时间线：每镜起点（秒），与转场规划同一口径。 */
export function shotTimelineStarts(
  shotDurations: ReadonlyArray<number>,
  boundaries: ReadonlyArray<BoundaryTransition>,
): Array<number> {
  const starts: Array<number> = [];
  let finished = 0;
  let groupDuration = 0;
  for (let index = 0; index < shotDurations.length; index += 1) {
    const duration = Math.max(0, shotDurations[index] ?? 0);
    if (index === 0) {
      starts.push(0);
      groupDuration = duration;
      continue;
    }
    const transition = boundaries[index - 1]?.effective ?? "cut";
    if (transition === "cut") {
      finished += groupDuration;
      starts.push(finished);
      groupDuration = duration;
      continue;
    }
    if (transition === "fade") {
      groupDuration += FADE_BLACK_DURATION_SEC;
      starts.push(finished + groupDuration);
      groupDuration += duration;
      continue;
    }
    const overlap = dissolveOverlap(groupDuration, duration);
    groupDuration -= overlap;
    starts.push(finished + groupDuration);
    groupDuration += duration;
  }
  return starts;
}

/** 整片期望时长（秒）：硬切相加、叠化扣重叠、黑场转场加间隔。 */
export function filmDurationOf(
  shotDurations: ReadonlyArray<number>,
  boundaries: ReadonlyArray<BoundaryTransition>,
): number {
  let finished = 0;
  let groupDuration = 0;
  for (let index = 0; index < shotDurations.length; index += 1) {
    const duration = Math.max(0, shotDurations[index] ?? 0);
    if (index === 0) {
      groupDuration = duration;
      continue;
    }
    const transition = boundaries[index - 1]?.effective ?? "cut";
    if (transition === "cut") {
      finished += groupDuration;
      groupDuration = duration;
    } else {
      groupDuration = mergeTransitionDuration(groupDuration, duration, transition);
    }
  }
  return finished + groupDuration;
}

/** 音视频滤镜里统一的音频归一化片段，保证 acrossfade / concat 两侧声道与采样率一致。 */
function normalizedAudioLabel(inputIndex: number, outLabel: string): string {
  return (
    `[${inputIndex}:a]aresample=48000,` +
    `aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS[${outLabel}]`
  );
}

const AUDIO_ENCODE_ARGS = ["-c:a", "aac", "-b:a", "128k", "-ar", "48000", "-ac", "2"];

function dissolveFilters(opts: {
  firstDuration: number;
  secondDuration: number;
  withAudio: boolean;
}): Array<string> {
  const { firstDuration, secondDuration, withAudio } = opts;
  const overlap = dissolveOverlap(firstDuration, secondDuration);
  const offset = Math.max(0, firstDuration - overlap);
  const filters = [
    "[0:v]settb=AVTB,setpts=PTS-STARTPTS[v0]",
    "[1:v]settb=AVTB,setpts=PTS-STARTPTS[v1]",
    `[v0][v1]xfade=transition=fade:duration=${fixed(overlap, 2) ?? "0"}:offset=${fixed(offset, 2) ?? "0"}[vout]`,
  ];
  if (withAudio) {
    filters.push(normalizedAudioLabel(0, "a0"));
    filters.push(normalizedAudioLabel(1, "a1"));
    filters.push(`[a0][a1]acrossfade=d=${fixed(overlap, 2) ?? "0"}[aout]`);
  }
  return filters;
}

function fadeBlackFilters(opts: {
  firstDuration: number;
  secondDuration: number;
  withAudio: boolean;
}): Array<string> {
  const { firstDuration, secondDuration, withAudio } = opts;
  const outDuration = clamp(firstDuration, 0, FADE_BLACK_EDGE_SEC);
  const inDuration = clamp(secondDuration, 0, FADE_BLACK_EDGE_SEC);
  const outStart = Math.max(0, firstDuration - outDuration);
  const filters = [
    `[0:v]fade=t=out:st=${fixed(outStart, 2) ?? "0"}:d=${fixed(outDuration, 2) ?? "0"},` +
      `tpad=stop_mode=add:stop_duration=${fixed(FADE_BLACK_DURATION_SEC, 2) ?? "0"}:color=black[v0]`,
    `[1:v]fade=t=in:st=0:d=${fixed(inDuration, 2) ?? "0"}[v1]`,
    "[v0][v1]concat=n=2:v=1:a=0[vout]",
  ];
  if (withAudio) {
    filters.push(normalizedAudioLabel(0, "a0"));
    filters.push(
      `anullsrc=r=48000:cl=stereo,aformat=sample_fmts=fltp:channel_layouts=stereo,` +
        `atrim=0:${fixed(FADE_BLACK_DURATION_SEC, 2) ?? "0"}[sil]`,
    );
    filters.push(normalizedAudioLabel(1, "a1"));
    filters.push("[a0][sil][a1]concat=n=3:v=0:a=1[aout]");
  }
  return filters;
}

/** 相邻两片段的一次转场合并参数（叠化 xfade / 黑场 fade），一次只吃两路输入。 */
export function buildTransitionMergeArgs(opts: {
  encodeProfile?: FilmEncodeProfileId | undefined;
  first: string;
  firstDuration: number;
  out: string;
  second: string;
  secondDuration: number;
  transition: Exclude<Transition, "cut">;
  withAudio: boolean;
}): Array<string> {
  const { first, firstDuration, out, second, secondDuration, transition, withAudio } = opts;
  const filters =
    transition === "dissolve"
      ? dissolveFilters({ firstDuration, secondDuration, withAudio })
      : fadeBlackFilters({ firstDuration, secondDuration, withAudio });
  return [
    "-y",
    "-i",
    first,
    "-i",
    second,
    "-filter_complex",
    filters.join(";"),
    "-map",
    "[vout]",
    ...(withAudio ? ["-map", "[aout]", ...AUDIO_ENCODE_ARGS] : ["-an"]),
    ...filmVideoEncodeArgs(opts.encodeProfile),
    "-movflags",
    "+faststart",
    out,
  ];
}

/** 片段拼装清单：全硬切沿用快路径（concat copy）；有转场时重编码成统一流参数。 */
export function buildConcatArgs(opts: {
  encodeProfile?: FilmEncodeProfileId | undefined;
  listPath: string;
  out: string;
  transitions: boolean;
  withAudio: boolean;
}): Array<string> {
  const { listPath, out, transitions, withAudio } = opts;
  if (!transitions) {
    return ["-y", "-f", "concat", "-safe", "0", "-i", listPath, "-c", "copy", out];
  }
  return [
    "-y",
    "-f",
    "concat",
    "-safe",
    "0",
    "-i",
    listPath,
    ...filmVideoEncodeArgs(opts.encodeProfile),
    "-movflags",
    "+faststart",
    ...(withAudio ? AUDIO_ENCODE_ARGS : ["-an"]),
    out,
  ];
}
