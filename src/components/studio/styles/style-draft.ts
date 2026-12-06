/**
 * 新建画风的**元信息 → 内部键**派生（ISSUE #6107）。
 *
 * 画风标识（`skill.slug`）是系统的内部键，用户没有理由在第一步就手填它：
 * 第一步只问「用途 + 风格方向」，标识由 `deriveStyleSlug(用途, 名称)` 派生，
 * 正则 `^[a-z0-9-]+$` 由构造保证（校验仍留在逻辑层，见 use-style-library）。
 */

/** 画风的用途（标识前缀 + 标签默认值）。 */
export type StylePurpose = "character" | "scene" | "effect";

/** 风格方向（提示词占位例与标签默认值）。 */
export type StyleDirection = "anime" | "realistic" | "guofeng" | "abstract";

export const STYLE_PURPOSE_OPTIONS: ReadonlyArray<{ label: string; value: StylePurpose }> = [
  { label: "角色立绘", value: "character" },
  { label: "场景", value: "scene" },
  { label: "特效", value: "effect" },
];

export const STYLE_DIRECTION_OPTIONS: ReadonlyArray<{ label: string; value: StyleDirection }> = [
  { label: "动漫", value: "anime" },
  { label: "写实", value: "realistic" },
  { label: "国风", value: "guofeng" },
  { label: "抽象", value: "abstract" },
];

const PURPOSE_PREFIX: Record<StylePurpose, string> = {
  character: "character",
  effect: "effect",
  scene: "scene",
};

/** 第二步提示词框的占位例（随第一步的方向变）。 */
export const STYLE_PROMPT_PLACEHOLDER: Record<StyleDirection, string> = {
  anime: "英文画风词，如：anime style, cel shading, clean lineart, {subject}",
  realistic: "英文画风词，如：photorealistic, soft natural light, {subject}",
  guofeng: "英文画风词，如：chinese ink painting, xuan paper texture, {subject}",
  abstract: "英文画风词，如：abstract expressionism, bold shapes, {subject}",
};

/** 进入第二步时预填到标签框的默认值（逗号分隔，用户可改）。 */
export function styleTagDefaults(purpose: StylePurpose, direction: StyleDirection): string {
  const purposeLabel =
    STYLE_PURPOSE_OPTIONS.find((option) => option.value === purpose)?.label ?? "";
  const directionLabel =
    STYLE_DIRECTION_OPTIONS.find((option) => option.value === direction)?.label ?? "";
  return [purposeLabel, directionLabel].filter((label) => label !== "").join(",");
}

/** FNV-1a 32 位：中文名 slugify 会得到空串，用名称的确定性短哈希兜底（同名 → 同标识）。 */
function shortHash(input: string): string {
  let hash = 0x81_1c_9d_c5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01_00_01_93) >>> 0;
  }
  return hash.toString(36);
}

/**
 * 由用途与名称派生画风标识：`character-watercolor-storybook`。
 * 名称里没有可用的拉丁字符时回落到短哈希，仍然确定性（同名同用途 → 同一标识，
 * 服务端查重时给出可理解的冲突，而不是随机键）。
 */
export function deriveStyleSlug(purpose: StylePurpose, name: string): string {
  const normalized = name
    .normalize("NFKD")
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "");
  return `${PURPOSE_PREFIX[purpose]}-${normalized === "" ? `s${shortHash(name)}` : normalized}`;
}
