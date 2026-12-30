/**
 * `asset-categories.ts` — 资产库的**纯派生层**（规范 17 §17.2 第①层）：
 * 分类 / 归属的键 ↔ 展示名。不引 React、不发请求。
 * 参数表的派生在 `~/lib/media/asset-params`（与列表 `hasParams` 共用，），
 * 这里原样转出以保持既有引用。
 * @module studio/assets/asset-categories — 资产库纯派生
 */
export { deriveAssetParamRows, type AssetParamRow } from "~/lib/media/asset-params";

/** 资产分类（与 ardot 设计稿一致的四类媒体 + 三类用途，键即 `asset.category`）。 */
export const ASSET_CATEGORIES = [
  { key: "reference", label: "参考素材" },
  { key: "scene", label: "场景" },
  { key: "storyboard", label: "分镜" },
  { key: "style", label: "风格" },
  { key: "character", label: "角色" },
  { key: "effect", label: "特效" },
  { key: "document", label: "文档" },
  { key: "music", label: "音乐" },
] as const;

export type AssetCategoryKey = (typeof ASSET_CATEGORIES)[number]["key"];

/** 分类键 → 展示名；未登记的键原样返回（新分类先可见再补名）。 */
export function assetCategoryLabel(key: string): string {
  return ASSET_CATEGORIES.find((c) => c.key === key)?.label ?? key;
}

/** 归属两档（`asset.scope`）。 */
export const ASSET_SCOPES = [
  { key: "public", label: "公共资产", hint: "团队共享，所有项目可引用" },
  { key: "project", label: "项目资产", hint: "仅所选项目内可用" },
] as const;

export type AssetScopeKey = (typeof ASSET_SCOPES)[number]["key"];

export function assetScopeLabel(key: string): string {
  return ASSET_SCOPES.find((s) => s.key === key)?.label ?? key;
}

/** 运行时守卫：RadioGroup 等字符串出口收敛回两档键。 */
export function isAssetScopeKey(value: string): value is AssetScopeKey {
  return ASSET_SCOPES.some((s) => s.key === value);
}

/** 网格列宽三档（大小滑块的档位）：值是 `minmax` 的列宽下限（px）。 */
export const ASSET_SIZE_PRESETS = {
  large: { key: "large", label: "大图", columns: 2, minWidth: 420 },
  standard: { key: "standard", label: "标准", columns: 4, minWidth: 260 },
  small: { key: "small", label: "小图", columns: 6, minWidth: 170 },
} as const;

export type AssetSizeKey = keyof typeof ASSET_SIZE_PRESETS;

export function isAssetSizeKey(value: string): value is AssetSizeKey {
  return value in ASSET_SIZE_PRESETS;
}
