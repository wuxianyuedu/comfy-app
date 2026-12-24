// BGM 曲库读取：预设在前、上传文件按名排序、时长读不到落 null。
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./film-quality", () => ({ probeFilm: vi.fn(() => Promise.resolve(null)) }));

import { listBgmLibrary } from "./bgm-library";

let tempDir = "";

beforeEach(async () => {
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "bgm-library-"));
  await fs.mkdir(path.join(tempDir, "bgm"), { recursive: true });
  await fs.writeFile(path.join(tempDir, "bgm", "bgm-2_雨声.mp3"), "x");
  await fs.writeFile(path.join(tempDir, "bgm", "bgm-1_主题.wav"), "x");
  await fs.writeFile(path.join(tempDir, "bgm", "notes.txt"), "not audio");
});

afterEach(async () => {
  await fs.rm(tempDir, { force: true, recursive: true });
});

describe("listBgmLibrary", () => {
  it("返回内置预设 + 上传音频文件，忽略非音频；时长可读", async () => {
    const probe = vi.fn((file: string) =>
      Promise.resolve({ duration: file.endsWith(".mp3") ? 33.3 : 12.5 }),
    );
    const tracks = await listBgmLibrary(path.join(tempDir, "bgm"), probe);
    expect(tracks.map((track) => track.ref)).toEqual([
      "preset:dusk",
      "preset:night",
      "bgm-1_主题.wav",
      "bgm-2_雨声.mp3",
    ]);
    expect(tracks[0]).toMatchObject({ source: "preset", loop: true, loopEndSec: 12 });
    expect(tracks[2]).toMatchObject({
      source: "uploaded",
      label: "bgm-1_主题",
      durationSec: 12.5,
      loopStartSec: 0,
      loopEndSec: 12.5,
      tags: ["上传"],
    });
    expect(probe).toHaveBeenCalledTimes(2);
  });

  it("目录不存在时仍返回内置预设；探针失败时长落 null", async () => {
    const tracks = await listBgmLibrary(path.join(tempDir, "missing"), vi.fn());
    expect(tracks.map((track) => track.ref)).toEqual(["preset:dusk", "preset:night"]);
    const failed = await listBgmLibrary(
      path.join(tempDir, "bgm"),
      vi.fn(() => Promise.reject(new Error("ffprobe missing"))),
    );
    expect(failed[2]?.durationSec).toBeNull();
  });
});
