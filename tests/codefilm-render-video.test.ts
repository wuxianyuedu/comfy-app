/** P3-B：真渲染执行器的行为测试（ffmpeg 缺席 / 成功 / 失败）。 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  filmsRoot: "codefilm-render-test-root",
}));

vi.mock("~/server/film/compose-film", () => ({
  createStderrTailSink: () => ({ sink: vi.fn(), text: () => "" }),
  isFFmpegAvailable: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("~/lib/media/output-paths", async (importOriginal) => {
  const original = await importOriginal<typeof OutputPathsModule>();
  return { ...original, filmsRoot: () => mocks.filmsRoot };
});

import type * as OutputPathsModule from "~/lib/media/output-paths";
import { renderVideo } from "~/server/codefilm/render-video";
import type { RenderPlan } from "~/lib/codefilm/render-plan";

const PLAN: RenderPlan = {
  entities: [],
  fps: 24,
  frames: [],
  shots: [],
  title: "测试片",
  totalFrames: 24,
};

describe("codefilm / render-video", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("ffmpeg 缺席时抛 PRECONDITION_FAILED 且不执行渲染", async () => {
    const run = vi.fn();
    const err = await renderVideo(PLAN, "shot-1", {
      ffmpegAvailable: () => Promise.resolve(false),
      run,
    }).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "PRECONDITION_FAILED" });
    expect(run).not.toHaveBeenCalled();
  });

  it("渲染成功返回 URL 与输出路径，argv 带目标文件", async () => {
    let seenArgs: Array<string> = [];
    const result = await renderVideo(PLAN, "shot-1", {
      run: (args) => {
        seenArgs = args;
        return Promise.resolve({ code: 0, stderr: "" });
      },
    });
    expect(result.clipUrl).toContain("shot-1.mp4");
    expect(seenArgs.at(-1)).toBe(result.outputPath);
  });

  it("ffmpeg 非零退出抛 INTERNAL_SERVER_ERROR", async () => {
    const err = await renderVideo(PLAN, "shot-1", {
      run: () => Promise.resolve({ code: 1, stderr: "boom" }),
    }).catch((error: unknown) => error);
    expect(err).toMatchObject({ code: "INTERNAL_SERVER_ERROR" });
  });

  it("id 被净化成安全落盘名", async () => {
    const result = await renderVideo(PLAN, "../evil/name", {
      run: () => Promise.resolve({ code: 0, stderr: "" }),
    });
    expect(result.outputPath).toContain("evilname.mp4");
    expect(result.outputPath).not.toContain("..");
  });
});
