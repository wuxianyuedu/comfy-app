/**
 * `asset.list` 的行投影（纯函数，无 tRPC / 无 DB）—— 从路由里搬出来放这一层，
 * 是为了让「卡片要什么字段」这件事可以单测，也守住行数账（规范 §12.6：超限文件的
 * 出口是把改动落到更小的模块，而不是把字段就地铺开）。
 *
 * 唯一一处序列元数据的读法仍是 `readSpriteSheetParams`（`sprite-sheet-params.ts`）：
 * 一条 200 项的列表不背整份生成参数，只带卡片裁切要用的 `{ columns, frames }`；
 * 读不出（旧资产 / 形状不对）为 `null`，卡片按普通图片显示，不猜帧数（ISSUE #6623）。
 */
import { hasGenerationParams } from "~/lib/media/asset-params";
import { readSpriteSheetParams } from "~/lib/media/sprite-sheet-params";

/** 仓储行的形状（只声明本投影读得到的那些枚，DB 行对象多余字段照旧忽略）。 */
export type AssetRowLike = {
  category: string;
  createdAt: Date;
  height: number | null;
  id: string;
  localPath: string;
  mediaType: string;
  name: string;
  params: unknown;
  projectId: string | null;
  prompt: string | null;
  scope: string;
  subdir: string | null;
  width: number | null;
};

/** 列表项（`createdAt` 沿用仓储的 `Date`，序列化由 tRPC 那头负责）。 */
export type AssetListItemLike = {
  category: string;
  createdAt: Date;
  hasParams: boolean;
  height: number | null;
  id: string;
  localPath: string;
  mediaType: string;
  name: string;
  projectId: string | null;
  prompt: string | null;
  scope: string;
  spriteFrame: { columns: number; frames: number } | null;
  subdir: string | null;
  width: number | null;
};

/**
 * 一行仓储记录 → 一条列表项。
 * @param row 仓储行
 * @returns {AssetListItemLike} 卡片与列表要的那几枚字段（含派生 `spriteFrame`）
 */
export function toAssetListItem(row: AssetRowLike): AssetListItemLike {
  const sprite = readSpriteSheetParams(row.params);
  return {
    category: row.category,
    createdAt: row.createdAt,
    /* 与详情同口径：只带内部记账键（sourceKey）或空值的快照不算有参数。 */
    hasParams: hasGenerationParams(row.params),
    height: row.height,
    id: row.id,
    localPath: row.localPath,
    mediaType: row.mediaType,
    name: row.name,
    projectId: row.projectId,
    prompt: row.prompt,
    scope: row.scope,
    spriteFrame: sprite === null ? null : { columns: sprite.columns, frames: sprite.frames },
    subdir: row.subdir,
    width: row.width,
  };
}
