/**
 * `workshop.checkConsistency` tRPC 挂载面：给 surface-executors 一个真实调用执行者，
 * 同时确认 procedure 经 router 可达并返回一致性读数形态。
 */
import { describe, expect, it, vi } from "vitest";
import type * as LoggerModule from "~/lib/core/logger";

const { checkProductionConsistency } = vi.hoisted(() => ({
  checkProductionConsistency: vi.fn(() =>
    Promise.resolve({
      projectId: "proj-1",
      promptLint: [],
      queue: {
        failed: [],
        passed: [],
        unimplemented: ["shot-1"],
        unimplementedLabels: ["未实现：人脸 embedding 相似度"],
        unmeasured: [],
      },
      rows: [],
      thresholds: {
        faceSimilarityMin: 0.86,
        paletteHitMin: 0.8,
        propHitMin: 0.8,
        styleDriftMax: 0.12,
        version: "consistency-v1",
      },
    }),
  ),
}));

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("./helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/server/lib/rbac-enforce", () => ({
  enforceRbac: vi.fn(() => Promise.resolve()),
}));
vi.mock("~/server/workshop/consistency-check", () => ({ checkProductionConsistency }));
vi.mock("~/server/workshop/orchestrator", () => ({}));
vi.mock("~/server/workshop/production-bridge", () => ({ readProductionContent: vi.fn() }));

import { createCallerFactory } from "~/server/api/trpc";
import { workshopRouter } from "~/server/api/routers/workshop";
import { makeCtx } from "./helpers/trpc";

const createCaller = createCallerFactory(workshopRouter);

describe("workshop.checkConsistency", () => {
  it("经 tRPC procedure 返回一致性读数", async () => {
    const caller = createCaller(makeCtx());
    const result = await caller.checkConsistency({ projectId: "proj-1" });

    expect(checkProductionConsistency).toHaveBeenCalledWith("proj-1");
    expect(result.projectId).toBe("proj-1");
    expect(result.queue.unimplemented).toEqual(["shot-1"]);
  });
});
