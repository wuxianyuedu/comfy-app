/**
 * 成片交付规格与编码预设（纯函数，前后端共用）：
 *   · 成片默认规格：16:9 / 1080p / 24 fps（视频模型仍按 16 fps / 49 帧生成，成片 24 fps 时间轴做帧保持）；
 *   · 母版档（master）与审片档（review）两档 x264 编码参数；
 *   · 项目级画幅表达 `{ ratio, clarity, fps }` 的归一与到 `SizeSpec` 的换算。
 */
import {
  SIZE_RATIO_PRESETS,
  nearestRatioPreset,
  parseRatioFromText,
  isClarityLabel,
  sizeSpecSummary,
  toSizeSpec,
  type SizeSpec,
} from "~/lib/media/size-presets";
import { asRecord } from "~/lib/is-record";

/** 成片交付规格（项目级）：比例预设 label / 清晰度标签（含 1080p）/ 输出帧率；
 *  `upscaleToTarget` 为真时合成阶段按 lanczos 放大到目标分辨率并纳入交付自检。 */
export type FilmOutputSpec = {
  clarity: string;
  fps: number;
  ratio: string;
  upscaleToTarget?: boolean;
};

/** 缺省成片母版规格：16:9 / 1080p / 24 fps。 */
export const DEFAULT_FILM_OUTPUT_SPEC: FilmOutputSpec = {
  clarity: "1080p",
  fps: 24,
  ratio: "16:9 横屏",
};

/** 视频模型生成侧帧率（仍按 16 fps 产出片段，成片阶段按输出 fps 帧保持）。 */
export const DEFAULT_SHOT_GENERATION_FPS = 16;

/** 逐镜视频生成的默认帧数（约 3 秒 @16 fps）。 */
export const DEFAULT_FILM_FRAMES_PER_SHOT = 49;

/** 1080p 是视频交付常用档，但尺寸表只有 1k/2k/4k 三档；用等价像素表达换算。 */
const FULL_HD_CLARITY = "2.0736M";
const FULL_HD_MULTIPLE = 8;

const CLARITY_ALIASES: Record<string, string> = {
  "1440p": "2k",
  "2160p": "4k",
  "4k": "4k",
  "720p": "1k",
  fhd: "1080p",
  "1080p": "1080p",
};

/** 编码档（数据只此一处）：母版 / 审片两档，默认母版。 */
export type FilmEncodeProfile = {
  crf: number;
  id: "master" | "review";
  label: string;
  preset: string;
};

export const FILM_ENCODE_PROFILES = {
  master: { crf: 17, id: "master", label: "母版档", preset: "slow" },
  review: { crf: 20, id: "review", label: "审片档", preset: "medium" },
} as const satisfies Record<string, FilmEncodeProfile>;

export type FilmEncodeProfileId = keyof typeof FILM_ENCODE_PROFILES;
export const DEFAULT_FILM_ENCODE_PROFILE: FilmEncodeProfileId = "master";

/** 外来值（选项 / 持久化）→ 编码档；只认 review，其余回落母版。 */
export function filmEncodeProfileOf(raw: unknown): FilmEncodeProfile {
  return raw === "review"
    ? FILM_ENCODE_PROFILES.review
    : FILM_ENCODE_PROFILES[DEFAULT_FILM_ENCODE_PROFILE];
}

/** x264 视频编码参数：显式写 crf / preset（原先只有 libx264 默认值）。 */
export function filmVideoEncodeArgs(raw?: unknown): Array<string> {
  const profile = filmEncodeProfileOf(raw);
  return [
    "-c:v",
    "libx264",
    "-crf",
    String(profile.crf),
    "-preset",
    profile.preset,
    "-pix_fmt",
    "yuv420p",
  ];
}

function textOf(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeRatio(raw: unknown): string {
  const text = textOf(raw);
  if (text === "") {
    return DEFAULT_FILM_OUTPUT_SPEC.ratio;
  }
  const exact = SIZE_RATIO_PRESETS.find((preset) => preset.label === text);
  if (exact !== undefined) {
    return exact.label;
  }
  const ratio = parseRatioFromText(text);
  if (ratio === null) {
    return DEFAULT_FILM_OUTPUT_SPEC.ratio;
  }
  const nearest = nearestRatioPreset(ratio);
  return Math.abs(nearest.ratio - ratio) / ratio <= 0.25
    ? nearest.label
    : DEFAULT_FILM_OUTPUT_SPEC.ratio;
}

function normalizeClarity(raw: unknown): string {
  const text = textOf(raw);
  if (text === "") {
    return DEFAULT_FILM_OUTPUT_SPEC.clarity;
  }
  const lowered = text.toLowerCase();
  const alias = CLARITY_ALIASES[lowered];
  if (alias !== undefined) {
    return alias;
  }
  return isClarityLabel(text) ? text : DEFAULT_FILM_OUTPUT_SPEC.clarity;
}

function normalizeFps(raw: unknown): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    return DEFAULT_FILM_OUTPUT_SPEC.fps;
  }
  const fps = Math.floor(raw);
  return fps >= 1 && fps <= 120 ? fps : DEFAULT_FILM_OUTPUT_SPEC.fps;
}

/** 外来项目规格 → 受控成片规格（缺键 / 脏值回落默认 16:9 / 1080p / 24 fps）。 */
export function normalizeFilmOutputSpec(raw: unknown): FilmOutputSpec {
  const rec = asRecord(raw);
  if (rec === null) {
    return { ...DEFAULT_FILM_OUTPUT_SPEC };
  }
  return {
    clarity: normalizeClarity(rec["clarity"]),
    fps: normalizeFps(rec["fps"]),
    ratio: normalizeRatio(rec["ratio"]),
    ...(rec["upscaleToTarget"] === true ? { upscaleToTarget: true } : {}),
  };
}

/** 成片规格 → 尺寸表达（1080p / 720p 等视频别名按等价像素表达换算；其余走尺寸表）。 */
export function filmOutputToSizeSpec(raw: unknown): SizeSpec {
  const output = normalizeFilmOutputSpec(raw);
  const alias = CLARITY_ALIASES[output.clarity.toLowerCase()] ?? output.clarity;
  if (output.clarity === "1080p" || alias === FULL_HD_CLARITY) {
    return toSizeSpec({
      clarity: FULL_HD_CLARITY,
      multiple: FULL_HD_MULTIPLE,
      ratio: output.ratio,
    });
  }
  return toSizeSpec({ clarity: alias, multiple: 64, ratio: output.ratio });
}

/** 成片 `SizeSpec` 入参归一：允许 clarity 用 "1080p" / "720p" 等交付别名；缺省项按默认成片规格补齐。 */
export function resolveFilmSizeSpec(raw: unknown): SizeSpec {
  if (raw === undefined || raw === null) {
    return filmOutputToSizeSpec(DEFAULT_FILM_OUTPUT_SPEC);
  }
  const rec = asRecord(raw);
  if (rec === null) {
    return toSizeSpec(raw);
  }
  const ratio = textOf(rec["ratio"]) === "" ? DEFAULT_FILM_OUTPUT_SPEC.ratio : rec["ratio"];
  const clarity = textOf(rec["clarity"]) === "" ? DEFAULT_FILM_OUTPUT_SPEC.clarity : rec["clarity"];
  const clarityText = textOf(clarity);
  if (CLARITY_ALIASES[clarityText.toLowerCase()] === undefined && isClarityLabel(clarityText)) {
    return toSizeSpec({
      ratio,
      clarity: clarityText,
      multiple: typeof rec["multiple"] === "number" ? rec["multiple"] : 64,
    });
  }
  return filmOutputToSizeSpec({ clarity, fps: DEFAULT_FILM_OUTPUT_SPEC.fps, ratio });
}

/** 局部更新项目成片规格：未给出的字段沿用当前值。 */
export function mergeFilmOutputSpec(
  current: FilmOutputSpec,
  patch: Partial<FilmOutputSpec>,
): FilmOutputSpec {
  return normalizeFilmOutputSpec({
    clarity: patch.clarity ?? current.clarity,
    fps: patch.fps ?? current.fps,
    ratio: patch.ratio ?? current.ratio,
    upscaleToTarget: patch.upscaleToTarget ?? current.upscaleToTarget,
  });
}

/** 成片画幅摘要（界面用）：1080p 用等价像素表达存储，展示时还原成交付档位标签。 */
export function filmOutputSizeSummary(raw: unknown): string {
  const spec = toSizeSpec(raw);
  if (spec.clarity === FULL_HD_CLARITY && spec.multiple === FULL_HD_MULTIPLE) {
    return `${spec.ratio.split(/\s+/)[0] ?? spec.ratio} / 1080p`;
  }
  return sizeSpecSummary(spec);
}
