// 成片混音：影片 BGM 设置（音量 / 淡入淡出 / 循环）与程序化预设进入 ffmpeg 参数，loudnorm 默认开启。
import { promises as fs } from "node:fs";
import type * as NodeFs from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const runFFmpeg = vi.hoisted(() =>
  vi.fn<(args: Array<string>, cwd?: string) => Promise<{ code: number; stderr: string }>>(() =>
    Promise.resolve({ code: 0, stderr: "" }),
  ),
);
const ensurePreset = vi.hoisted(() => vi.fn(() => Promise.resolve("/tmp/preset-dusk.wav")));
const appendFilmLog = vi.hoisted(() => vi.fn(() => Promise.resolve()));
const probeFilmMock = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({ duration: 4, hasAudio: true, hasVideo: true, height: 720, width: 1280 }),
  ),
);
const runFilmAuditMock = vi.hoisted(() =>
  vi.fn(() =>
    Promise.resolve({ blackSeconds: 0, frozenLongest: 0, loudnessLufs: -15.8, silentSeconds: 0 }),
  ),
);

vi.mock("~/lib/core/repository", () => ({
  filmRepository: {},
  filmShotRepository: { listByFilm: vi.fn(() => Promise.resolve([])) },
}));
vi.mock("./compose-ffmpeg", () => ({
  runFFmpeg,
  isFFmpegAvailable: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("./bgm-procedural", () => ({ ensureProceduralBgmFile: ensurePreset }));
vi.mock("./film-log", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory37(appendFilmLog),
);
vi.mock("./film-quality", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  probeFilm: probeFilmMock,
}));
vi.mock("./film-audit", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  runFilmAudit: runFilmAuditMock,
}));
vi.mock("~/lib/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory28(),
);
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory69(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory67(),
);
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return {
    ...actual,
    promises: {
      ...actual.promises,
      copyFile: vi.fn(() => Promise.resolve()),
      stat: vi.fn(() => Promise.resolve({ isFile: () => true })),
    },
  };
});

import { mixFilmAudio, verifyComposeFilm } from "./compose-film-finish";

const FILM = {
  bgmFadeIn: 1,
  bgmFadeOut: 2,
  bgmLoop: true,
  bgmName: "preset:dusk",
  bgmVolume: 0.5,
  fps: 16,
  framesPerShot: 49,
  id: "f-bgm",
};

function shotWithAudio(audioPath: string | null) {
  return {
    duration: 4,
    params: audioPath === null ? {} : { audioPath },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  runFFmpeg.mockResolvedValue({ code: 0, stderr: "" });
  ensurePreset.mockResolvedValue("/tmp/preset-dusk.wav");
  appendFilmLog.mockResolvedValue();
});

describe("mixFilmAudio · BGM 设置进入混音", () => {
  it("程序化预设 + 对白：循环输入、音量 / 淡入淡出与 loudnorm 全进滤镜图", async () => {
    await mixFilmAudio({
      concatPath: "/tmp/concat.mp4",
      film: FILM,
      finalPath: "/tmp/out.mp4",
      id: "f-bgm",
      options: {},
      shots: [shotWithAudio("/api/generated/audio/a.mp3")],
      tmpDir: "/tmp",
    });
    expect(ensurePreset).toHaveBeenCalledWith("dusk");
    expect(runFFmpeg).toHaveBeenCalledTimes(1);
    const args = runFFmpeg.mock.calls[0]?.[0] ?? [];
    const loopIdx = args.indexOf("-stream_loop");
    expect(loopIdx).toBeGreaterThanOrEqual(0);
    expect(args[loopIdx + 1]).toBe("-1");
    expect(args).toContain("/tmp/preset-dusk.wav");
    const filter = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(filter).toContain("volume=0.5");
    expect(filter).toContain("afade=t=in:st=0:d=1.00");
    expect(filter).toContain("afade=t=out:st=2.00:d=2.00");
    expect(filter).toContain("loudnorm=I=-16:TP=-1.5:LRA=11");
    expect(fs.copyFile).not.toHaveBeenCalled();
  });

  it("只有 BGM 没有对白也会混入（不再直接复制无音轨版本）", async () => {
    await mixFilmAudio({
      concatPath: "/tmp/concat.mp4",
      film: { ...FILM, bgmFadeIn: 0, bgmFadeOut: 0, bgmLoop: false, bgmVolume: 0.35 },
      finalPath: "/tmp/out.mp4",
      id: "f-bgm",
      options: {},
      shots: [shotWithAudio(null)],
      tmpDir: "/tmp",
    });
    expect(runFFmpeg).toHaveBeenCalledTimes(1);
    expect(fs.copyFile).not.toHaveBeenCalled();
    const args = runFFmpeg.mock.calls[0]?.[0] ?? [];
    expect(args).not.toContain("-stream_loop");
    expect(args.join(" ")).toContain("/tmp/preset-dusk.wav");
  });

  it("选段镜头对白轨按选段区间裁剪，后续对白起点按有效时长推进", async () => {
    await mixFilmAudio({
      concatPath: "/tmp/concat.mp4",
      film: { ...FILM, bgmName: null },
      finalPath: "/tmp/out.mp4",
      id: "f-seg",
      options: {},
      shots: [
        { duration: 2, params: {} },
        {
          duration: 4,
          params: {
            audioPath: "/api/generated/audio/a.mp3",
            segments: [{ end: 2, purpose: "选段", start: 1 }],
          },
        },
        {
          duration: 3,
          params: { audioPath: "/api/generated/audio/b.mp3" },
        },
      ],
      tmpDir: "/tmp",
    });
    const args = runFFmpeg.mock.calls[0]?.[0] ?? [];
    const filter = args[args.indexOf("-filter_complex") + 1] ?? "";
    expect(filter).toContain(
      "[1:a]atrim=start=1.00:end=2.00,asetpts=PTS-STARTPTS,adelay=2000|2000[d0]",
    );
    expect(filter).toContain("[2:a]adelay=3000|3000[d1]");
  });
});

describe("verifyComposeFilm · 音轨与响度自检", () => {
  const film = {
    ...FILM,
    bgmName: "preset:dusk",
    subtitleBurnError: null,
    subtitleOn: false,
  };

  it("通过时把 loudnorm 读数写进自检成功日志", async () => {
    const result = await verifyComposeFilm({
      film,
      finalPath: "/tmp/out.mp4",
      fullSrt: "",
      hasDialogue: true,
      id: "f-bgm",
      shots: [{ duration: 4, params: { dialogue: "你好。" } }],
      size: { height: 720, width: 1280 },
    });
    expect(result.error).toBeNull();
    expect(result.audit?.loudnessLufs).toBe(-15.8);
    expect(result.successLog).toContain("响度 -15.8 LUFS");
  });

  it("有对白未走口型通道的镜头：交付自检给覆盖告警与读数", async () => {
    const result = await verifyComposeFilm({
      film: { ...film, bgmName: null },
      finalPath: "/tmp/out.mp4",
      fullSrt: "",
      hasDialogue: true,
      id: "f-lip-coverage",
      shots: [{ duration: 4, params: { dialogue: "你好。", videoVia: "i2v" } }],
      size: { height: 720, width: 1280 },
    });
    expect(result.error).toBeNull();
    expect(result.successLog).toContain("口型覆盖 0/1");
    expect(appendFilmLog).toHaveBeenCalledWith(
      "f-lip-coverage",
      "warn",
      expect.stringContaining("1 镜有对白但未走口型通道"),
    );
  });

  it("应有音轨却缺音轨时自检硬失败", async () => {
    probeFilmMock.mockResolvedValueOnce({
      duration: 4,
      hasAudio: false,
      hasVideo: true,
      height: 720,
      width: 1280,
    });
    const result = await verifyComposeFilm({
      film,
      finalPath: "/tmp/out.mp4",
      fullSrt: "",
      hasDialogue: true,
      id: "f-bgm",
      shots: [{ duration: 4, params: { dialogue: "你好。" } }],
      size: { height: 720, width: 1280 },
    });
    expect(result.error).toContain("成片缺少音轨");
  });

  it("期望时长按选段有效时长算（选段镜只算 1 秒）", async () => {
    probeFilmMock.mockResolvedValueOnce({
      duration: 20,
      hasAudio: true,
      hasVideo: true,
      height: 720,
      width: 1280,
    });
    const result = await verifyComposeFilm({
      film: { ...film, bgmName: null },
      finalPath: "/tmp/out.mp4",
      fullSrt: "",
      hasDialogue: true,
      id: "f-seg-duration",
      shots: [
        {
          duration: 5,
          params: {
            dialogue: "你好。",
            segments: [{ end: 2, purpose: "选段", start: 1 }],
          },
        },
      ],
      size: { height: 720, width: 1280 },
    });
    expect(result.error).toContain("与请求 1s 不符");
  });
});
