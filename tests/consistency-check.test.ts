/**
 * 一致性读数生产者：角色卡走 normalizeBibleAsset 归一，PNG 镜头图产出真实
 * paletteHit；缺图落「没量到」并附原因，未接评测器显式「未实现」，promptLint
 * 对视觉圣经 / 额外负面词逐镜核对。
 */
import { describe, expect, it, vi } from "vitest";

import {
  bibleAssetsOf,
  measureConsistency,
  type MediaBytesOutcome,
} from "~/server/workshop/consistency-check";
import { makePng } from "./helpers/png-fixture";

const VISUAL_BIBLE = "统一暖色调胶片 #2B3A67";
const NEGATIVE_EXTRA = "文字水印";

const character = {
  appearance: "黑发少年 #2B3A67",
  costume: "黑色风衣",
  id: "char-a",
  name: "角色A",
  rev: 2,
  threeViewUrl: "/api/generated/three.png",
};

/** 4×2 像素：全为参考色 #2B3A67。 */
function solidSwatchPng(): Uint8Array {
  const pixels = new Uint8Array(4 * 2 * 3);
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = 43;
    pixels[i + 1] = 58;
    pixels[i + 2] = 103;
  }
  return makePng(4, 2, pixels);
}

const loadOk = vi.fn((): Promise<MediaBytesOutcome> =>
  Promise.resolve({ bytes: solidSwatchPng(), ok: true }),
);

describe("一致性读数生产者", () => {
  it("角色卡归一成圣经资产，三视图 / 服装 / 色号锚点齐备，脏卡丢弃", () => {
    const assets = bibleAssetsOf([character, { id: "" }, null], VISUAL_BIBLE);
    expect(assets).toHaveLength(1);
    expect(assets[0]?.version).toBe(2);
    expect(assets[0]?.anchors.map((anchor) => anchor.kind)).toEqual([
      "threeView",
      "costumeVariant",
      "colorSwatch",
    ]);
  });

  it("有参考色号与 PNG 镜头图时产出真实 paletteHit，且未实现维度单列", async () => {
    const result = await measureConsistency(
      {
        characters: [character],
        negativeExtra: NEGATIVE_EXTRA,
        shots: [
          {
            characterIds: ["char-a"],
            id: "shot-1",
            imageUrl: "/api/generated/shot-1.png",
            negativePrompt: `lowres, ${NEGATIVE_EXTRA}`,
            prompt: `近景，黑发少年，${VISUAL_BIBLE}`,
          },
        ],
        visualBible: VISUAL_BIBLE,
      },
      loadOk,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.reading).toEqual({ paletteHit: 1 });
    expect(result.queue.failed).toEqual([]);
    expect(result.queue.unmeasured).toEqual([]);
    expect(result.queue.unimplemented).toEqual(["shot-1"]);
    expect(result.queue.unimplementedLabels.some((label) => label.includes("人脸 embedding"))).toBe(
      true,
    );
    expect(result.promptLint).toEqual([]);
  });

  it("缺图时落没量到并给可读原因，不伪造色板分数", async () => {
    const result = await measureConsistency(
      {
        characters: [character],
        shots: [{ characterIds: ["char-a"], id: "shot-2" }],
        visualBible: VISUAL_BIBLE,
      },
      loadOk,
    );
    expect(result.rows[0]?.reading).toEqual({});
    expect(result.rows[0]?.note).toContain("尚未生成");
    expect(result.queue.unmeasured).toEqual(["shot-2"]);
    expect(result.queue.failed).toEqual([]);
  });

  it("镜头提示词漏掉视觉圣经 / 额外负面词时，promptLintIssues 逐项报出", async () => {
    const result = await measureConsistency(
      {
        characters: [character],
        negativeExtra: NEGATIVE_EXTRA,
        shots: [{ id: "shot-3", negativePrompt: "lowres", prompt: "近景" }],
        visualBible: VISUAL_BIBLE,
      },
      loadOk,
    );
    expect(result.promptLint.map((issue) => issue.code)).toEqual([
      "VISUAL_BIBLE",
      "NEGATIVE_EXTRA",
    ]);
    expect(result.promptLint[0]?.message).toContain("必含项");
    expect(result.promptLint[1]?.message).toContain("负面词");
  });

  it("图片读取失败留下原因，不抛错中断整集读数", async () => {
    const result = await measureConsistency(
      {
        characters: [character],
        shots: [{ characterIds: ["char-a"], id: "shot-4", imageUrl: "/api/generated/missing.png" }],
        visualBible: VISUAL_BIBLE,
      },
      () => Promise.resolve({ ok: false, reason: "读取镜头图失败：文件不存在" }),
    );
    expect(result.rows[0]?.note).toContain("文件不存在");
    expect(result.queue.unmeasured).toEqual(["shot-4"]);
  });
});
