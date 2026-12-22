/**
 * MCP 取图降采样判据：常见图 ≤maxWidth 时直接回原图（不必装 ffmpeg）；
 * 超过上限才走 ffmpeg，失败时回原图并带 warning，不阻断「看图」闭环。
 */
import { promises as fs } from "node:fs";
import { describe, expect, it, vi } from "vitest";

const runFFmpeg = vi.hoisted(() => vi.fn());
vi.mock("~/server/film/compose-ffmpeg", () => ({ runFFmpeg }));

import {
  downscaleImageForMcp,
  imageDimensionsOf,
  loadImageContentBlock,
} from "./workshop-image-content";

const ONE_PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

/** 构造带 PNG 签名与 IHDR 宽高的假图（足够让尺寸判据工作）。 */
function fakePng(width: number, height: number): Buffer {
  const buf = Buffer.alloc(64);
  Buffer.from([0x89, 0x50, 0x4e, 0x47]).copy(buf, 0);
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  return buf;
}

describe("workshop-image-content 降采样", () => {
  it("PNG 尺寸读取得出；长边 ≤maxWidth 时原样返回且不调 ffmpeg", async () => {
    const img = fakePng(640, 480);
    expect(imageDimensionsOf(img)).toEqual({ height: 480, width: 640 });
    runFFmpeg.mockClear();
    const result = await downscaleImageForMcp({ buffer: img, maxWidth: 1024, mime: "image/png" });
    expect(result).toMatchObject({ downscaled: false, height: 480, width: 640 });
    expect(result.buffer).toBe(img);
    expect(runFFmpeg).not.toHaveBeenCalled();
  });

  it("长边超限时调用 ffmpeg 缩放并产出 image/png", async () => {
    runFFmpeg.mockImplementationOnce(async (args: Array<string>) => {
      const outputPath = args.at(-1) ?? "";
      await fs.writeFile(outputPath, ONE_PIXEL_PNG);
      return { code: 0, stderr: "" };
    });
    const result = await downscaleImageForMcp({
      buffer: fakePng(2048, 1024),
      maxWidth: 1024,
      mime: "image/png",
    });
    expect(runFFmpeg).toHaveBeenCalled();
    expect(result).toMatchObject({ downscaled: true, height: 1, mime: "image/png", width: 1 });
    expect(result.buffer.equals(ONE_PIXEL_PNG)).toBe(true);
  });

  it("ffmpeg 失败时回原图并带 warning，不把取图链路打断", async () => {
    runFFmpeg.mockResolvedValueOnce({ code: 1, stderr: "no ffmpeg" });
    const original = fakePng(2048, 1024);
    const result = await downscaleImageForMcp({
      buffer: original,
      maxWidth: 1024,
      mime: "image/png",
    });
    expect(result.downscaled).toBe(false);
    expect(result.buffer).toBe(original);
    expect(result.warning).toContain("ffmpeg 降采样失败");
  });

  it("loadImageContentBlock 从 data URL 产出 MCP image 块与元数据", async () => {
    const dataUrl = `data:image/png;base64,${ONE_PIXEL_PNG.toString("base64")}`;
    const loaded = await loadImageContentBlock({ src: dataUrl });
    expect(loaded.block).toEqual({
      data: ONE_PIXEL_PNG.toString("base64"),
      mimeType: "image/png",
      type: "image",
    });
    expect(loaded.meta).toMatchObject({
      bytes: ONE_PIXEL_PNG.byteLength,
      downscaled: false,
      maxWidth: 1024,
      mimeType: "image/png",
      url: dataUrl,
      height: 1,
      width: 1,
    });
  });
});
