/**
 * 2D 特效序列帧参数（规范 17 §17.2 ①配置层：纯函数，无 React / 副作用）。
 *
 * 对齐 Unity Flipbook / Unreal Niagara SubUV：帧数 + 行列 + FPS + 循环是
 * 精灵图资产的最小元数据。非法帧列组合在这里统一修正，提示词、控件与
 * 结果预览共享同一份口径。
 */
import type { SpriteSheetParams } from "~/lib/media/sprite-sheet-params";

export type EffectSequenceParams = {
  columns: string;
  fps: string;
  frames: string;
  loop: string;
};

export const EFFECT_FRAME_OPTIONS = ["4", "8", "16", "24"] as const;
export const EFFECT_COLUMN_OPTIONS = ["4", "6", "8"] as const;
export const EFFECT_FPS_OPTIONS = ["8", "12", "16", "24"] as const;

export const EFFECT_SEQUENCE_DEFAULTS: EffectSequenceParams = {
  columns: "4",
  fps: "12",
  frames: "8",
  loop: "true",
};

function pickOption(
  value: string | undefined,
  options: ReadonlyArray<string>,
  fallback: string,
): string {
  return value !== undefined && options.includes(value) ? value : fallback;
}

export function normalizeEffectSequence(
  params: Readonly<Record<string, string>> | EffectSequenceParams,
): EffectSequenceParams {
  const frames = pickOption(params.frames, EFFECT_FRAME_OPTIONS, EFFECT_SEQUENCE_DEFAULTS.frames);
  let columns = pickOption(params.columns, EFFECT_COLUMN_OPTIONS, EFFECT_SEQUENCE_DEFAULTS.columns);
  if (Number(frames) % Number(columns) !== 0) {
    columns = EFFECT_SEQUENCE_DEFAULTS.columns;
  }
  return {
    columns,
    fps: pickOption(params.fps, EFFECT_FPS_OPTIONS, EFFECT_SEQUENCE_DEFAULTS.fps),
    frames,
    loop:
      // oxlint-disable-next-line typescript/no-unnecessary-condition -- 类型收窄后排除了该分支，保留运行期防御判据
      params.loop === undefined
        ? EFFECT_SEQUENCE_DEFAULTS.loop
        : params.loop === "true"
          ? "true"
          : "false",
  };
}

export function effectSequenceRows(params: Readonly<Record<string, string>>): number {
  const normalized = normalizeEffectSequence(params);
  return Number(normalized.frames) / Number(normalized.columns);
}

export function effectSequenceLabel(params: Readonly<Record<string, string>>): string {
  const normalized = normalizeEffectSequence(params);
  const rows = effectSequenceRows(normalized);
  const loop = normalized.loop === "true" ? "循环" : "单次";
  return `${normalized.frames} 帧 · ${normalized.columns}×${String(rows)} · ${normalized.fps} FPS · ${loop}`;
}

export function buildEffectSequenceSuffix(params: Readonly<Record<string, string>>): string {
  const normalized = normalizeEffectSequence(params);
  const rows = effectSequenceRows(normalized);
  return [
    "sprite sheet",
    `${normalized.frames} frames`,
    `${normalized.columns} columns`,
    `${String(rows)} rows`,
    `${normalized.fps} fps`,
    "frame by frame progression",
    "consistent silhouette and scale",
    "no gaps",
    "no labels",
    "no text",
    normalized.loop === "true" ? "seamless loop" : "single play",
  ].join(", ");
}

/**
 * 控件参数（全 string）→ 落库形态（ISSUE #6613）。
 *
 * 序列元数据在视图里是四个 `<select>` 的字符串值，而任务行里存的是能直接算网格的
 * 数字；这一处负责那唯一的转换，写侧不必各自 `Number(...)` 一遍 —— 写错了就会
 * 存下一份读不回来的行（读侧对形状不对的 `sprite` 一律返回 `null`）。
 */
export function effectSequenceSprite(params: Readonly<Record<string, string>>): SpriteSheetParams {
  const normalized = normalizeEffectSequence(params);
  return {
    columns: Number(normalized.columns),
    fps: Number(normalized.fps),
    frames: Number(normalized.frames),
    loop: normalized.loop === "true",
  };
}
