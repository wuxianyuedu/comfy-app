// 逐镜视频等待态不走「步数烧穿」：等待步必须休眠并退还执行步数预算。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { execVideos } = vi.hoisted(() => ({ execVideos: vi.fn() }));
vi.mock("~/server/agent/run-videos", () => ({ execVideos }));
vi.mock("~/lib/llm/server", () => ({
  completeLLM: vi.fn(),
  completeLLMStructured: vi.fn(),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/prompts", () => ({ buildScriptMarkdownMessages: () => [] }));
vi.mock("~/lib/comfyui/firstframe", () => ({ synthesizeFirstFrame: vi.fn() }));
vi.mock("~/server/film/preview", () => ({ generateShotPreview: vi.fn() }));
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: vi.fn(),
  startFilm: vi.fn(),
}));
vi.mock("~/server/agent/review", () => ({
  reviewContent: vi.fn(),
  reviewScript: vi.fn(),
  reviseScript: vi.fn(),
  reviewShotImage: vi.fn(),
  regenerateShot: vi.fn(),
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { productionRepository } from "~/lib/core/repository-production";
import { createRunSpend } from "~/lib/production/run-spend";
import {
  markActionProcessed,
  normalizeProductionRun,
  type ProductionRun,
  type ProductionRunView,
} from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { runEngineTick } from "~/server/agent/run-engine-tick";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run_video_wait";

async function seedVideoRun(): Promise<void> {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters: [{ id: "c1" }],
    shots: [
      {
        id: "a",
        index: 0,
        prompt: "p",
        rev: 0,
        imageUrl: "/x.png",
        characterIds: ["c1"],
        duration: 3,
      },
    ],
    progress: { stage: "script", rendered: false },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const base = normalizeProductionRun(row?.run);
  await productionRepository.updateRun(USER, PROJ, {
    ...base,
    status: "running",
    approvalMode: "auto",
    spend: createRunSpend({ startedAt: "2026-01-01T00:00:00.000Z", unit: "gpuSeconds" }),
    videoShotRev: {},
  });
}

beforeEach(() => {
  tdb.$reset();
  execVideos.mockReset();
  execVideos.mockImplementation(() =>
    Promise.resolve({
      ok: true,
      skipLog: true,
      waiting: true,
      summary: "逐镜视频生成中",
    }),
  );
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("run 逐镜视频等待态", () => {
  it("等待步按拍休眠、不消耗执行步数；超等待预算落「逐镜视频等待超时」而非步数超限", async () => {
    await seedVideoRun();

    vi.useFakeTimers();
    try {
      const loop = advanceRunLoop(USER, PROJ, { filmWaitMaxTicks: 2 });
      await vi.runAllTimersAsync();
      await loop;
    } finally {
      vi.useRealTimers();
    }

    expect(execVideos).toHaveBeenCalledTimes(3);
    const run = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))?.run);
    expect(run.status).toBe("failed");
    expect(run.error).toContain("逐镜视频等待超时");
    expect(run.error).not.toContain("步数超限");
  });

  it("逐镜视频就绪步（skipLog）带回的 run 进展必须落库，否则下一拍重复判未完成", async () => {
    await seedVideoRun();
    execVideos.mockImplementationOnce(
      (
        _u: string,
        _p: string,
        run: ProductionRun,
        view: ProductionRunView,
        shotIds: Array<string>,
      ) =>
        Promise.resolve({
          ok: true,
          skipLog: true,
          summary: "逐镜视频已就绪，等待成片阶段合成",
          run: {
            ...markActionProcessed(run, view, { kind: "render_videos", shotIds }),
            videoDoneAt: "2026-01-01T00:00:00.000Z",
          },
        }),
    );

    const outcome = await runEngineTick(USER, PROJ, {
      autoBudget: false,
      filmWaitMaxTicks: 3,
      filmWaitTicks: 0,
    });

    expect(outcome).toBe("next");
    const run = normalizeProductionRun((await productionRepository.getForUser(USER, PROJ))?.run);
    expect(run.videoDoneAt).not.toBe("");
    expect(run.videoShotRev).toEqual({ a: 0 });
    expect(run.currentStep).toBeNull();
    expect(run.spend.paidActions).toBe(0);
  });
});
