import type { FilmAudit } from "./film-audit";

export type ComposeFilmAudioOptions = {
  /** BGM 闪避（对白下自动衰减）；默认 true。 */
  bgmDucking?: boolean;
  /** BGM 音量倍率；缺省沿 ffmpeg 原值。 */
  bgmVolume?: number;
  /** 是否混入逐镜对白轨；默认 true。 */
  dialogue?: boolean;
  /** 混音后加 loudnorm（-16 LUFS）；默认 false。 */
  loudnorm?: boolean;
};

export type ComposeFilmOptions = {
  audio?: ComposeFilmAudioOptions;
};

export type ComposeFilmResult = {
  audit: FilmAudit | null;
  status: "done" | "failed";
};
