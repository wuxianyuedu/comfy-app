// 成片字幕轨与烧录阶段：只认台词、一句一条、样式 force_style、烧录失败不静默。
import { promises as fs } from "node:fs";
import type * as NodeFs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const repo = vi.hoisted(() => ({
  setSubtitleBurnError: vi.fn((_id: string, _error: string | null) => Promise.resolve()),
}));
const runFFmpeg = vi.hoisted(() =>
  vi.fn<(args: Array<string>) => Promise<{ code: number; stderr: string }>>(() =>
    Promise.resolve({ code: 0, stderr: "" }),
  ),
);
const appendFilmLog = vi.hoisted(() => vi.fn(() => Promise.resolve()));

vi.mock("~/lib/core/repository", () => ({ filmRepository: repo }));
vi.mock("./compose-ffmpeg", () => ({ runFFmpeg }));
vi.mock("./film-log", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory37(appendFilmLog),
);
vi.mock("node:fs", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeFs>();
  return {
    ...actual,
    promises: {
      ...actual.promises,
      copyFile: vi.fn(() => Promise.resolve()),
      rm: vi.fn(() => Promise.resolve()),
      stat: vi.fn(() => Promise.resolve({ isFile: () => true })),
      writeFile: vi.fn(() => Promise.resolve()),
    },
  };
});

import { filmsRoot } from "~/lib/media/output-paths";
import {
  buildSubtitleArtifacts,
  burnSubtitlesOntoVideo,
  writeSubtitleArtifact,
} from "./compose-subtitles";

const film = {
  fps: 16,
  framesPerShot: 49,
  id: "f-sub",
  subtitleBurnError: null,
  subtitleOn: true,
  subtitleTrack: null,
  wordSubtitleOn: true,
};

beforeEach(() => {
  vi.clearAllMocks();
  runFFmpeg.mockResolvedValue({ code: 0, stderr: "" });
  repo.setSubtitleBurnError.mockResolvedValue();
  appendFilmLog.mockResolvedValue();
});

describe("buildSubtitleArtifacts", () => {
  it("台词一句一条、毫秒时间轴；标题与提示词不进入字幕", () => {
    const artifacts = buildSubtitleArtifacts(film, [
      {
        duration: 4,
        heading: "场景一",
        params: { dialogue: "第一句。第二句。", duration: 4 },
        prompt: "PROMPT_SHOULD_NOT_APPEAR",
      },
    ]);
    expect(artifacts.cues.map((cue) => cue.text)).toEqual(["第一句。", "第二句。"]);
    expect(artifacts.cues[0]?.start).toBe(0);
    expect(artifacts.cues[1]?.end).toBeCloseTo(4, 3);
    expect(artifacts.fullSrt).not.toContain("场景一");
    expect(artifacts.fullSrt).not.toContain("PROMPT_SHOULD_NOT_APPEAR");
    expect(artifacts.hasDialogue).toBe(true);
    expect(artifacts.styleId).toBe("anime-outline");
  });

  it("没有台词时返回空轨与 hasDialogue=false", () => {
    const artifacts = buildSubtitleArtifacts(film, [
      { duration: 3, heading: "标题", params: {}, prompt: "提示词" },
    ]);
    expect(artifacts.cues).toEqual([]);
    expect(artifacts.fullSrt).toBe("");
    expect(artifacts.hasDialogue).toBe(false);
  });

  it("已保存的校对轨优先于现场生成（含样式预设）", () => {
    const artifacts = buildSubtitleArtifacts(
      {
        ...film,
        subtitleTrack: {
          items: [{ end: 2.5, start: 0.5, text: "改过的字幕" }],
          styleId: "anime-yellow",
        },
      },
      [{ duration: 4, params: { dialogue: "原台词。" } }],
    );
    expect(artifacts.cues).toEqual([{ end: 2.5, start: 0.5, text: "改过的字幕" }]);
    expect(artifacts.styleId).toBe("anime-yellow");
  });

  it("词级开关关闭时不使用词轴（按句长分配）", () => {
    const artifacts = buildSubtitleArtifacts({ ...film, wordSubtitleOn: false }, [
      {
        duration: 4,
        params: {
          audioWords: [{ end: 3.5, start: 0.5, text: "你好" }],
          dialogue: "你好。",
        },
      },
    ]);
    expect(artifacts.cues[0]).toMatchObject({ end: 4, start: 0, text: "你好。" });
  });

  it("中间镜选段后，后续字幕游标按选段有效时长推进（不再按整镜累加）", () => {
    const artifacts = buildSubtitleArtifacts(film, [
      { duration: 2, params: { dialogue: "第一镜。" } },
      {
        duration: 4,
        params: {
          dialogue: "第二镜。",
          segments: [{ end: 2, purpose: "选段", start: 1 }],
        },
      },
      { duration: 3, params: { dialogue: "第三镜。" } },
    ]);
    expect(artifacts.cues).toEqual([
      { end: 2, start: 0, text: "第一镜。" },
      { end: 3, start: 2, text: "第二镜。" },
      { end: 6, start: 3, text: "第三镜。" },
    ]);
  });

  it("选段镜头的词级时间轴平移到选段窗口内并裁掉窗口外词", () => {
    const artifacts = buildSubtitleArtifacts(film, [
      {
        duration: 5,
        params: {
          audioWords: [
            { end: 0.8, start: 0.2, text: "你" },
            { end: 1.8, start: 1.2, text: "好" },
          ],
          dialogue: "你好。",
          segments: [{ end: 2, purpose: "选段", start: 1 }],
        },
      },
    ]);
    expect(artifacts.cues).toEqual([{ end: 0.8, start: 0.2, text: "你好。" }]);
  });
});

describe("writeSubtitleArtifact", () => {
  it("写独立 SRT 文件；空轨删除旧文件", async () => {
    await writeSubtitleArtifact("f-srt", {
      cues: [{ end: 1, start: 0, text: "你好" }],
      fullSrt: "1\n00:00:00,000 --> 00:00:01,000\n你好\n",
      hasDialogue: true,
      styleId: "anime-outline",
    });
    expect(fs.writeFile).toHaveBeenCalledWith(
      path.join(filmsRoot(), "f-srt.srt"),
      expect.stringContaining("你好"),
      "utf8",
    );
    await writeSubtitleArtifact("f-srt", {
      cues: [],
      fullSrt: "",
      hasDialogue: false,
      styleId: "anime-outline",
    });
    expect(fs.rm).toHaveBeenCalledWith(path.join(filmsRoot(), "f-srt.srt"), { force: true });
  });
});

describe("burnSubtitlesOntoVideo", () => {
  const artifacts = {
    cues: [{ end: 2, start: 0, text: "你好。" }],
    fullSrt: "1\n00:00:00,000 --> 00:00:02,000\n你好。\n",
    hasDialogue: true,
    styleId: "anime-outline",
  };

  it("烧录成功：带 force_style 调用 ffmpeg，清理烧录错误并记日志", async () => {
    await burnSubtitlesOntoVideo({
      artifacts,
      basePath: "/tmp/base.mp4",
      film,
      finalPath: "/tmp/final.mp4",
      id: "f-burn",
    });
    expect(runFFmpeg).toHaveBeenCalledTimes(1);
    const args = runFFmpeg.mock.calls[0]?.[0] ?? [];
    expect(args.join(" ")).toContain("force_style='FontName=Noto Sans CJK SC");
    expect(args.join(" ")).toContain("FontSize=28");
    expect(args.join(" ")).toContain("Outline=2");
    expect(args).toContain("/tmp/base.mp4");
    expect(args.at(-1)).toBe("/tmp/final.mp4");
    expect(repo.setSubtitleBurnError).toHaveBeenCalledWith("f-burn", null);
    expect(appendFilmLog).toHaveBeenCalledWith(
      "f-burn",
      "success",
      expect.stringContaining("字幕已烧录"),
    );
  });

  it("烧录失败：记录错误并抛「字幕未烧录」，绝不静默重试无字幕", async () => {
    runFFmpeg.mockResolvedValueOnce({ code: 1, stderr: "No such filter: subtitles" });
    await expect(
      burnSubtitlesOntoVideo({
        artifacts,
        basePath: "/tmp/base.mp4",
        film,
        finalPath: "/tmp/final.mp4",
        id: "f-burn-fail",
      }),
    ).rejects.toThrow("字幕未烧录");
    expect(runFFmpeg).toHaveBeenCalledTimes(1);
    expect(repo.setSubtitleBurnError).toHaveBeenCalledWith(
      "f-burn-fail",
      "No such filter: subtitles",
    );
    expect(fs.copyFile).not.toHaveBeenCalled();
  });

  it("无台词 / 关字幕：直接复制底片为成片，不调用 ffmpeg 烧录", async () => {
    await burnSubtitlesOntoVideo({
      artifacts: { ...artifacts, cues: [], fullSrt: "", hasDialogue: false },
      basePath: "/tmp/base.mp4",
      film,
      finalPath: "/tmp/final.mp4",
      id: "f-copy",
    });
    expect(runFFmpeg).not.toHaveBeenCalled();
    expect(fs.copyFile).toHaveBeenCalledWith("/tmp/base.mp4", "/tmp/final.mp4");
    expect(repo.setSubtitleBurnError).toHaveBeenCalledWith("f-copy", null);
  });
});
