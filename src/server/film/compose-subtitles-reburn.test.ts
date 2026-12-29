// 字幕单独重烧：只读无字幕底片重跑字幕烧录段，不归一化镜头 / 不混音。
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  claimSubtitleCompose: vi.fn((_id: string) => Promise.resolve(true)),
  findById: vi.fn<(id: string) => Promise<unknown>>(),
  markDone: vi.fn((_id: string, _path: string) => Promise.resolve()),
  markFailed: vi.fn((_id: string, _error: string) => Promise.resolve()),
}));
const shotRepo = vi.hoisted(() => ({
  listByFilm: vi.fn<(id: string, opts?: unknown) => Promise<Array<unknown>>>(() =>
    Promise.resolve([]),
  ),
}));
const ffmpeg = vi.hoisted(() => ({ isFFmpegAvailable: vi.fn(() => Promise.resolve(true)) }));
const subtitles = vi.hoisted(() => ({
  buildSubtitleArtifacts: vi.fn(() => ({
    cues: [{ end: 2, start: 0, text: "你好。" }],
    fullSrt: "1\n00:00:00,000 --> 00:00:02,000\n你好。\n",
    hasDialogue: true,
    styleId: "anime-outline",
  })),
  burnSubtitlesOntoVideo: vi.fn((_args: Record<string, unknown>) => Promise.resolve()),
  writeSubtitleArtifact: vi.fn((_id: string, _artifacts: unknown) => Promise.resolve()),
}));
const verify = vi.hoisted(() => ({
  verifyComposeFilm: vi.fn<
    (args: { film: { subtitleBurnError?: string | null } }) => Promise<{
      audit: null;
      error: string | null;
      successLog: string | null;
    }>
  >(() => Promise.resolve({ audit: null, error: null, successLog: "ok" })),
}));
const log = vi.hoisted(() => ({ appendFilmLog: vi.fn(() => Promise.resolve()) }));

vi.mock("~/lib/core/repository", () => ({ filmRepository: repo, filmShotRepository: shotRepo }));
vi.mock("./compose-ffmpeg", () => ffmpeg);
vi.mock("./compose-subtitles", () => subtitles);
vi.mock("./compose-film-finish", () => verify);
vi.mock("./film-log", () => log);
vi.mock("~/lib/media/size-preset-fs.server", async () => {
  const { DEFAULT_SIZE_PRESET_TABLE } = await import("~/lib/media/size-presets");
  return { loadSizePresetTable: vi.fn(() => Promise.resolve(DEFAULT_SIZE_PRESET_TABLE)) };
});

import { filmsRoot } from "~/lib/media/output-paths";
import { composeFilmSubtitles } from "./compose-subtitles-reburn";

const film = {
  fps: 16,
  framesPerShot: 49,
  id: "f1",
  size: "1280x720",
  subtitleBurnError: "旧错误",
  subtitleOn: true,
  subtitleTrack: null,
  wordSubtitleOn: true,
};

let tempDir = "";
let previousRoot: string | undefined;

beforeEach(async () => {
  vi.clearAllMocks();
  previousRoot = process.env["COMFYAPP_GENERATED_ROOT"];
  tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "film-subtitles-reburn-"));
  process.env["COMFYAPP_GENERATED_ROOT"] = tempDir;
  await fs.mkdir(path.join(tempDir, "films"), { recursive: true });
  await fs.writeFile(path.join(tempDir, "films", "f1.base.mp4"), "base");
  repo.findById.mockResolvedValue(film);
  repo.claimSubtitleCompose.mockResolvedValue(true);
  repo.markDone.mockResolvedValue();
  repo.markFailed.mockResolvedValue();
  shotRepo.listByFilm.mockResolvedValue([
    { duration: 2, params: { dialogue: "你好。" }, status: "SUCCEEDED", videoPath: "/x.mp4" },
  ]);
  ffmpeg.isFFmpegAvailable.mockResolvedValue(true);
  subtitles.burnSubtitlesOntoVideo.mockResolvedValue();
  subtitles.writeSubtitleArtifact.mockResolvedValue();
  verify.verifyComposeFilm.mockResolvedValue({ audit: null, error: null, successLog: "ok" });
  log.appendFilmLog.mockResolvedValue();
});

afterEach(async () => {
  if (previousRoot === undefined) {
    delete process.env["COMFYAPP_GENERATED_ROOT"];
  } else {
    process.env["COMFYAPP_GENERATED_ROOT"] = previousRoot;
  }
  await fs.rm(tempDir, { force: true, recursive: true });
});

describe("composeFilmSubtitles", () => {
  it("只读底片并重跑字幕烧录段：不进入镜头归一化 / 混音", async () => {
    const result = await composeFilmSubtitles("f1");
    expect(result.status).toBe("done");
    expect(repo.claimSubtitleCompose).toHaveBeenCalledWith("f1");
    expect(shotRepo.listByFilm).toHaveBeenCalledWith("f1", {
      onlyWithVideo: true,
      status: "SUCCEEDED",
    });
    expect(subtitles.writeSubtitleArtifact).toHaveBeenCalledWith("f1", expect.any(Object));
    const burnArg = subtitles.burnSubtitlesOntoVideo.mock.calls[0]?.[0];
    expect(burnArg).toMatchObject({
      basePath: path.join(filmsRoot(), "f1.base.mp4"),
      finalPath: path.join(filmsRoot(), "f1.mp4"),
      id: "f1",
    });
    expect(verify.verifyComposeFilm.mock.calls[0]?.[0].film.subtitleBurnError).toBeNull();
    expect(repo.markDone).toHaveBeenCalledWith("f1", "/api/generated/films/f1.mp4");
    expect(repo.markFailed).not.toHaveBeenCalled();
  });

  it("缺少无字幕底片：直接给出可行动错误，不改影片状态", async () => {
    await fs.rm(path.join(tempDir, "films", "f1.base.mp4"), { force: true });
    const result = await composeFilmSubtitles("f1");
    expect(result).toMatchObject({ status: "failed" });
    expect(result.error).toContain("缺少无字幕底片");
    expect(repo.claimSubtitleCompose).not.toHaveBeenCalled();
  });

  it("抢锁失败（正在合成 / 状态不允许）：返回失败且不烧录", async () => {
    repo.claimSubtitleCompose.mockResolvedValueOnce(false);
    const result = await composeFilmSubtitles("f1");
    expect(result.status).toBe("failed");
    expect(subtitles.burnSubtitlesOntoVideo).not.toHaveBeenCalled();
  });

  it("烧录失败：落 FAILED 且保留「字幕未烧录」错误", async () => {
    subtitles.burnSubtitlesOntoVideo.mockRejectedValueOnce(new Error("字幕未烧录：bad filter"));
    const result = await composeFilmSubtitles("f1");
    expect(result.status).toBe("failed");
    expect(result.error).toContain("字幕未烧录");
    expect(repo.markFailed).toHaveBeenCalledWith("f1", expect.stringContaining("字幕未烧录"));
  });
});
