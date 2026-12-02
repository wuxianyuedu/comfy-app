/**
 * 交付包清单与缺口核验（ISSUE #5509 / G-DELIVER / #5486）：交付包文件清单组装、必填 kind
 * 缺口核验的纯函数契约。
 */
import { describe, expect, it } from "vitest";

import { deliveryPackageFiles, deliveryPackageGaps } from "./delivery-package";
import type { DeliveryPackageFile } from "./delivery-package";

describe("deliveryPackageFiles", () => {
  it("只收有路径的文件；多轨音频逐条进清单", () => {
    const files = deliveryPackageFiles({
      finalVideoPath: "films/f1.mp4",
      audioPaths: ["films/f1.aac", "films/f1.bgm"],
      subtitlePath: "films/f1",
      storyboardPath: "delivery/f1-storyboard.csv",
      assetsPath: "delivery/f1-assets.json",
      provenancePath: "delivery/f1-provenance.json",
    });
    expect(files).toEqual([
      { kind: "final-video", path: "films/f1.mp4" },
      { kind: "subtitle", path: "films/f1" },
      { kind: "audio", path: "films/f1.aac" },
      { kind: "audio", path: "films/f1.bgm" },
      { kind: "storyboard", path: "delivery/f1-storyboard.csv" },
      { kind: "assets", path: "delivery/f1-assets.json" },
      { kind: "provenance", path: "delivery/f1-provenance.json" },
    ]);
  });

  it("空值不进清单", () => {
    expect(deliveryPackageFiles({})).toEqual([]);
    expect(deliveryPackageFiles({ finalVideoPath: "", subtitlePath: null })).toEqual([]);
  });
});

describe("deliveryPackageGaps", () => {
  it("必填 kind 齐全时无缺口", () => {
    const files: Array<DeliveryPackageFile> = [
      { kind: "final-video", path: "films/f1.mp4" },
      { kind: "subtitle", path: "films/f1" },
      { kind: "audio", path: "films/f1.aac" },
      { kind: "storyboard", path: "delivery/f1-storyboard.csv" },
      { kind: "assets", path: "delivery/f1-assets.json" },
      { kind: "provenance", path: "delivery/f1-provenance.json" },
    ];
    expect(deliveryPackageGaps(files)).toEqual([]);
  });

  it("缺齐必填 kind 时按 REQUIRED_KINDS 顺序返回缺口", () => {
    expect(deliveryPackageGaps([{ kind: "final-video", path: "films/f1.mp4" }])).toEqual([
      "subtitle",
      "audio",
      "storyboard",
      "assets",
      "provenance",
    ]);
  });
});
