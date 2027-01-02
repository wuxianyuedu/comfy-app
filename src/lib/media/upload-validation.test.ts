import { describe, expect, it } from "vitest";

import { extForMime } from "./mime-ext";
import { validateUploadedFile } from "./upload-validation";

const IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const AUDIO_MIME = new Set([
  "audio/mpeg",
  "audio/wav",
  "audio/x-wav",
  "audio/mp4",
  "audio/x-m4a",
  "audio/ogg",
]);
const DOC_MIME = new Set([
  "text/plain",
  "text/markdown",
  "application/json",
  "application/pdf",
  "application/zip",
  "application/msword",
]);

const textBytes = (value: string) => new TextEncoder().encode(value);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MP4 = (() => {
  const bytes = new Uint8Array(12);
  bytes.set([0x66, 0x74, 0x79, 0x70], 4);
  bytes.set(textBytes("mp42"), 8);
  return bytes;
})();
const SVG = textBytes('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const HTML = textBytes("<!doctype html><script>alert(1)</script>");

describe("validateUploadedFile —— 伪装 MIME / 后缀一律拒绝", () => {
  it("evil.svg 配 text/plain / audio/mpeg / image/png 都必须被拒", () => {
    const cases = [
      { allowedMime: IMAGE_MIME, declaredMime: "image/png", bytes: PNG },
      { allowedMime: AUDIO_MIME, declaredMime: "audio/mpeg", bytes: textBytes("ID3") },
      { allowedMime: DOC_MIME, declaredMime: "text/plain", bytes: textBytes("hello") },
    ];
    for (const one of cases) {
      const result = validateUploadedFile({ ...one, fileName: "evil.svg" });
      expect(result.ok).toBe(false);
    }
  });

  it("HTML / JS 后缀即使声明合法 MIME 也被拒", () => {
    expect(
      validateUploadedFile({
        allowedMime: IMAGE_MIME,
        bytes: PNG,
        declaredMime: "image/png",
        fileName: "evil.html",
      }).ok,
    ).toBe(false);
    expect(
      validateUploadedFile({
        allowedMime: DOC_MIME,
        bytes: textBytes("alert(1)"),
        declaredMime: "text/plain",
        fileName: "evil.js",
      }).ok,
    ).toBe(false);
  });

  it("内容是 SVG / HTML 但后缀与声明是合法类型时仍被拒", () => {
    for (const bytes of [SVG, HTML]) {
      expect(
        validateUploadedFile({
          allowedMime: DOC_MIME,
          bytes,
          declaredMime: "text/plain",
          fileName: "note.txt",
        }).ok,
      ).toBe(false);
      expect(
        validateUploadedFile({
          allowedMime: IMAGE_MIME,
          bytes,
          declaredMime: "image/png",
          fileName: "photo.png",
        }).ok,
      ).toBe(false);
    }
  });

  it("音频伪装成 MP3 / 图片伪装成 PNG 被魔数核对拒绝", () => {
    expect(
      validateUploadedFile({
        allowedMime: AUDIO_MIME,
        bytes: textBytes("<svg></svg>"),
        declaredMime: "audio/mpeg",
        fileName: "song.mp3",
      }).ok,
    ).toBe(false);
    expect(
      validateUploadedFile({
        allowedMime: IMAGE_MIME,
        bytes: textBytes("not a png"),
        declaredMime: "image/png",
        fileName: "photo.png",
      }).ok,
    ).toBe(false);
    expect(
      validateUploadedFile({
        allowedMime: DOC_MIME,
        bytes: textBytes("{not-json}"),
        declaredMime: "application/json",
        fileName: "data.json",
      }).ok,
    ).toBe(false);
  });

  it("后缀与声明类型不一致（png 内容 + .jpg 名）被拒", () => {
    expect(
      validateUploadedFile({
        allowedMime: IMAGE_MIME,
        bytes: PNG,
        declaredMime: "image/png",
        fileName: "photo.jpg",
      }).ok,
    ).toBe(false);
  });
});

describe("validateUploadedFile —— 合法内容返回由 MIME 推导的安全后缀", () => {
  it("PNG / MP3 / 文本 / JSON / PDF / ZIP 正常通过", () => {
    expect(
      validateUploadedFile({
        allowedMime: IMAGE_MIME,
        bytes: PNG,
        declaredMime: "image/png",
        fileName: "photo.png",
      }),
    ).toEqual({ ext: "png", mime: "image/png", ok: true });
    expect(
      validateUploadedFile({
        allowedMime: AUDIO_MIME,
        bytes: textBytes("ID3"),
        declaredMime: "audio/mpeg",
        fileName: "主题曲.mp3",
      }),
    ).toEqual({ ext: "mp3", mime: "audio/mpeg", ok: true });
    expect(
      validateUploadedFile({
        allowedMime: DOC_MIME,
        bytes: textBytes("hello"),
        declaredMime: "text/plain",
        fileName: "note.txt",
      }),
    ).toEqual({ ext: "txt", mime: "text/plain", ok: true });
    expect(
      validateUploadedFile({
        allowedMime: DOC_MIME,
        bytes: textBytes('{"ok":true}'),
        declaredMime: "application/json",
        fileName: "data.json",
      }),
    ).toEqual({ ext: "json", mime: "application/json", ok: true });
    expect(
      validateUploadedFile({
        allowedMime: DOC_MIME,
        bytes: textBytes("%PDF-1.7"),
        declaredMime: "application/pdf",
        fileName: "doc.pdf",
      }),
    ).toEqual({ ext: "pdf", mime: "application/pdf", ok: true });
    expect(
      validateUploadedFile({
        allowedMime: DOC_MIME,
        bytes: new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]),
        declaredMime: "application/zip",
        fileName: "pack.zip",
      }),
    ).toEqual({ ext: "zip", mime: "application/zip", ok: true });
  });

  it("没有后缀的文件按已校验 MIME 推导扩展名", () => {
    const result = validateUploadedFile({
      allowedMime: AUDIO_MIME,
      bytes: textBytes("ID3"),
      declaredMime: "audio/mpeg",
      fileName: "录音",
    });
    expect(result).toEqual({ ext: "mp3", mime: "audio/mpeg", ok: true });
  });

  it("视频 MP4 通过", () => {
    expect(
      validateUploadedFile({
        allowedMime: new Set(["video/mp4"]),
        bytes: MP4,
        declaredMime: "video/mp4",
        fileName: "clip.mp4",
      }),
    ).toEqual({ ext: "mp4", mime: "video/mp4", ok: true });
  });

  it("文档 MIME 的扩展名映射收在 extForMime 唯一出口", () => {
    expect(extForMime("application/pdf")).toBe("pdf");
    expect(extForMime("application/json")).toBe("json");
    expect(extForMime("text/plain")).toBe("txt");
    expect(extForMime("text/markdown")).toBe("md");
    expect(extForMime("application/zip")).toBe("zip");
  });
});
