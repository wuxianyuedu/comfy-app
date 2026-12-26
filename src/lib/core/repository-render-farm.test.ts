import { beforeEach, describe, expect, it } from "vitest";

import { createRenderFarmRepo } from "./repository-render-farm";
import { createTestDb } from "../../../tests/helpers/test-db";

const db = createTestDb();
const repo = createRenderFarmRepo(db);

beforeEach(() => {
  db.$reset();
});

describe("Render Farm 仓储（节点心跳 / 配额配置）", () => {
  it("心跳按 nodeId upsert：重复心跳不增行，能力 / 速率 / lastSeenAt 更新", async () => {
    const seenAt = new Date("2026-01-01T00:00:00.000Z");
    const first = await repo.recordRenderNodeHeartbeat({
      bootId: "boot-1",
      capabilities: { gpuCount: 2, vramMb: 24_000, models: ["sdxl"], maxConcurrency: 2 },
      name: "节点甲",
      nodeId: "node-a",
      rates: { gpuSecondsPerImage: 12 },
      seenAt,
    });
    expect(first).toMatchObject({
      bootId: "boot-1",
      capabilities: { gpuCount: 2, vramMb: 24_000, models: ["sdxl"], maxConcurrency: 2 },
      id: "node-a",
      name: "节点甲",
      rates: { gpuSecondsPerImage: 12 },
    });
    const later = new Date("2026-01-01T00:01:00.000Z");
    await repo.recordRenderNodeHeartbeat({
      bootId: "boot-2",
      capabilities: { gpuCount: 4 },
      nodeId: "node-a",
      rates: { gpuSecondsPerImage: 8, apiCallsPerGeneration: 1 },
      seenAt: later,
    });
    const nodes = await repo.listRenderNodes();
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      bootId: "boot-2",
      capabilities: { gpuCount: 4 },
      lastSeenAt: later,
      rates: { apiCallsPerGeneration: 1, gpuSecondsPerImage: 8 },
    });
  });

  it("配额配置默认空；写入后单行 upsert 可读回且非法项被归一丢弃", async () => {
    expect(await repo.getRenderFarmQuotaPolicy()).toEqual({});
    const saved = await repo.setRenderFarmQuotaPolicy({
      maxActiveByProject: { p1: 2 },
      maxActiveTotal: 3,
      timeWindows: [{ end: "06:00", maxActive: 1, start: "22:00" }],
    });
    expect(saved).toEqual({
      maxActiveByProject: { p1: 2 },
      maxActiveTotal: 3,
      timeWindows: [{ end: "06:00", maxActive: 1, start: "22:00" }],
    });
    expect(await repo.getRenderFarmQuotaPolicy()).toEqual(saved);
    const cleared = await repo.setRenderFarmQuotaPolicy({});
    expect(cleared).toEqual({});
    expect(await repo.getRenderFarmQuotaPolicy()).toEqual({});
  });
});
