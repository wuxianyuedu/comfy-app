// run.start 成片参数集成测试：新字段落库、剧本直写跳过 generate_script、episodeId 绑定。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/server/agent/run-engine", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory26(),
);
vi.mock("~/server/agent/review", () => ({
  autoselectShotImage: vi.fn(),
  regenerateShot: vi.fn(),
  reviewContent: vi.fn(),
  reviewScript: vi.fn(),
  reviewShotImage: vi.fn(),
  reviseScript: vi.fn(),
}));
const bindEpisodeToProject = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("~/server/workshop/repository", () => ({ bindEpisodeToProject }));

import { createCallerFactory } from "~/server/api/trpc";
import { runRouter } from "~/server/api/routers/run";
import { productionRepository } from "~/lib/core/repository-production";
import { normalizeProductionRun } from "~/lib/production/run-types";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { seedProductionWithWorkflows } from "../../../../tests/helpers/run-workflows";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(runRouter);
const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  bindEpisodeToProject.mockClear();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

async function seedProduction(id: string) {
  await seedProductionWithWorkflows(tdb, "user-a", id);
}

describe("run.start 成片参数", () => {
  it("visualBible / negativeExtra / styleSlug / skillSlug / size / fps 落进 run 并可回读", async () => {
    await seedProduction("proj_params");
    const res = await createCaller(makeCtx()).start({
      projectId: "proj_params",
      goal: "一句话",
      visualBible: "冷蓝夜景，道场暖黄顶灯",
      negativeExtra: "no neon",
      styleSlug: "anime",
      skillSlug: "anime-cel-tv",
      size: { ratio: "16:9", clarity: "2k" },
      fps: 24,
    });
    expect(res.run.visualBible).toBe("冷蓝夜景，道场暖黄顶灯");
    expect(res.run.negativeExtra).toBe("no neon");
    expect(res.run.styleSlug).toBe("anime");
    expect(res.run.skillSlug).toBe("anime-cel-tv");
    expect(res.run.size).toEqual({ ratio: "16:9 横屏", clarity: "2k", multiple: 64 });
    expect(res.run.fps).toBe(24);

    const row = await productionRepository.getForUser("user-a", "proj_params");
    const stored = normalizeProductionRun(row?.run);
    expect(stored.visualBible).toBe("冷蓝夜景，道场暖黄顶灯");
    expect(stored.fps).toBe(24);
    expect(stored.skillSlug).toBe("anime-cel-tv");
  });

  it("draftFirst / executionWindow 落进 run 并可回读", async () => {
    await seedProduction("proj_farm");
    const res = await createCaller(makeCtx()).start({
      projectId: "proj_farm",
      draftFirst: true,
      executionWindow: { start: "22:00", end: "06:00", days: [1, 2] },
    });
    expect(res.run.draftFirst).toBe(true);
    expect(res.run.draftApproved).toBe(false);
    expect(res.run.draftShotRev).toEqual({});
    expect(res.run.executionWindow).toEqual({ days: [1, 2], end: "06:00", start: "22:00" });
    const row = await productionRepository.getForUser("user-a", "proj_farm");
    const stored = normalizeProductionRun(row?.run);
    expect(stored.draftFirst).toBe(true);
    expect(stored.executionWindow).toEqual({ days: [1, 2], end: "06:00", start: "22:00" });
  });

  it("scriptMarkdown 在起跑前写进项目；下一步直接进入角色提取（不再生成剧本）", async () => {
    await seedProduction("proj_script");
    const res = await createCaller(makeCtx()).start({
      projectId: "proj_script",
      scriptMarkdown: "# 场景1\nΔ 来自文件的剧本",
    });
    const row = await productionRepository.getForUser("user-a", "proj_script");
    expect(row?.scriptMarkdown).toBe("# 场景1\nΔ 来自文件的剧本");
    expect(res.run.status).toBe("running");
    expect(res.action).toEqual({ kind: "extract_characters" });
  });

  it("episodeId 先挂项目归属再写 run", async () => {
    await seedProduction("proj_ep");
    await createCaller(makeCtx()).start({ projectId: "proj_ep", episodeId: "ep_1" });
    expect(bindEpisodeToProject).toHaveBeenCalledWith({
      episodeId: "ep_1",
      ownerId: "user-a",
      projectId: "proj_ep",
    });
  });

  it("goal 超过 500 字符被服务端 schema 拒绝", async () => {
    await seedProduction("proj_goal");
    await expect(
      createCaller(makeCtx()).start({ projectId: "proj_goal", goal: "字".repeat(501) }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
  });
});
