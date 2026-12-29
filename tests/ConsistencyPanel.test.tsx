/**
 * 硬一致性门禁面板行为（ISSUE #5505）：锚点缺失阻断放行，缺读数只提示不阻断；
 * 面板只渲染来自纯判据的读数，不自己取数。
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  ConsistencyPanel,
  hasBlockingConsistencyFailure,
} from "~/components/workshop/ConsistencyPanel";
import type { BibleAsset } from "~/lib/workshop/consistency-bible";
import type { ConsistencyRow } from "~/lib/workshop/consistency-gate";

afterEach(cleanup);

const fullCharacter: BibleAsset = {
  anchors: [
    { id: "three", kind: "threeView", ref: "/three.png" },
    { id: "expr", kind: "expressionSheet", ref: "/expr.png" },
    { id: "costume", kind: "costumeVariant", ref: "/costume.png" },
    { id: "color", kind: "colorSwatch", ref: "#2B3A67" },
  ],
  id: "char-a",
  kind: "character",
  name: "角色A",
  version: 1,
};

const goodReading = {
  faceSimilarity: 0.95,
  paletteHit: 0.95,
  propHit: 0.95,
  styleDrift: 0.02,
};

const row = (over: Partial<ConsistencyRow> = {}): ConsistencyRow => ({
  assets: [fullCharacter],
  declarations: [{ assetId: "char-a", kind: "character" }],
  id: "shot-a",
  reading: goodReading,
  ...over,
});

describe("ConsistencyPanel", () => {
  it("锚点缺失进返修并阻断放行，可读提示点名缺什么", () => {
    const rows = [
      row({
        assets: [
          {
            ...fullCharacter,
            anchors: fullCharacter.anchors.filter((anchor) => anchor.kind !== "threeView"),
          },
        ],
      }),
    ];
    render(<ConsistencyPanel rows={rows} />);
    expect(screen.getByRole("region", { name: "硬一致性门禁" })).toBeTruthy();
    expect(screen.getByText("返修")).toBeTruthy();
    expect(screen.getByText(/缺三视图/)).toBeTruthy();
    expect(screen.getByText(/不得进入合成/)).toBeTruthy();
    expect(hasBlockingConsistencyFailure(rows)).toBe(true);
  });

  it("只有缺读数时不阻断，给补评测的出口", () => {
    const rows = [row({ reading: {} })];
    render(<ConsistencyPanel rows={rows} />);
    expect(screen.getByText(/没量到 1/)).toBeTruthy();
    expect(screen.getByText(/缺评测读数或参考图/)).toBeTruthy();
    expect(hasBlockingConsistencyFailure(rows)).toBe(false);
  });

  it("未实现维度与没量到分开表达，不冒充「全部达标」", () => {
    const rows = [
      row({
        reading: { paletteHit: 0.95 },
        unimplemented: ["faceSimilarity", "propHit", "styleDrift"],
        unimplementedAnchors: ["expressionSheet"],
      }),
    ];
    render(<ConsistencyPanel rows={rows} />);
    expect(screen.getByText(/未实现 1/)).toBeTruthy();
    expect(screen.getByText(/尚无评测器/)).toBeTruthy();
    expect(screen.getByText(/表情包锚点/)).toBeTruthy();
    expect(screen.queryByText(/全部镜头一致性达标/)).toBeNull();
    expect(hasBlockingConsistencyFailure(rows)).toBe(false);
  });
});
