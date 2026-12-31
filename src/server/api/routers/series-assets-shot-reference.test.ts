/**
 * FR-SR-03 系列资产「镜头模板」引用 `shot` 表一行（引用而非拷贝）：创建 / 更新校验、
 * 跨系列与未归属剧集拒绝、清空引用。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory56(importOriginal),
);
vi.mock("~/lib/comfyui/executor-continuation", () => ({ kickQueue: vi.fn() }));
vi.mock("~/lib/comfyui/executor-mode", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory31(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { productionRepository } from "~/lib/core/repository-production";
import { seriesRouter } from "./series";
import * as schema from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(seriesRouter);
const tdb = getTestDb();
const USER = "user-a";
const caller = () => createCaller(makeCtx());

async function makeSeriesHierarchy(title: string) {
  const series = await caller().create({ title });
  if (!series) {
    throw new Error("create series failed");
  }
  const season = await caller().createSeason({ seriesId: series.id });
  if (!season) {
    throw new Error("create season failed");
  }
  const episode = await caller().createEpisode({ seasonId: season.id });
  if (!episode) {
    throw new Error("create episode failed");
  }
  return { series, season, episode };
}

async function seedProjectShot(projectId: string, shotId: string) {
  await productionRepository.upsertForUser(USER, {
    id: projectId,
    scenes: [
      {
        id: `scene_${projectId}`,
        heading: "场景1",
        location: "码头",
        time: "夜",
        action: "起雾",
        dialogue: "",
        shotCount: 1,
      },
    ],
    shots: [
      {
        id: shotId,
        index: 1,
        sceneId: `scene_${projectId}`,
        sceneHeading: "场景1",
        shotType: "medium",
        description: "远景推近",
        characterIds: [],
        status: "idle",
        params: {},
        prompt: "提示词",
        negativePrompt: "",
      },
    ],
  });
  const rows = await tdb.select().from(schema.shot).where(eq(schema.shot.id, shotId));
  if (!rows[0]) {
    throw new Error("seed shot failed");
  }
  return rows[0];
}

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: USER, email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
});

describe("FR-SR-03 系列资产镜头模板引用", () => {
  it("创建镜头模板直接存 shotId 引用而不是拷贝镜头字段；可清空与重新指向", async () => {
    const { series, episode } = await makeSeriesHierarchy("系列A");
    const projectId = "proj_shot_ref";
    await caller().updateEpisode({ id: episode.id, projectId });
    const shotRow = await seedProjectShot(projectId, "shot_ref_1");
    expect(shotRow.episodeId).toBe(episode.id);

    const asset = await caller().createSeriesAsset({
      seriesId: series.id,
      kind: "shot",
      name: "跨集镜头模板",
      shotId: shotRow.id,
    });
    expect(asset).toMatchObject({ kind: "shot", shotId: shotRow.id, data: {} });
    expect(JSON.stringify(asset?.data)).not.toContain("远景推近");

    const listed = await caller().seriesAssets({ seriesId: series.id, kind: "shot" });
    expect(listed.map((row) => row.shotId)).toEqual([shotRow.id]);

    const cleared = await caller().updateSeriesAsset({ id: asset?.id ?? "", shotId: null });
    expect(cleared?.shotId).toBeNull();
    const relinked = await caller().updateSeriesAsset({ id: asset?.id ?? "", shotId: shotRow.id });
    expect(relinked?.shotId).toBe(shotRow.id);
  });

  it("不存在的镜头 / 跨系列镜头 / 未归属剧集的镜头均被拒绝", async () => {
    const { series, episode } = await makeSeriesHierarchy("系列A");
    const projectId = "proj_series_a";
    await caller().updateEpisode({ id: episode.id, projectId });
    const ownShot = await seedProjectShot(projectId, "shot_a_1");

    await expect(
      caller().createSeriesAsset({
        seriesId: series.id,
        kind: "shot",
        name: "不存在镜头",
        shotId: "shot_missing",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    await expect(
      caller().createSeriesAsset({
        seriesId: series.id,
        kind: "scene",
        name: "非镜头种类",
        shotId: ownShot.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const other = await makeSeriesHierarchy("系列B");
    const otherProject = "proj_series_b";
    await caller().updateEpisode({ id: other.episode.id, projectId: otherProject });
    const otherShot = await seedProjectShot(otherProject, "shot_b_1");
    await expect(
      caller().createSeriesAsset({
        seriesId: series.id,
        kind: "shot",
        name: "跨系列引用",
        shotId: otherShot.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const orphanProject = "proj_no_episode";
    const orphanShot = await seedProjectShot(orphanProject, "shot_orphan");
    await expect(
      caller().createSeriesAsset({
        seriesId: series.id,
        kind: "shot",
        name: "未归属剧集镜头",
        shotId: orphanShot.id,
      }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });

    const legacyDataAsset = await caller().createSeriesAsset({
      seriesId: series.id,
      kind: "shot",
      name: "旧数据拷贝模板",
      data: { description: "内联 JSON 仍兼容" },
    });
    expect(legacyDataAsset).toMatchObject({ shotId: null });
    await expect(
      caller().updateSeriesAsset({ id: legacyDataAsset?.id ?? "", shotId: ownShot.id }),
    ).resolves.toMatchObject({ shotId: ownShot.id });
  });
});
