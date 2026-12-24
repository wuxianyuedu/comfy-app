import type { FilmAudit } from "./film-audit";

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
};

export type ComposeFilmResult = {
  audit: FilmAudit | null;
  status: "done" | "failed";
};
