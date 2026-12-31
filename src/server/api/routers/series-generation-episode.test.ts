/** FR-CF-08 单集入队：batchGenerateSeason 可选 episodeNumber 只入队指定集，其余集不受影响。 */
import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal()),
  logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));
vi.mock("~/lib/comfyui/executor-continuation", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory43(),
);
vi.mock("~/lib/comfyui/executor-mode", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory31(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { seriesRouter } from "~/server/api/routers/series";
import { seriesGenerationRouter } from "~/server/api/routers/series-generation";
import * as schema from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createSeriesCaller = createCallerFactory(seriesRouter);
const createGenCaller = createCallerFactory(seriesGenerationRouter);
const testDb = getTestDb();

function requireValue<T>(value: T | undefined, label: string): T {
  if (value === undefined) {
    throw new Error(`seed ${label} failed`);
  }
  return value;
}

beforeEach(() => {
  testDb.$reset();
  vi.clearAllMocks();
  seedUser(testDb, { email: "a@test.dev", id: "user-a" });
});

describe("FR-CF-08 batchGenerateSeason 单集过滤", () => {
  it("按 episodeNumber 只入队指定集", async () => {
    const caller = createSeriesCaller(makeCtx());
    const series = requireValue(await caller.create({ title: "S1" }), "series");
    const season = requireValue(await caller.createSeason({ seriesId: series.id }), "season");
    const ep1 = requireValue(
      await caller.createEpisode({ episodeNumber: 1, seasonId: season.id }),
      "episode 1",
    );
    const ep2 = requireValue(
      await caller.createEpisode({ episodeNumber: 2, seasonId: season.id }),
      "episode 2",
    );
    const pid1 = "p-frsr04-only-ep1";
    const pid2 = "p-frsr04-only-ep2";
    await testDb.insert(schema.production).values([
      { id: pid1, shots: [{ id: "e1s1" }], userId: "user-a" },
      { id: pid2, shots: [{ id: "e2s1" }], userId: "user-a" },
    ]);
    await testDb
      .update(schema.episode)
      .set({ projectId: pid1 })
      .where(eq(schema.episode.id, ep1.id));
    await testDb
      .update(schema.episode)
      .set({ projectId: pid2 })
      .where(eq(schema.episode.id, ep2.id));
    await testDb.insert(schema.workflowTemplate).values({
      id: "wt-frsr04-episode",
      name: "指定集工作流",
      rawJson: { nodes: [{ id: "n1" }] },
      taskType: "IMG",
      userId: "user-a",
    });

    const res = await createGenCaller(makeCtx()).batchGenerateSeason({
      episodeNumber: 2,
      seasonId: season.id,
      workflowId: "wt-frsr04-episode",
    });

    expect(res).toEqual({ enqueued: 1, invalid: 0, skippedActive: 0, skippedSucceeded: 0 });
    const tasks1 = await testDb.select().from(schema.task).where(eq(schema.task.projectId, pid1));
    const tasks2 = await testDb.select().from(schema.task).where(eq(schema.task.projectId, pid2));
    expect(tasks1).toHaveLength(0);
    expect(tasks2.map((task) => task.shotId)).toEqual(["e2s1"]);
  });
});
