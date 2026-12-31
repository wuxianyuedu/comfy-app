import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory67(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { farmRouter } from "~/server/api/routers/farm";
import { createRenderFarmRepo } from "~/lib/core/repository-render-farm";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(farmRouter);
const tdb = getTestDb();
const caller = () => createCaller(makeCtx());

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("farm 控制面", () => {
  it("setQuota 落库后 status 可读回；节点列表带在线判定与心跳读数", async () => {
    const saved = await caller().setQuota({
      maxActiveByProject: { p1: 2 },
      maxActiveTotal: 3,
      timeWindows: [{ end: "06:00", maxActive: 1, start: "22:00" }],
    });
    expect(saved).toEqual({
      maxActiveByProject: { p1: 2 },
      maxActiveTotal: 3,
      timeWindows: [{ end: "06:00", maxActive: 1, start: "22:00" }],
    });
    const repo = createRenderFarmRepo(tdb);
    await repo.recordRenderNodeHeartbeat({
      capabilities: { gpuCount: 2, vramMb: 24_000, models: ["sdxl"] },
      name: "节点甲",
      nodeId: "node-a",
      rates: { gpuSecondsPerImage: 12 },
      seenAt: new Date(),
    });
    const status = await caller().status();
    expect(status.quota).toEqual(saved);
    expect(status.nodes).toHaveLength(1);
    expect(status.nodes[0]).toMatchObject({
      capabilities: { gpuCount: 2, models: ["sdxl"], vramMb: 24_000 },
      id: "node-a",
      name: "节点甲",
      online: true,
    });
  });
});
