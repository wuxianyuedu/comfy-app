// 漫剧推荐包目录与下载导入：local_check 形状、RAW 导入落库、同一步写项目默认工作流。
import type * as LoggerModule from "~/lib/core/logger";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/server/anime-pack-readiness.server", async () => {
  const { ANIME_RECOMMENDED_PACKS } = await import("~/lib/workshop/anime-workflow-pack");
  const requiredNodes = [...new Set(ANIME_RECOMMENDED_PACKS.flatMap((pack) => pack.requiredNodes))];
  const models = [...new Set(ANIME_RECOMMENDED_PACKS.flatMap((pack) => pack.models))];
  return {
    collectAnimePackReadinessContext: vi.fn(() =>
      Promise.resolve({
        installedNodes: requiredNodes,
        installedModels: models,
        diskFreeGb: 256,
        vramGb: 24,
      }),
    ),
  };
});

import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { workflowTemplateRepository, projectRepository } from "~/lib/core/repository";
import { productionRepository } from "~/lib/core/repository-production";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb = getTestDb();

const STARTER_RAW = {
  last_node_id: 2,
  last_link_id: 0,
  nodes: [
    { id: 1, type: "CheckpointLoaderSimple", pos: [0, 0] },
    { id: 2, type: "KSampler", pos: [100, 0] },
  ],
  links: [],
};

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("workflow.animePackCatalog", () => {
  it("返回四类推荐包并附带 local_check 五维读数", async () => {
    const res = await createCaller(makeCtx()).animePackCatalog();
    expect(res.packs.map((pack) => pack.role)).toEqual(["image", "video", "lipSync", "tts"]);
    for (const pack of res.packs) {
      expect(pack.local_check).toMatchObject({ runnable: true });
      expect(pack.local_check.missing_nodes).toEqual([]);
      expect(pack.local_check.missing_models).toEqual([]);
      expect(pack.local_check.vram.ok).toBe(true);
      expect(pack.local_check.disk.ok).toBe(true);
      expect(pack.local_check.install_hint.length).toBeGreaterThan(0);
    }
  });
});

describe("workflow.importAnimePack", () => {
  it("下载 RAW → 落工作流库；带 projectId 时同一步设为项目默认", async () => {
    await projectRepository.upsertForUser("user-a", { id: "proj_1", name: "项目" });
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response(JSON.stringify(STARTER_RAW), { status: 200 })),
    );
    vi.stubGlobal("fetch", fetchMock);
    try {
      const res = await createCaller(makeCtx()).importAnimePack({
        id: "anime-image-sdxl-t2i",
        projectId: "proj_1",
      });
      expect(res.role).toBe("image");
      expect(res.taskType).toBe("T2I");
      const row = await workflowTemplateRepository.findByIdForUser("user-a", res.id);
      expect(row?.name).toContain("动漫图像");
      expect(row?.defaultMode).toBe("T2I");
      const prod = await productionRepository.getForUser("user-a", "proj_1");
      expect(prod?.workflowDefaults).toMatchObject({ imageWorkflowId: res.id });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("未知推荐包 id → NOT_FOUND", async () => {
    await expect(
      createCaller(makeCtx()).importAnimePack({ id: "no-such-pack" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
