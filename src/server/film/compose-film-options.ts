import type { FilmAudit } from "./film-audit";
import type { FilmEncodeProfileId } from "~/lib/film/film-output";

export type ComposeFilmAudioOptions = {
  /** BGM 闪避（对白下自动衰减）；默认 true。 */
  bgmDucking?: boolean;
  /** BGM 淡入秒数；缺省取影片设置。 */
  bgmFadeIn?: number;
  /** BGM 淡出秒数；缺省取影片设置。 */
  bgmFadeOut?: number;
  /** BGM 是否循环铺满成片；缺省取影片设置。 */
  bgmLoop?: boolean;
  /** BGM 音量倍率；缺省取影片设置。 */
  bgmVolume?: number;
  /** 是否混入逐镜对白轨；默认 true。 */
  dialogue?: boolean;
  /** 混音后加 loudnorm（-16 LUFS / EBU 响度）；默认 true。 */
  loudnorm?: boolean;
};

export type ComposeFilmOptions = {
  audio?: ComposeFilmAudioOptions;
  /** 编码档：缺省母版档（crf 17 / preset slow），review 为审片档（crf 20 / medium）。 */
  encodeProfile?: FilmEncodeProfileId;
  /** 显式要求运动插帧（minterpolate）；默认 false，按输出 fps 做帧保持。 */
  interpolate?: boolean;
};

export type ComposeFilmResult = {
  audit: FilmAudit | null;
  status: "done" | "failed";
};
