/** 精灵图序列导出纯函数用例（#5854）：元数据与 ZIP STORE 形状。 */
import { describe, expect, it } from "vitest";

import { buildSpriteSheetMetadata, createZip } from "./sprite-sheet-export";

describe("buildSpriteSheetMetadata", () => {
  it("16 帧 / 4×4 / 12 FPS / 循环生成 16 条帧元数据", () => {
    const metadata = buildSpriteSheetMetadata({
      columns: 4,
      fps: 12,
      loop: true,
      name: "火焰爆发",
      rows: 4,
    });
    expect(metadata.frameCount).toBe(16);
    expect(metadata.durationMs).toBe(1328);
    expect(metadata.frames[0]).toEqual({
      durationMs: 83,
      filename: "frames/frame-0001.png",
      index: 1,
    });
    expect(metadata.frames.at(-1)?.filename).toBe("frames/frame-0016.png");
  });
});

describe("createZip", () => {
  it("生成带 UTF-8 文件名与中央目录的 ZIP STORE", async () => {
    const encoder = new TextEncoder();
    const zip = createZip([
      { data: encoder.encode("png"), name: "frames/frame-0001.png" },
      { data: encoder.encode("{}"), name: "metadata.json" },
    ]);
    const bytes = new Uint8Array(await zip.arrayBuffer());
    const text = new TextDecoder().decode(bytes);
    expect(String.fromCharCode(...bytes.slice(0, 4))).toBe("PK\u0003\u0004");
    expect(text).toContain("frames/frame-0001.png");
    expect(text).toContain("metadata.json");
    expect(String.fromCharCode(...bytes.slice(-22, -18))).toBe("PK\u0005\u0006");
  });
});
