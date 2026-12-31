/**
 * FR-SR-02 单集目标时长在 updateEpisode 上的可设置 / 可清空语义（独立用例文件，避免继续撑大 series.test.ts）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory56(importOriginal),
);
vi.mock("~/lib/comfyui/executor-continuation", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory43(),
);
vi.mock("~/lib/comfyui/executor-mode", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory31(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { seriesRouter } from "./series";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(seriesRouter);
const tdb = getTestDb();
const userCaller = () => createCaller(makeCtx());

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("updateEpisode 单集目标时长", () => {
  it("可设置并清空 targetDurationSec", async () => {
    const caller = userCaller();
    const s = await caller.create({ title: "S" });
    if (!s) {
      throw new Error("seed series failed");
    }
    const se = await caller.createSeason({ seriesId: s.id });
    if (!se) {
      throw new Error("seed season failed");
    }
    const ep = await caller.createEpisode({ seasonId: se.id });
    if (!ep) {
      throw new Error("seed ep failed");
    }
    const set = await caller.updateEpisode({ id: ep.id, targetDurationSec: 180 });
    expect(set?.targetDurationSec).toBe(180);
    const cleared = await caller.updateEpisode({ id: ep.id, targetDurationSec: null });
    expect(cleared?.targetDurationSec).toBeNull();
  });
});
