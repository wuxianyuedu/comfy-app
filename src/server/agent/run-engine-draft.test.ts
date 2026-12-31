// FR-TM-07 低清草稿 → 批准 → 高清正式档 引擎集成用例（只在正式档对通过镜头出高清图）。
import { beforeEach, describe, expect, it, vi } from "vitest";

const { completeLLM, completeLLMStructured, getLLMConfig } = vi.hoisted(() => ({
  completeLLM: vi.fn((_cfg: unknown, _msgs: unknown): string => "# 剧本"),
  completeLLMStructured: vi.fn<(cfg: unknown, msgs: unknown, schema: unknown) => Promise<unknown>>(
    () => Promise.resolve([]),
  ),
  getLLMConfig: vi.fn(() => ({})),
}));
vi.mock("~/lib/llm/server", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory65(
    getLLMConfig,
    completeLLM,
    completeLLMStructured,
  ),
);
vi.mock("~/lib/llm/prompts", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory15(),
);
const synthesizeFirstFrame = vi.hoisted(() =>
  vi.fn((_opts: unknown) =>
    Promise.resolve({ imageUrl: "/api/generated/final.png", taskId: "task-mock-1" }),
  ),
);
vi.mock("~/lib/comfyui/firstframe", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory12(synthesizeFirstFrame),
);
const generateShotPreview = vi.hoisted(() =>
  vi.fn((_opts: unknown): Promise<string | null> => Promise.resolve(null)),
);
vi.mock("~/server/film/preview", () => ({ generateShotPreview }));
vi.mock("~/server/film/orchestrator", () => ({
  createFilmFromProject: vi.fn(() => ({ id: "film-1", shots: 2 })),
  startFilm: vi.fn(() => undefined),
}));
vi.mock("~/server/agent/review", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory50(),
);
vi.mock("~/server/db", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory03(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);

import { productionRepository } from "~/lib/core/repository-production";
import { isRecord } from "~/lib/is-record";
import { createRenderFarmRepo } from "~/lib/core/repository-render-farm";
import { runControlDecision } from "~/lib/production/run-control";
import { normalizeProductionRun, type ProductionRun } from "~/lib/production/run-types";
import { advanceRunLoop, resetRunLoopGuardsForTest } from "~/server/agent/run-engine";
import { getTestDb, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "user-a";
const PROJ = "proj_run_draft";

type StoredShot = { approved?: boolean; id: string; imageUrl?: string; previewUrl?: string };

async function seedProduction(): Promise<void> {
  await productionRepository.upsertForUser(USER, {
    id: PROJ,
    title: "T",
    type: "short_video",
    tone: "",
    logline: "",
    scriptMarkdown: "# 剧本",
    scenes: [],
    characters: [{ id: "c1", name: "小明", portraitUrl: "/p.png", threeViewUrl: "/t.png" }],
    shots: [
      { id: "a", index: 0, prompt: "pa", rev: 0, characterIds: ["c1"], duration: 3 },
      { id: "b", index: 1, prompt: "pb", rev: 0, characterIds: ["c1"], duration: 3 },
    ],
    progress: { stage: "script", rendered: true },
  });
  const row = await productionRepository.getForUser(USER, PROJ);
  const base = normalizeProductionRun(row?.run);
  const run: ProductionRun = {
    ...base,
    approvalMode: "auto",
    autoReview: false,
    draftFirst: true,
    imageWorkflowId: "wf-img",
    spend: {
      ...base.spend,
      prices: { apiPerCall: 0.1, gpuPerSecond: 0.5 },
      unit: "money",
    },
    status: "running",
  };
  await productionRepository.updateRun(USER, PROJ, run);
}

function isStoredShot(value: unknown): value is StoredShot {
  return isRecord(value) && typeof value["id"] === "string";
}

function shotsOf(value: unknown): Array<StoredShot> {
  return Array.isArray(value) ? value.filter(isStoredShot) : [];
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  resetRunLoopGuardsForTest();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
});

describe("低清草稿 → 批准 → 高清正式档", () => {
  it("草稿档出全镜头低清预览并停审批；批准后只对 approved=true 镜头出正式图", async () => {
    await seedProduction();
    const farmRepo = createRenderFarmRepo(tdb);
    await farmRepo.recordRenderNodeHeartbeat({
      nodeId: "node-a",
      rates: { apiCallsPerGeneration: 2, gpuSecondsPerImage: 10, gpuSecondsPerVideo: 30 },
      seenAt: new Date(),
    });
    generateShotPreview
      .mockResolvedValueOnce("/api/generated/draft-a.png")
      .mockResolvedValueOnce("/api/generated/draft-b.png");

    await advanceRunLoop(USER, PROJ);

    expect(synthesizeFirstFrame).not.toHaveBeenCalled();
    expect(generateShotPreview).toHaveBeenCalledTimes(2);
    const blockedRow = await productionRepository.getForUser(USER, PROJ);
    const blocked = normalizeProductionRun(blockedRow?.run);
    expect(blocked.status).toBe("awaiting_approval");
    expect(blocked.awaitingStage).toBe("shots");
    expect(blocked.awaitingReason).toContain("草稿档已全部生成");
    expect(blocked.draftShotRev).toEqual({ a: 0, b: 0 });
    expect(blocked.farmSummary?.estimatedGpuSeconds).toBe(80);
    expect(blocked.farmSummary?.estimatedApiCalls).toBe(8);
    const drafts = shotsOf(blockedRow?.shots);
    expect(drafts.map((shot) => shot.previewUrl)).toEqual([
      "/api/generated/draft-a.png",
      "/api/generated/draft-b.png",
    ]);
    expect(drafts.every((shot) => shot.imageUrl === undefined)).toBe(true);

    const marked = drafts.map((shot) => ({ ...shot, approved: shot.id === "a" }));
    await productionRepository.patchContent(USER, PROJ, { shots: marked });
    const approved = runControlDecision("approve", blocked);
    if (approved.noop) {
      throw new Error("草稿停点 approve 不应 noop");
    }
    expect(approved.next.draftApproved).toBe(true);
    await productionRepository.updateRun(USER, PROJ, approved.next);

    resetRunLoopGuardsForTest();
    await advanceRunLoop(USER, PROJ);

    expect(synthesizeFirstFrame).toHaveBeenCalledTimes(1);
    const finalRow = await productionRepository.getForUser(USER, PROJ);
    const done = normalizeProductionRun(finalRow?.run);
    expect(done.status).toBe("done");
    expect(done.processedShotRev).toEqual({ a: 0 });
    const finals = shotsOf(finalRow?.shots);
    expect(finals.find((shot) => shot.id === "a")?.imageUrl).toBe("/api/generated/final.png");
    expect(finals.find((shot) => shot.id === "b")?.imageUrl).toBeUndefined();
  });
});
