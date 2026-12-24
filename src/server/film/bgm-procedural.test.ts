// 程序化配乐 WAV：头部合法、48kHz 立体声 16-bit、确定性（同预设逐字节一致）与落盘复用。
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ensureProceduralBgmFile, renderProceduralBgmWav } from "./bgm-procedural";

let tempDir = "";

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "bgm-procedural-"));
});

afterEach(async () => {
  await fs.rm(tempDir, { force: true, recursive: true });
});

describe("renderProceduralBgmWav", () => {
  it("输出 48kHz 立体声 16-bit RIFF/WAVE，头部与长度正确", () => {
    const wav = renderProceduralBgmWav("dusk");
    expect(wav.subarray(0, 4).toString("ascii")).toBe("RIFF");
    expect(wav.subarray(8, 12).toString("ascii")).toBe("WAVE");
    expect(wav.readUInt16LE(22)).toBe(2);
    expect(wav.readUInt32LE(24)).toBe(48_000);
    expect(wav.readUInt16LE(34)).toBe(16);
    expect(wav.length).toBe(44 + 12 * 48_000 * 2 * 2);
  });

  it("同一预设逐字节一致；不同预设内容不同", () => {
    expect(renderProceduralBgmWav("night").equals(renderProceduralBgmWav("night"))).toBe(true);
    expect(renderProceduralBgmWav("dusk").equals(renderProceduralBgmWav("night"))).toBe(false);
  });
});

describe("ensureProceduralBgmFile", () => {
  it("首次生成预设 WAV，二次复用同一文件", async () => {
    const first = await ensureProceduralBgmFile("dusk", tempDir);
    expect(first).toBe(path.join(tempDir, "preset-dusk.wav"));
    const stat = await fs.stat(first);
    expect(stat.size).toBe(renderProceduralBgmWav("dusk").length);
    const second = await ensureProceduralBgmFile("dusk", tempDir);
    expect(second).toBe(first);
  });
});
