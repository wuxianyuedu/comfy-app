import { beforeEach, describe, expect, it, vi } from "vitest";

const storage = vi.hoisted(() => ({ current: new Map<string, string>() }));

vi.mock("~/lib/browser-storage", () => ({
  readStorageJson: <T>(key: string, fallback: T): T => {
    const raw = storage.current.get(key);
    if (raw === undefined) {
      return fallback;
    }
    try {
      // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- 测试替身：读回的 JSON 就是写入时的形状
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  },
  writeStorageJson: (key: string, value: unknown) => {
    storage.current.set(key, JSON.stringify(value));
    return true;
  },
}));

import {
  readPrefs,
  removeCollection,
  removeRecipe,
  saveCollection,
  saveRecipe,
  toggleFavorite,
} from "./research-prefs-store";

describe("research-prefs-store 本机沉淀（维度 D）", () => {
  beforeEach(() => {
    storage.current = new Map();
  });

  it("没存过 → 三张空表", () => {
    expect(readPrefs("costumes")).toEqual({ collections: [], favorites: [], recipes: [] });
  });

  it("收藏：翻转且分库隔离", () => {
    expect(toggleFavorite("costumes", "a")).toEqual(["a"]);
    expect(toggleFavorite("effects", "z")).toEqual(["z"]);
    expect(toggleFavorite("costumes", "a")).toEqual([]);
  });

  it("集合：存一条后 remove 能摘掉", () => {
    saveCollection("faces", "御三家", ["x", "y"]);
    const prefs = readPrefs("faces");
    expect(prefs.collections).toHaveLength(1);
    expect(prefs.collections[0]?.presetIds).toEqual(["x", "y"]);
    const id = prefs.collections[0]?.id ?? "";
    expect(removeCollection("faces", id)).toEqual([]);
  });

  it("配方：同名覆盖（一条配方一个名字）", () => {
    saveRecipe("styles", { modelName: "m1", name: "樱花", prompt: "p1" });
    saveRecipe("styles", { modelName: "m2", name: "樱花", prompt: "p2" });
    const recipes = readPrefs("styles").recipes;
    expect(recipes).toHaveLength(1);
    expect(recipes[0]?.modelName).toBe("m2");
    expect(removeRecipe("styles", recipes[0]?.id ?? "")).toEqual([]);
  });
});
