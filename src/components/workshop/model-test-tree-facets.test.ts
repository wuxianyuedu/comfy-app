// applyModelTreeFacets（#6534）：来源 / 用途多选集合过滤，取交集。
import { describe, expect, it } from "vitest";

import { applyModelTreeFacets, type ModelTreeEntry } from "./model-test-tree";
import type { ModelTestKind } from "./model-test-config";

const mk = (
  value: string,
  kind: ModelTestKind,
  source: ModelTreeEntry["source"],
): ModelTreeEntry => ({
  kind,
  label: value,
  local: false,
  mode: "",
  modelName: value,
  source,
  value,
});

const pool = [
  mk("img-disk", "image", "disk"),
  mk("img-remote", "image", "remote"),
  mk("vid-cloud", "video", "cloud"),
  mk("chat-remote", "chat", "remote"),
];
const ALL_SOURCES = ["disk", "official", "cloud", "remote", "local"] as const;
const ALL_KINDS = ["image", "video", "chat"] as const;

describe("applyModelTreeFacets", () => {
  it("全勾 = 全显示", () => {
    expect(applyModelTreeFacets(pool, { kinds: ALL_KINDS, sources: ALL_SOURCES })).toHaveLength(4);
  });

  it("只勾用途 image → 只剩图片", () => {
    expect(
      applyModelTreeFacets(pool, { kinds: ["image"], sources: ALL_SOURCES }).map((e) => e.value),
    ).toEqual(["img-disk", "img-remote"]);
  });

  it("只勾来源 remote → 只剩远端", () => {
    expect(
      applyModelTreeFacets(pool, { kinds: ALL_KINDS, sources: ["remote"] }).map((e) => e.value),
    ).toEqual(["img-remote", "chat-remote"]);
  });

  it("两维取交集：image + remote", () => {
    expect(
      applyModelTreeFacets(pool, { kinds: ["image"], sources: ["remote"] }).map((e) => e.value),
    ).toEqual(["img-remote"]);
  });

  it("任一维空集合 → 什么都不显示", () => {
    expect(applyModelTreeFacets(pool, { kinds: [], sources: ["remote"] })).toEqual([]);
    expect(applyModelTreeFacets(pool, { kinds: ["image"], sources: [] })).toEqual([]);
  });
});
