// 角色资产（定妆照 / 三视图）视觉评审写回：纯 reducer，与 review-types 同口径。
import { isRecord } from "~/lib/is-record";
import type { ReviewVerdict } from "./review-types";

/** 角色资产（视觉评审）：定妆照 / 三视图。 */
export type CharacterAssetKind = "portrait" | "threeView";

/**
 * 把角色资产（定妆照 / 三视图）视觉判定写回 `characters` 里 `id` 命中的那条：
 * portrait → `portraitReview`，threeView → `threeViewReview`。无命中 → 原样返回。
 */
export function applyCharacterAssetReview(
  entities: Array<unknown>,
  id: string,
  assetKind: CharacterAssetKind,
  verdict: ReviewVerdict,
): Array<unknown> {
  const field = assetKind === "portrait" ? "portraitReview" : "threeViewReview";
  const index = entities.findIndex((raw) => isRecord(raw) && raw["id"] === id);
  if (index === -1) {
    return entities;
  }
  return entities.map((raw, i) =>
    i === index && isRecord(raw) ? { ...raw, [field]: verdict } : raw,
  );
}
