// run 执行器把成片选项传给 createFilmFromProject（逐镜视频与成片两条路径共用）。
import { beforeEach, describe, expect, it, vi } from "vitest";

const orchestrator = vi.hoisted(() => ({
  createFilmFromProject: vi.fn((_input: Record<string, unknown>) =>
    Promise.resolve({ id: "film-1", shots: 1 }),
  ),
  startFilm: vi.fn((_id: string, _opts?: unknown) => Promise.resolve(undefined)),
}));
vi.mock("~/server/film/orchestrator", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory07(orchestrator),
);
const prodRepo = vi.hoisted(() => ({
  claimFilmStart: vi.fn(() => Promise.resolve(true)),
  clearFilmStart: vi.fn(() => Promise.resolve(true)),
}));
vi.mock("~/lib/core/repository-production", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory49(prodRepo),
);
const filmRepo = vi.hoisted(() => ({ findById: vi.fn() }));
const filmShotRepo = vi.hoisted(() => ({ listByFilm: vi.fn(() => Promise.resolve([])) }));
vi.mock("~/lib/core/repository", () => ({
  filmRepository: filmRepo,
  filmShotRepository: filmShotRepo,
}));
const recoverFilmStart = vi.hoisted(() => vi.fn(() => Promise.resolve(null)));
vi.mock("~/server/agent/run-film-recovery", () => ({ recoverFilmStart }));
vi.mock("~/server/agent/review", () => ({
  reviewContent: vi.fn(),
  reviewShotImage: vi.fn(),
}));
const logger = vi.hoisted(() => ({
  debug: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
}));
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory17(logger),
);

import { normalizeProductionRun } from "~/lib/production/run-types";
import { execFilm } from "~/server/agent/run-engine-execs-shot";
import { execVideos } from "~/server/agent/run-videos";

const RUN = normalizeProductionRun({
  status: "running",
  visualBible: "冷蓝夜景",
  negativeExtra: "no neon",
  styleSlug: "anime",
  size: { ratio: "16:9", clarity: "2k" },
  fps: 24,
  imageWorkflowId: "wf_img",
  videoWorkflowId: "wf_vid",
  ttsWorkflowId: "wf_tts",
});

beforeEach(() => {
  vi.clearAllMocks();
  orchestrator.createFilmFromProject.mockResolvedValue({ id: "film-1", shots: 1 });
  recoverFilmStart.mockResolvedValue(null);
  prodRepo.claimFilmStart.mockResolvedValue(true);
});

describe("execFilm / execVideos · 成片参数贯通", () => {
  it("execFilm 把视觉圣经 / 负面 / 风格锚 / 画幅 / 帧率传给 createFilmFromProject", async () => {
    const res = await execFilm("u1", "p1", RUN);
    expect(res.ok).toBe(true);
    expect(orchestrator.createFilmFromProject).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        projectId: "p1",
        videoWorkflowId: "wf_vid",
        imageWorkflowId: "wf_img",
        ttsWorkflowId: "wf_tts",
        visualBible: "冷蓝夜景",
        negativeExtra: "no neon",
        styleSlug: "anime",
        size: { ratio: "16:9 横屏", clarity: "2k", multiple: 64 },
        fps: 24,
      }),
    );
  });

  it("execVideos 起逐镜视频时同样带这些参数（不让视频阶段丢掉视觉圣经 / 画幅）", async () => {
    const view = {
      characterCount: 0,
      characters: [],
      filmRendered: false,
      hasScript: true,
      scriptDigest: "",
      shots: [],
    };
    const res = await execVideos("u1", "p1", RUN, view, ["a"]);
    expect(res.ok).toBe(true);
    expect(orchestrator.createFilmFromProject).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "u1",
        projectId: "p1",
        shotIds: ["a"],
        ttsWorkflowId: "wf_tts",
        visualBible: "冷蓝夜景",
        negativeExtra: "no neon",
        styleSlug: "anime",
        size: { ratio: "16:9 横屏", clarity: "2k", multiple: 64 },
        fps: 24,
      }),
    );
    expect(orchestrator.startFilm).toHaveBeenCalledWith("film-1", { skipCompose: true });
  });

  it("run 选定 skillSlug 时成片风格锚优先跟随 skill（优先于 styleSlug）", async () => {
    const withSkill = normalizeProductionRun({
      status: "running",
      styleSlug: "anime",
      skillSlug: "anime-cel-tv",
    });
    await execFilm("u1", "p1", withSkill);
    expect(orchestrator.createFilmFromProject).toHaveBeenCalledWith(
      expect.objectContaining({ styleSlug: "anime-cel-tv" }),
    );
  });

  it("未指定的选项回落 undefined（建片沿用项目 / 默认档）", async () => {
    const bare = normalizeProductionRun({ status: "running" });
    await execFilm("u1", "p1", bare);
    const called = orchestrator.createFilmFromProject.mock.calls[0]?.[0] ?? {};
    expect(called["visualBible"]).toBeUndefined();
    expect(called["negativeExtra"]).toBeUndefined();
    expect(called["styleSlug"]).toBeUndefined();
    expect(called["size"]).toBeUndefined();
    expect(called["fps"]).toBeUndefined();
    expect(called["ttsWorkflowId"]).toBeUndefined();
  });
});
