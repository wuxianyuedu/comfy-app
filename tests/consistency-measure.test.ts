/**
 * 色板直方图命中读数（纯量测层）：用真实 PNG 字节过 decodePng + paletteHitOf，
 * 确认命中率按色号计算、脏色号被丢弃、缺色号不冒充 0 分。
 */
import { describe, expect, it } from "vitest";

import { decodePng } from "~/lib/character/quality-check";
import { colorSwatchesOf, parseHexColor, paletteHitOf } from "~/lib/workshop/consistency-measure";
import { normalizeBibleAsset } from "~/lib/workshop/consistency-bible";
import { makePng } from "./helpers/png-fixture";

/** 4×2 像素：前三列是参考色 #2B3A67，末列是红色。 */
function swatchPng(): Uint8Array {
  const pixels = new Uint8Array(4 * 2 * 3);
  for (let y = 0; y < 2; y += 1) {
    for (let x = 0; x < 4; x += 1) {
      const base = (y * 4 + x) * 3;
      const [r, g, b] = x < 3 ? [43, 58, 103] : [220, 20, 20];
      pixels[base] = r;
      pixels[base + 1] = g;
      pixels[base + 2] = b;
    }
  }
  return makePng(4, 2, pixels);
}

describe("色板量测", () => {
  it("色号解析只收 #RGB / #RRGGBB，脏值丢弃", () => {
    expect(parseHexColor("#2B3A67")).toEqual([43, 58, 103]);
    expect(parseHexColor("#fff")).toEqual([255, 255, 255]);
    expect(parseHexColor("红色")).toBeNull();
    expect(parseHexColor("#12")).toBeNull();
  });

  it("从圣经色号锚点与视觉圣经里去重收集参考色", () => {
    const asset = normalizeBibleAsset({
      anchors: [{ id: "color", kind: "colorSwatch", ref: "#2b3a67" }],
      id: "char-a",
      kind: "character",
      name: "角色A",
    });
    expect(asset).not.toBeNull();
    expect(colorSwatchesOf([asset!], "暖色调 #2B3A67 与 #FFCC00")).toEqual([
      [43, 58, 103],
      [255, 204, 0],
    ]);
  });

  it("真实 PNG 解码后按命中像素占比给色板命中率", () => {
    const decoded = decodePng(swatchPng());
    expect(decoded).not.toBeNull();
    expect(paletteHitOf(decoded!, [[43, 58, 103]])).toBe(0.75);
    expect(paletteHitOf(decoded!, [])).toBeNull();
    expect(paletteHitOf(decoded!, [[0, 0, 0]])).toBe(0);
  });
});
