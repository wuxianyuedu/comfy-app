/**
 * 真实 ffmpeg drawtext 中文水印冒烟：不 mock `compose-ffmpeg`，用显式 CJK
 * 字体渲染两段不同中文署名，验证退出码、无 Fontconfig 字体缺失告警、PNG 非空且
 * 两次渲染字节确实不同（证明字形真的画出来而非统一的豆腐块）。
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  buildShareWatermarkText,
  buildWatermarkFilter,
  buildWatermarkFontCandidates,
} from "~/lib/share-token/watermark";
import { runFFmpeg } from "~/server/film/compose-ffmpeg";

const ffmpegBin = process.env["FFMPEG_BIN"] ?? "ffmpeg";
const ffmpegOk = spawnSync(ffmpegBin, ["-version"], { stdio: "ignore" }).status === 0;
const cjkFont = buildWatermarkFontCandidates().find((candidate) => existsSync(candidate));
const ready = ffmpegOk && cjkFont !== undefined;
const itReady = it.skipIf(!ready);

let tmpDir = "";

afterEach(async () => {
  if (tmpDir !== "") {
    await rm(tmpDir, { force: true, recursive: true });
    tmpDir = "";
  }
});

async function renderWatermark(recipient: string, fontPath: string): Promise<Buffer> {
  const dir = tmpDir;
  const textPath = path.join(dir, `text-${recipient}.txt`);
  const pngPath = path.join(dir, `out-${recipient}.png`);
  await writeFile(
    textPath,
    buildShareWatermarkText({
      expiresAt: new Date(Date.UTC(2027, 0, 2, 8, 0, 0)),
      generatedAt: new Date(Date.UTC(2027, 0, 1, 8, 0, 0)),
      recipient,
    }),
    "utf8",
  );
  const result = await runFFmpeg(
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=1600x200:d=1",
      "-frames:v",
      "1",
      "-vf",
      buildWatermarkFilter(textPath, fontPath),
      pngPath,
    ],
    undefined,
    30_000,
  );
  expect(result.code).toBe(0);
  expect(result.stderr).not.toMatch(/Fontconfig error|Cannot load default config|No such file/iu);
  const bytes = await readFile(pngPath);
  expect(bytes.length).toBeGreaterThan(200);
  expect(bytes.subarray(0, 8)).toEqual(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  );
  return bytes;
}

describe("分享预览水印真实 ffmpeg 渲染", () => {
  itReady("显式中文字体渲染中文署名：成功、无缺字体告警、不同署名渲染结果不同", async () => {
    tmpDir = await mkdtemp(path.join(tmpdir(), "comfy-watermark-"));
    const fontPath = cjkFont;
    if (fontPath === undefined) {
      throw new Error("缺少 CJK 字体");
    }
    const first = await renderWatermark("张三", fontPath);
    const second = await renderWatermark("李四", fontPath);
    expect(first.equals(second)).toBe(false);
  });
});
