/**
 * 硬一致性门禁的**纯量测层**（色板直方图命中 + 能力缺口声明）：
 * 只吃解码后的 PNG 像素与圣经色号，吐 0~1 的直方图命中率，不碰 IO、DB、模型。
 * 人脸 embedding / 道具检测 / 画风 embedding 没有评测器，一律显式声明「未实现」，
 * 绝不拿粗糙像素相似度冒充身份相似度。
 */
import type { BibleAnchorKind, BibleAsset } from "./consistency-bible";
import type { ConsistencyCapability, ConsistencyReading } from "./consistency-gate";

/** 当前已接评测器的维度；其余三项没有模型/检测器，禁止伪造读数。 */
export const CONSISTENCY_UNIMPLEMENTED_CAPABILITIES: ReadonlyArray<ConsistencyCapability> = [
  "faceSimilarity",
  "propHit",
  "styleDrift",
];

/** 表情包锚点在现有角色卡数据模型里没有对应字段，不按「缺锚点」阻断。 */
export const UNIMPLEMENTED_BIBLE_ANCHORS: ReadonlyArray<BibleAnchorKind> = ["expressionSheet"];

/** RGB 欧氏距离容差：色号与生成图的主色允许受光照/压缩影响。 */
export const PALETTE_TOLERANCE = 72;
/** 单图采样像素上限（大图按步长抽样，保证一次读数的耗时可控）。 */
export const PALETTE_SAMPLE_TARGET = 100_000;

export type Rgb = readonly [number, number, number];

/** 解码后像素的形状（与 `decodePng` 返回值结构兼容，不反向依赖 server-only 模块）。 */
export type RgbPixels = {
  channels: number;
  height: number;
  pixels: Uint8Array;
  width: number;
};

/** 解析 `#RGB` / `#RRGGBB` 色号；其它写法返回 null（不猜颜色）。 */
export function parseHexColor(raw: string): Rgb | null {
  const hex = raw.trim().replace(/^#/, "");
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    const r = Number.parseInt(hex[0] ?? "0", 16);
    const g = Number.parseInt(hex[1] ?? "0", 16);
    const b = Number.parseInt(hex[2] ?? "0", 16);
    return [r * 17, g * 17, b * 17];
  }
  if (/^[0-9a-fA-F]{6}$/.test(hex)) {
    return [
      Number.parseInt(hex.slice(0, 2), 16),
      Number.parseInt(hex.slice(2, 4), 16),
      Number.parseInt(hex.slice(4, 6), 16),
    ];
  }
  return null;
}

/** RGB 欧氏距离（用于色板命中；不冒充感知色差公式）。 */
export function colorDistance(a: Rgb, b: Rgb): number {
  const dr = a[0] - b[0];
  const dg = a[1] - b[1];
  const db = a[2] - b[2];
  return Math.hypot(dr, dg, db);
}

/** 从任意文案里取第一个 `#RRGGBB` 色号（视觉圣经 / 角色外貌里的色号）。 */
export function firstHexOf(text: string): string | null {
  return /#[0-9a-fA-F]{6}\b/.exec(text)?.[0] ?? null;
}

/** 收集圣经 `colorSwatch` 锚点与视觉圣经文本里的去重色号。 */
export function colorSwatchesOf(assets: ReadonlyArray<BibleAsset>, visualBible = ""): Array<Rgb> {
  const swatches = new Map<string, Rgb>();
  const add = (raw: string) => {
    const rgb = parseHexColor(raw);
    if (rgb !== null) {
      swatches.set(rgb.join(","), rgb);
    }
  };
  for (const asset of assets) {
    for (const anchor of asset.anchors) {
      if (anchor.kind === "colorSwatch" && anchor.ref) {
        add(anchor.ref);
      }
    }
  }
  for (const match of visualBible.matchAll(/#[0-9a-fA-F]{6}\b/g)) {
    add(match[0]);
  }
  return [...swatches.values()];
}

/**
 * 主色板直方图命中率：抽样像素里与任一参考色号距离 ≤ tolerance 的比例。
 * 无色号 / 空图返回 null（由调用方记「没量到」，不判 0 分）。
 */
export function paletteHitOf(
  decoded: RgbPixels,
  swatches: ReadonlyArray<Rgb>,
  tolerance = PALETTE_TOLERANCE,
): number | null {
  const { width, height, channels, pixels } = decoded;
  if (swatches.length === 0 || width <= 0 || height <= 0 || channels < 1) {
    return null;
  }
  const total = width * height;
  const stride = Math.max(1, Math.floor(total / PALETTE_SAMPLE_TARGET));
  let sampled = 0;
  let hits = 0;
  for (let p = 0; p < total; p += stride) {
    const base = p * channels;
    const r = pixels[base] ?? 0;
    const g = channels >= 3 ? (pixels[base + 1] ?? 0) : r;
    const b = channels >= 3 ? (pixels[base + 2] ?? 0) : r;
    const candidate: Rgb = [r, g, b];
    if (swatches.some((swatch) => colorDistance(candidate, swatch) <= tolerance)) {
      hits += 1;
    }
    sampled += 1;
  }
  if (sampled === 0) {
    return null;
  }
  return Math.round((hits / sampled) * 10_000) / 10_000;
}

/** 由一份可解码的图片像素生成一致性读数（当前只有色板命中一项是真实 producer）。 */
export function consistencyReadingOf(
  decoded: RgbPixels,
  swatches: ReadonlyArray<Rgb>,
): ConsistencyReading {
  const paletteHit = paletteHitOf(decoded, swatches);
  return paletteHit === null ? {} : { paletteHit };
}
