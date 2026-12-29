/**
 * 硬一致性门禁判据（ISSUE #5505 / FR-QA-10）：圣经资产引用、生成前锚点检查、
 * 生成后阈值评分与返修归类。缺模型 / 缺参考落「没量到」，不冒充通过。
 */
import { describe, expect, it } from "vitest";

import {
  hasAnchor,
  normalizeBibleAsset,
  resolveBibleRefs,
  type BibleAsset,
  type BibleRef,
} from "~/lib/workshop/consistency-bible";
import {
  checkDeclaredAnchors,
  consistencyQueue,
  DEFAULT_CONSISTENCY_THRESHOLDS,
  evaluateConsistency,
  resolveThresholds,
  type ConsistencyRow,
} from "~/lib/workshop/consistency-gate";

const character = (over: Partial<BibleAsset> = {}): BibleAsset => ({
  anchors: [
    { id: "three", kind: "threeView", ref: "/bible/a-three.png" },
    { id: "expr", kind: "expressionSheet", ref: "/bible/a-expr.png" },
    { id: "costume", kind: "costumeVariant", ref: "/bible/a-costume.png" },
    { id: "color", kind: "colorSwatch", ref: "#2B3A67" },
  ],
  id: "char-a",
  kind: "character",
  name: "角色A",
  version: 1,
  ...over,
});

const goodReading = {
  faceSimilarity: 0.95,
  paletteHit: 0.95,
  propHit: 0.95,
  styleDrift: 0.02,
};

const row = (over: Partial<ConsistencyRow> = {}): ConsistencyRow => ({
  assets: [character()],
  declarations: [{ assetId: "char-a", kind: "character" }] as Array<BibleRef>,
  id: "shot-a",
  reading: goodReading,
  ...over,
});

describe("圣经资产模型", () => {
  it("宽容归一：非法资产丢弃，脏锚点不进判据", () => {
    expect(normalizeBibleAsset({ id: "x", kind: "other" })).toBeNull();
    const parsed = normalizeBibleAsset({
      anchors: [
        { id: "c", kind: "colorSwatch", ref: "#fff" },
        { id: "bad", kind: "nope", ref: "x" },
        { id: "empty", kind: "threeView", ref: "  " },
      ],
      id: "x",
      kind: "prop",
      name: "道具X",
    });
    expect(parsed?.anchors).toHaveLength(2);
    expect(parsed?.version).toBe(1);
    expect(hasAnchor(character(), "threeView")).toBe(true);
    expect(
      hasAnchor(character({ anchors: [{ id: "three", kind: "threeView" }] }), "threeView"),
    ).toBe(false);
  });

  it("引用而非拷贝：解析返回资产本体，缺资产 / kind 不符进 missing", () => {
    const asset = character();
    const refs: Array<BibleRef> = [
      { assetId: "char-a", kind: "character" },
      { assetId: "char-a", kind: "prop" },
      { assetId: "gone", kind: "scene" },
    ];
    const result = resolveBibleRefs(refs, [asset]);
    expect(result.resolved).toEqual([asset]);
    expect(result.resolved[0]).toBe(asset);
    expect(result.missing).toEqual([refs[1], refs[2]]);
  });
});

describe("生成前锚点检查", () => {
  it("缺结构锚点给可读提示，缺引用资产单列", () => {
    const noThree = character({
      anchors: [
        { id: "expr", kind: "expressionSheet", ref: "/e.png" },
        { id: "costume", kind: "costumeVariant", ref: "/c.png" },
        { id: "color", kind: "colorSwatch", ref: "#fff" },
      ],
    });
    const result = checkDeclaredAnchors(
      [
        { assetId: "char-a", kind: "character" },
        { assetId: "gone", kind: "prop" },
      ],
      [noThree],
    );
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]?.detail).toContain("三视图");
    expect(result.missing).toEqual([{ assetId: "gone", kind: "prop" }]);
  });
});

describe("生成后评分", () => {
  it("全达标时无失败项也无没量到", () => {
    const report = evaluateConsistency(goodReading);
    expect(report.items).toEqual([]);
    expect(report.unmeasured).toEqual([]);
  });

  it("逐项越阈值按四个维度判失败", () => {
    const report = evaluateConsistency({
      faceSimilarity: 0.4,
      paletteHit: 0.5,
      propHit: 0.3,
      styleDrift: 0.6,
    });
    expect(report.items.map((item) => item.code)).toEqual([
      "FACE_DRIFT",
      "PALETTE_MISS",
      "PROP_MISS",
      "STYLE_DRIFT",
    ]);
  });

  it("缺读数落没量到；缺模型 / 缺参考按维度单列，不判失败", () => {
    expect(evaluateConsistency({}).unmeasured).toHaveLength(4);
    const report = evaluateConsistency(goodReading, { embeddings: { face: false, style: false } });
    expect(report.items).toEqual([]);
    expect(report.unmeasured.some((label) => label.includes("embedding"))).toBe(true);
  });

  it("阈值可覆盖，且只影响对应维度", () => {
    expect(
      evaluateConsistency(goodReading, { thresholds: { faceSimilarityMin: 0.99 } }).items.map(
        (item) => item.code,
      ),
    ).toEqual(["FACE_DRIFT"]);
    expect(resolveThresholds({ paletteHitMin: 0.5 }).paletteHitMin).toBe(0.5);
    expect(DEFAULT_CONSISTENCY_THRESHOLDS.version).toBe("consistency-v1");
  });

  it("未接评测器的维度落「未实现」，不再伪装成「没量到」或达标", () => {
    const report = evaluateConsistency(
      { paletteHit: 0.95 },
      {
        unimplemented: ["faceSimilarity", "propHit", "styleDrift"],
      },
    );
    expect(report.items).toEqual([]);
    expect(report.unmeasured).toEqual([]);
    expect(report.unimplemented).toHaveLength(3);
    expect(report.unimplemented?.[0]).toContain("未实现：");
  });
});

describe("返修队列（与生视频质检共用出口）", () => {
  it("锚点缺失进失败，缺读数进没量到，全达标进通过", () => {
    const queue = consistencyQueue([
      row({
        assets: [
          character({
            anchors: character().anchors.filter((anchor) => anchor.kind !== "threeView"),
          }),
        ],
        id: "shot-anchor",
      }),
      row({ id: "shot-unmeasured", reading: {} }),
      row({ id: "shot-ok" }),
    ]);
    expect(queue.failed.map((item) => item.shotId)).toEqual(["shot-anchor"]);
    expect(queue.failed[0]?.codes).toContain("ANCHOR_MISSING");
    expect(queue.unmeasured).toEqual(["shot-unmeasured"]);
    expect(queue.passed).toEqual(["shot-ok"]);
    expect(queue.unimplemented).toEqual([]);
    expect(queue.unimplementedLabels).toEqual([]);
  });

  it("未实现维度单列一档，既不记通过也不记返修，并汇总可读能力边界", () => {
    const queue = consistencyQueue([
      row({
        id: "shot-unimplemented",
        reading: { paletteHit: 0.95 },
        unimplemented: ["faceSimilarity", "propHit", "styleDrift"],
        unimplementedAnchors: ["expressionSheet"],
      }),
    ]);
    expect(queue.passed).toEqual([]);
    expect(queue.unmeasured).toEqual([]);
    expect(queue.failed).toEqual([]);
    expect(queue.unimplemented).toEqual(["shot-unimplemented"]);
    expect(queue.unimplementedLabels.some((label) => label.includes("表情包锚点"))).toBe(true);
    expect(queue.unimplementedLabels.some((label) => label.includes("人脸 embedding"))).toBe(true);
  });
});
