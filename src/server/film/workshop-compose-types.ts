import type { FilmEncodeProfileId } from "~/lib/film/film-output";
import type { FilmAudit } from "./film-audit";

export type WorkshopComposeInput = {
  /** 音画配置：会话级 BGM / 字幕设置与 compose_final 的音频覆写合并后的结果。 */
  audio?: {
    bgmDucking?: boolean;
    bgmName?: string | null;
    bgmVolume?: number;
    dialogue?: boolean;
    loudnorm?: boolean;
    subtitleOn?: boolean;
    ttsWorkflowId?: string | null;
    wordSubtitleOn?: boolean;
  };
  encodeProfile?: FilmEncodeProfileId | undefined;
  fps?: number | undefined;
  interpolate?: boolean | undefined;
  resolution?: string | undefined;
  strict?: boolean;
  title?: string;
};

export type WorkshopMissingShot = {
  order: number;
  reason: string;
  shotId: string;
};

export type WorkshopComposeOutcome = {
  /** 成片观感自检读数：黑帧 / 冻结 / 静音秒数，随成片回包。 */
  audit?: FilmAudit | null | undefined;
  error?: string;
  filmId?: string;
  missingShots: Array<WorkshopMissingShot>;
  outputPath?: string;
  planPath: string;
  renderNote?: string;
  status: "failed" | "succeeded";
};
