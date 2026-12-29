/**
 * 成片 BGM 曲库与配乐参数（前后端共用纯函数）：内置程序化配乐预设 + 上传曲目的统一形状，
 * 以及音量 / 淡入淡出 / 循环设置的归一。不碰 IO、DB、时钟。
 */
import { clamp } from "~/lib/clamp";
import { asRecord } from "~/lib/is-record";

export type BgmPresetId = "dusk" | "night";

export type BgmPresetInfo = {
  description: string;
  durationSec: number;
  id: BgmPresetId;
  label: string;
  loop: boolean;
  ref: string;
  tags: Array<string>;
};

/** 程序化配乐预设（复用代码成片的 dusk / night 两套气质）。 */
export const BGM_PRESETS: ReadonlyArray<BgmPresetInfo> = [
  {
    id: "dusk",
    ref: "preset:dusk",
    label: "程序化配乐 · 黄昏",
    description: "80 BPM 温暖和弦循环，适合日常 / 情感镜头",
    durationSec: 12,
    tags: ["程序化", "黄昏", "80 BPM"],
    loop: true,
  },
  {
    id: "night",
    ref: "preset:night",
    label: "程序化配乐 · 夜晚",
    description: "小调夜色循环，无鼓更安静，适合悬疑 / 夜景",
    durationSec: 12,
    tags: ["程序化", "夜晚", "小调"],
    loop: true,
  },
];

export const DEFAULT_BGM_PRESET_REF = "preset:dusk";
export const DEFAULT_BGM_VOLUME = 0.35;
export const MAX_BGM_VOLUME = 2;
export const MAX_BGM_FADE_SEC = 30;

export type BgmSettings = {
  fadeInSec: number;
  fadeOutSec: number;
  loop: boolean;
  volume: number;
};

export const DEFAULT_BGM_SETTINGS: BgmSettings = {
  fadeInSec: 0,
  fadeOutSec: 0,
  loop: true,
  volume: DEFAULT_BGM_VOLUME,
};

/** 曲库条目（文件或内置预设），供界面选曲 / 展示时长、标签与循环点。 */
export type BgmTrackInfo = {
  description?: string;
  durationSec: number | null;
  id: string;
  label: string;
  loop: boolean;
  loopEndSec: number | null;
  loopStartSec: number;
  /** 文件名（上传曲目）或预设 id（程序化配乐）。 */
  name: string;
  ref: string;
  source: "preset" | "uploaded";
  tags: Array<string>;
};

export type ParsedBgmRef =
  | { kind: "preset"; preset: BgmPresetId }
  | { kind: "file"; name: string }
  | null;

export function bgmPresetById(id: string): BgmPresetInfo | null {
  return BGM_PRESETS.find((preset) => preset.id === id) ?? null;
}

export function parseBgmRef(ref: string | null | undefined): ParsedBgmRef {
  if (typeof ref !== "string" || ref.trim() === "") {
    return null;
  }
  const trimmed = ref.trim();
  if (!trimmed.startsWith("preset:")) {
    return { kind: "file", name: trimmed };
  }
  const preset = bgmPresetById(trimmed.slice("preset:".length));
  return preset === null ? null : { kind: "preset", preset: preset.id };
}

export function isPresetBgmRef(ref: string | null | undefined): boolean {
  return parseBgmRef(ref)?.kind === "preset";
}

export function bgmDisplayName(ref: string | null | undefined): string | null {
  const parsed = parseBgmRef(ref);
  if (parsed === null) {
    return null;
  }
  if (parsed.kind === "preset") {
    return bgmPresetById(parsed.preset)?.label ?? parsed.preset;
  }
  const label = parsed.name.replace(/\.[^.]+$/, "");
  return label === "" ? parsed.name : label;
}

function finiteOr(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

/** BGM 参数归一：音量 0..2、淡入淡出 0..30 秒、默认循环。 */
export function normalizeBgmSettings(raw: unknown): BgmSettings {
  const rec = asRecord(raw);
  if (rec === null) {
    return { ...DEFAULT_BGM_SETTINGS };
  }
  return {
    volume: clamp(finiteOr(rec["volume"], DEFAULT_BGM_VOLUME), 0, MAX_BGM_VOLUME),
    fadeInSec: clamp(finiteOr(rec["fadeInSec"] ?? rec["fadeIn"], 0), 0, MAX_BGM_FADE_SEC),
    fadeOutSec: clamp(finiteOr(rec["fadeOutSec"] ?? rec["fadeOut"], 0), 0, MAX_BGM_FADE_SEC),
    loop: typeof rec["loop"] === "boolean" ? rec["loop"] : DEFAULT_BGM_SETTINGS.loop,
  };
}

export function presetTrackInfo(preset: BgmPresetInfo): BgmTrackInfo {
  return {
    id: preset.ref,
    ref: preset.ref,
    name: preset.id,
    label: preset.label,
    description: preset.description,
    durationSec: preset.durationSec,
    tags: [...preset.tags],
    loop: preset.loop,
    loopStartSec: 0,
    loopEndSec: preset.durationSec,
    source: "preset",
  };
}

export function uploadedTrackInfo(
  name: string,
  opts: { durationSec?: number | null; tags?: Array<string> } = {},
): BgmTrackInfo {
  const duration = opts.durationSec ?? null;
  return {
    id: name,
    ref: name,
    name,
    label: bgmDisplayName(name) ?? name,
    durationSec: duration,
    tags: opts.tags ?? ["上传"],
    loop: false,
    loopStartSec: 0,
    loopEndSec: duration,
    source: "uploaded",
  };
}

export const PRESET_TRACKS: ReadonlyArray<BgmTrackInfo> = BGM_PRESETS.map(presetTrackInfo);
