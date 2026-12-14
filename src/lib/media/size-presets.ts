/* ── 尺寸预设表（比例 × 分辨率 / 比例 + 百万像素 + 倍数）──
 *
 * 项目里所有「指定尺寸」的地方都用同一套口径表达，两种类别等价可换算：
 *   · 比例 + 分辨率     —— 比例（16:9 …）× 分辨率档（1k / 2k / 4k）
 *   · 比例 + 百万像素 + 倍数 —— 比例 × 总像素档（1M / 2M / 4M）× 宽高对齐倍数（8/16/32/64）
 *
 * 为什么要有「分辨率表」而不是现算：1k / 2k / 4k 在不同场景下不是同一个数
 * —— 图片场景（AI 出图）1k 长边按 1024 走，视频场景（显示器 / 视频行业标准）
 * 1k 是 1280×720、2k 是 2560×1440。同一档位两套值，只能查表。
 * 表本身允许用户改（见 size-preset-store），本模块只出**默认值**与纯换算。
 *
 * 本模块无 React、无副作用（规范 17 §17.2 第①层），可直接单测。 */
export * from "./size-presets-core";
export * from "./size-presets-spec";

/* ── 清晰度档目录与标签解析在 `size-presets-clarity.ts` ──
 * 原样 re-export（调用点不必改）：那一份是为了让本模块留在文件长度硬闸（900 行）以内
 * 拆出去的目录面，判据与口径一个字没动。 */
export {
  CLARITY_SUBGROUP_LABELS,
  MEGAPIXEL_TIERS,
  RESOLUTION_TIERS,
  SIZE_CLARITY_PRESETS,
  clarityKindOfLabel,
  clarityPresetOfLabel,
  isClarityLabel,
  megapixelLabel,
  megapixelTierOfLabel,
  parseMegapixelLabel,
  resolutionTierOfLabel,
} from "./size-presets-clarity";
export type {
  ClarityKind,
  MegapixelTier,
  ResolutionTier,
  SizeClarityPreset,
} from "./size-presets-clarity";
