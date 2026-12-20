/**
 * 素材库「收藏 / 集合 / 配方」的本机沉淀（维度 D · Stage 4）。
 *
 * 三类都是**本机偏好**而不是项目数据（与尺寸记忆、缩略图同族）：走
 * `~/lib/browser-storage` 唯一出口，SSR 安全、坏数据回落、写失败静默。
 * 键带版本号，形状变了换键，不猜旧数据。叶子模块（无 React、无副作用），可直接单测。
 */
import { readStorageJson, writeStorageJson } from "~/lib/browser-storage";
import { uniqueStamp } from "~/lib/unique-id";

/** 一条沉淀下来的配方：提示词 + 模型 + 尺寸（负向词全库统一，不单独存）。 */
export type ResearchRecipe = {
  aspectRatio?: string;
  createdAt: number;
  id: string;
  modelName?: string;
  name: string;
  prompt: string;
  resolution?: string;
};

/** 一个集合：一组预设 id 起了名字，一键复选。 */
export type ResearchCollection = {
  id: string;
  name: string;
  presetIds: Array<string>;
};

export type ResearchPrefs = {
  collections: Array<ResearchCollection>;
  favorites: Array<string>;
  recipes: Array<ResearchRecipe>;
};

const STORAGE_KEY = "comfyapp.research.prefs.v1";

type PrefsShape = Record<string, ResearchPrefs>;

const EMPTY_PREFS: ResearchPrefs = { collections: [], favorites: [], recipes: [] };

/** 读某库的沉淀（没存过 / 坏数据 → 空表）。 */
export function readPrefs(libraryKey: string): ResearchPrefs {
  const all = readStorageJson<PrefsShape>(STORAGE_KEY, {});
  const prefs = all[libraryKey];
  if (prefs === undefined) {
    return { ...EMPTY_PREFS };
  }
  return {
    collections: Array.isArray(prefs.collections) ? prefs.collections : [],
    favorites: Array.isArray(prefs.favorites) ? prefs.favorites : [],
    recipes: Array.isArray(prefs.recipes) ? prefs.recipes : [],
  };
}

function writePrefs(libraryKey: string, next: ResearchPrefs): void {
  const all = readStorageJson<PrefsShape>(STORAGE_KEY, {});
  writeStorageJson(STORAGE_KEY, { ...all, [libraryKey]: next });
}

/** 收藏 / 取消收藏一个预设，返回新的收藏清单。 */
export function toggleFavorite(libraryKey: string, presetId: string): Array<string> {
  const prefs = readPrefs(libraryKey);
  const favorites = prefs.favorites.includes(presetId)
    ? prefs.favorites.filter((id) => id !== presetId)
    : [...prefs.favorites, presetId];
  writePrefs(libraryKey, { ...prefs, favorites });
  return favorites;
}

/** 把一组预设存成命名集合（重名允许，各自独立一条）。 */
export function saveCollection(
  libraryKey: string,
  name: string,
  presetIds: ReadonlyArray<string>,
): Array<ResearchCollection> {
  const prefs = readPrefs(libraryKey);
  const collections = [
    ...prefs.collections,
    { id: uniqueStamp("coll"), name, presetIds: [...presetIds] },
  ];
  writePrefs(libraryKey, { ...prefs, collections });
  return collections;
}

export function removeCollection(libraryKey: string, id: string): Array<ResearchCollection> {
  const prefs = readPrefs(libraryKey);
  const collections = prefs.collections.filter((item) => item.id !== id);
  writePrefs(libraryKey, { ...prefs, collections });
  return collections;
}

/** 沉淀一条配方（同名覆盖旧条，保持「一条配方一个名字」的心智）。 */
export function saveRecipe(
  libraryKey: string,
  recipe: Omit<ResearchRecipe, "createdAt" | "id">,
): Array<ResearchRecipe> {
  const prefs = readPrefs(libraryKey);
  const withoutSame = prefs.recipes.filter((item) => item.name !== recipe.name);
  const recipes = [{ ...recipe, createdAt: Date.now(), id: uniqueStamp("recipe") }, ...withoutSame];
  writePrefs(libraryKey, { ...prefs, recipes });
  return recipes;
}

export function removeRecipe(libraryKey: string, id: string): Array<ResearchRecipe> {
  const prefs = readPrefs(libraryKey);
  const recipes = prefs.recipes.filter((item) => item.id !== id);
  writePrefs(libraryKey, { ...prefs, recipes });
  return recipes;
}
