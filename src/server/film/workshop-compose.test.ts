/**
 * 工坊 MCP 成片 → 应用内成片管线：
 * 分辨率/帧率入参、缺镜默认拒绝、已有镜头片段复用与音轨参数回填。
 */
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sizeSpecDims, toSizeSpec } from "~/lib/media/size-presets";
import type { CompositionPlan } from "~/server/workshop/final-compose";

const deps = vi.hoisted(() => ({
  composeFilm:
    vi.fn<(filmId: string, options?: unknown) => Promise<{ audit: null; status: "done" }>>(),
  createFilmFromProject:
    vi.fn<
      (input: {
        fps?: number;
        projectId: string;
        size?: unknown;
        subtitleOn?: boolean;
        title?: string;
        userId: string;
      }) => Promise<{ id: string; shots: number }>
    >(),
  filmRepository: {
    findById:
      vi.fn<
        (
          filmId: string,
        ) => Promise<{ error: string | null; finalVideo: string | null; status: string } | null>
      >(),
    markFailed: vi.fn<(filmId: string, error: string) => Promise<void>>(),
  },
  filmShotRepository: {
    listByFilm:
      vi.fn<
        (filmId: string) => Promise<Array<{ id: string; order: number; shotId: string | null }>>
      >(),
    markFailed: vi.fn<(shotId: string) => Promise<void>>(),
    patchParams: vi.fn<(shotId: string, patch: Record<string, unknown>) => Promise<void>>(),
    updateFromTask: vi.fn<
      (
        shotId: string,
        data: {
          duration?: number | null;
          progress: number;
          status: string;
          videoPath?: string | null;
        },
      ) => Promise<void>
    >(),
  },
  getSession: vi.fn(),
  network: {
    isUnsafeOutboundUrlError: (error: unknown): boolean => error instanceof Error,
    safeFetch: vi.fn<(url: string, init: unknown) => Promise<Response>>(),
  },
}));

vi.mock("~/lib/core/repository", () => ({
  filmRepository: deps.filmRepository,
  filmShotRepository: deps.filmShotRepository,
}));
vi.mock("~/server/workshop/repository", () => ({ getSession: deps.getSession }));
vi.mock("~/lib/network/outbound-url-core", () => deps.network);
vi.mock("./film-create", () => ({ createFilmFromProject: deps.createFilmFromProject }));
vi.mock("./compose-film", () => ({ composeFilm: deps.composeFilm }));

import { resolveComposeSizeSpec, runWorkshopCompose } from "./workshop-compose";

let generatedDir = "";
let previousGeneratedRoot: string | undefined;

function planOf(clips: Array<string | null>): CompositionPlan {
  return {
    exportedAt: "",
    project: "测试片",
    segments: clips.map((clipUrl, index) => ({
      clipUrl,
      dialogue: "",
      durationSec: index === 0 ? 2.5 : 3.5,
      imageUrl: null,
      motion: "medium",
      order: index + 1,
      prompt: `镜头 ${index + 1}`,
      scene: "场景",
      shotId: `s${index + 1}`,
      shotType: "medium",
      transition: "cut",
    })),
    totalDurationSec: 6,
    totalShots: clips.length,
  };
}

describe("workshop-compose：分辨率口径", () => {
  it("1k/2k/4k 与 1080p 别名折算到目标宽高", () => {
    expect(sizeSpecDims(resolveComposeSizeSpec(), "video")).toEqual({
      height: 1080,
      width: 1920,
    });
    expect(sizeSpecDims(resolveComposeSizeSpec("720p"), "video")).toEqual({
      height: 720,
      width: 1280,
    });
    expect(sizeSpecDims(resolveComposeSizeSpec("2k"), "video")).toEqual({
      height: 1440,
      width: 2560,
    });
    expect(sizeSpecDims(resolveComposeSizeSpec("4k"), "video")).toEqual({
      height: 2160,
      width: 3840,
    });
    expect(sizeSpecDims(resolveComposeSizeSpec("1080p"), "video")).toEqual({
      height: 1080,
      width: 1920,
    });
  });

  it("无法识别的分辨率显式报错", () => {
    expect(() => resolveComposeSizeSpec("8k")).toThrow("不支持的成片分辨率");
  });
});

describe("workshop-compose：应用成片管线", () => {
  beforeAll(async () => {
    generatedDir = await fs.mkdtemp(path.join(os.tmpdir(), "workshop-compose-"));
    previousGeneratedRoot = process.env["COMFYAPP_GENERATED_ROOT"];
    process.env["COMFYAPP_GENERATED_ROOT"] = generatedDir;
    await fs.mkdir(path.join(generatedDir, "clips"), { recursive: true });
    await fs.writeFile(path.join(generatedDir, "clips", "s1.mp4"), "clip-1");
    await fs.writeFile(path.join(generatedDir, "clips", "s2.mp4"), "clip-2");
  });

  afterAll(async () => {
    if (previousGeneratedRoot === undefined) {
      delete process.env["COMFYAPP_GENERATED_ROOT"];
    } else {
      process.env["COMFYAPP_GENERATED_ROOT"] = previousGeneratedRoot;
    }
    await fs.rm(generatedDir, { force: true, recursive: true });
  });

  beforeEach(() => {
    vi.clearAllMocks();
    deps.getSession.mockResolvedValue({
      shots: [{ audioUrl: "/api/generated/audio/s1.mp3", id: "s1" }, { id: "s2" }],
    });
    deps.filmShotRepository.listByFilm.mockResolvedValue([
      { id: "fs1", order: 0, shotId: "s1" },
      { id: "fs2", order: 1, shotId: "s2" },
    ]);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("缺镜（默认 strict=true）时不建片、不合成，并列出缺镜镜号与原因", async () => {
    const outcome = await runWorkshopCompose({
      input: {},
      plan: planOf(["/api/generated/clips/s1.mp4", null]),
      planPath: "/data/plan.json",
      projectId: "proj_1",
      sessionId: "sess_1",
      userId: "u1",
    });
    expect(outcome.status).toBe("failed");
    expect(outcome.error).toContain("第 2 镜（s2）");
    expect(outcome.missingShots).toEqual([expect.objectContaining({ order: 2, shotId: "s2" })]);
    expect(deps.createFilmFromProject).not.toHaveBeenCalled();
    expect(deps.composeFilm).not.toHaveBeenCalled();
  });

  it("已有片段按应用成片管线合成：透传分辨率/帧率、复用片段、回填音轨并返回 filmId", async () => {
    deps.createFilmFromProject.mockResolvedValue({ id: "film_1", shots: 2 });
    deps.composeFilm.mockResolvedValue({ audit: null, status: "done" });
    deps.filmRepository.findById.mockResolvedValue({
      error: null,
      finalVideo: "/api/generated/films/film_1.mp4",
      status: "DONE",
    });
    const outcome = await runWorkshopCompose({
      input: { fps: 30, resolution: "4k", title: "成片" },
      plan: planOf(["/api/generated/clips/s1.mp4", "/api/generated/clips/s2.mp4"]),
      planPath: "/data/plan.json",
      projectId: "proj_1",
      sessionId: "sess_1",
      userId: "u1",
    });
    expect(outcome).toEqual(
      expect.objectContaining({
        filmId: "film_1",
        missingShots: [],
        outputPath: "/api/generated/films/film_1.mp4",
        status: "succeeded",
      }),
    );
    const created = deps.createFilmFromProject.mock.calls[0]?.[0];
    expect(created).toEqual(
      expect.objectContaining({
        fps: 30,
        projectId: "proj_1",
        title: "成片",
        userId: "u1",
      }),
    );
    expect(sizeSpecDims(toSizeSpec(created?.size), "video")).toEqual({
      height: 2160,
      width: 3840,
    });
    expect(deps.filmShotRepository.patchParams).toHaveBeenCalledWith("fs1", {
      audioPath: "/api/generated/audio/s1.mp3",
      transition: "cut",
    });
    expect(deps.filmShotRepository.patchParams).toHaveBeenCalledWith("fs2", {
      transition: "cut",
    });
    expect(deps.filmShotRepository.updateFromTask).toHaveBeenCalledWith("fs1", {
      duration: 2.5,
      progress: 100,
      status: "SUCCEEDED",
      videoPath: "/api/generated/clips/s1.mp4",
    });
    expect(deps.filmShotRepository.updateFromTask).toHaveBeenCalledWith("fs2", {
      duration: 3.5,
      progress: 100,
      status: "SUCCEEDED",
      videoPath: "/api/generated/clips/s2.mp4",
    });
    expect(deps.composeFilm).toHaveBeenCalledWith("film_1");
  });

  it("审片档与显式插帧选项透传给 composeFilm；缺省仍只传 filmId", async () => {
    deps.createFilmFromProject.mockResolvedValue({ id: "film_opt", shots: 1 });
    deps.composeFilm.mockResolvedValue({ audit: null, status: "done" });
    deps.filmRepository.findById.mockResolvedValue({
      error: null,
      finalVideo: "/api/generated/films/film_opt.mp4",
      status: "DONE",
    });
    const outcome = await runWorkshopCompose({
      input: { encodeProfile: "review", interpolate: true },
      plan: planOf(["/api/generated/clips/s1.mp4"]),
      planPath: "/data/plan.json",
      projectId: "proj_1",
      sessionId: "sess_1",
      userId: "u1",
    });
    expect(outcome.status).toBe("succeeded");
    expect(deps.composeFilm).toHaveBeenCalledWith("film_opt", {
      encodeProfile: "review",
      interpolate: true,
    });
  });

  it("远程片段先经 safeFetch 落到产物根，再作为应用 Film 镜头参与合成", async () => {
    deps.network.safeFetch.mockResolvedValue(new Response("remote-video", { status: 200 }));
    deps.createFilmFromProject.mockResolvedValue({ id: "film_3", shots: 1 });
    deps.composeFilm.mockResolvedValue({ audit: null, status: "done" });
    deps.filmRepository.findById.mockResolvedValue({
      error: null,
      finalVideo: "/api/generated/films/film_3.mp4",
      status: "DONE",
    });
    const outcome = await runWorkshopCompose({
      input: {},
      plan: planOf(["https://cdn.example.com/videos/shot.webm?token=1"]),
      planPath: "/data/plan.json",
      projectId: "proj_1",
      sessionId: "sess_1",
      userId: "u1",
    });
    expect(outcome.status).toBe("succeeded");
    expect(deps.network.safeFetch).toHaveBeenCalledWith(
      "https://cdn.example.com/videos/shot.webm?token=1",
      expect.objectContaining({ scenario: "remote-media" }),
    );
    const update = deps.filmShotRepository.updateFromTask.mock.calls[0];
    expect(update?.[1].videoPath).toBe("/api/generated/workshop-compose/sess_1/01-s1.webm");
    await expect(
      fs.readFile(path.join(generatedDir, "workshop-compose", "sess_1", "01-s1.webm"), "utf8"),
    ).resolves.toBe("remote-video");
  });

  it("strict=false 时缺镜标失败，其余镜头仍交给应用成片管线并回报缺镜", async () => {
    deps.createFilmFromProject.mockResolvedValue({ id: "film_2", shots: 2 });
    deps.filmShotRepository.listByFilm.mockResolvedValue([
      { id: "fs1", order: 0, shotId: "s1" },
      { id: "fs2", order: 1, shotId: "s2" },
    ]);
    deps.composeFilm.mockResolvedValue({ audit: null, status: "done" });
    deps.filmRepository.findById.mockResolvedValue({
      error: null,
      finalVideo: "/api/generated/films/film_2.mp4",
      status: "DONE",
    });
    const outcome = await runWorkshopCompose({
      input: { strict: false },
      plan: planOf(["/api/generated/clips/s1.mp4", null]),
      planPath: "/data/plan.json",
      projectId: "proj_1",
      sessionId: "sess_1",
      userId: "u1",
    });
    expect(outcome.status).toBe("succeeded");
    expect(outcome.missingShots).toEqual([expect.objectContaining({ order: 2, shotId: "s2" })]);
    expect(outcome.renderNote).toContain("strict=false");
    expect(deps.filmShotRepository.markFailed).toHaveBeenCalledWith("fs2");
    expect(deps.composeFilm).toHaveBeenCalledWith("film_2");
  });

  it("非法帧率直接失败，不建片", async () => {
    const outcome = await runWorkshopCompose({
      input: { fps: 0 },
      plan: planOf(["/api/generated/clips/s1.mp4"]),
      planPath: "/data/plan.json",
      projectId: "proj_1",
      sessionId: "sess_1",
      userId: "u1",
    });
    expect(outcome.status).toBe("failed");
    expect(outcome.error).toContain("成片帧率");
    expect(deps.createFilmFromProject).not.toHaveBeenCalled();
  });
});
