/**
 * FR-SR-03 项目内 JSON 列逐项迁移：场景 / 镜头实体表双写、新旧读面一致与存量回填校验。
 * 走 `tests/helpers/test-db.ts` 内存 SQLite + 真 Drizzle（不 mock 数据层，验真实 SQL 与 JSON 列还原）。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asc, eq } from "drizzle-orm";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { db: createTestDb() };
});

import {
  backfillProductionEntities,
  type BackfillReport,
} from "~/lib/core/production-entities-backfill";
import { productionRepository } from "~/lib/core/repository-production";
import * as schema from "~/server/db/schema";
import { getTestDb, seedProduction, seedUser } from "../../../tests/helpers/test-db";

const tdb = getTestDb();
const USER = "u1";
const PROJ = "proj_sr03";

function makeScenes() {
  return [1, 2, 3].map((i) => ({
    id: `sc_${String(i)}`,
    heading: `场景${String(i)} · 标题`,
    location: `地点${String(i)}`,
    time: i % 2 === 0 ? "夜" : "日",
    action: `动作${String(i)}`,
    dialogue: `台词${String(i)}`,
    shotCount: 4,
  }));
}

function makeShots(scenes: ReturnType<typeof makeScenes>) {
  return Array.from({ length: 12 }, (_, offset) => {
    const i = offset + 1;
    const scene = scenes[Math.floor(offset / 4)] ?? scenes[0];
    return {
      id: `shot_${String(i)}`,
      index: i,
      sceneId: scene?.id ?? "",
      sceneHeading: scene?.heading ?? "",
      shotType: i % 2 === 0 ? "medium" : "close",
      cameraAngle: i % 3 === 0 ? "low_angle" : "eye_level",
      cameraMove: "static",
      description: `描述${String(i)}`,
      promptHints: { light: "柔光" },
      negativeHints: ["模糊"],
      characterIds: ["char_a"],
      promptOverridden: i === 5,
      status: i === 12 ? "failed" : "done",
      taskId: `task_${String(i)}`,
      imageUrl: `/img/${String(i)}.png`,
      referenceImages: ["/r1.png"],
      referenceRoles: ["identity"],
      dialogue: `对白${String(i)}`,
      voice: { voiceId: "v1" },
      audioUrl: `/a/${String(i)}.mp3`,
      approved: i % 3 !== 0,
      previewUrl: `/p/${String(i)}.png`,
      motion: "low",
      duration: 4.5,
      transition: "cut",
      clipStatus: "done",
      clipUrl: `/c/${String(i)}.mp4`,
      videoVia: "i2v",
      lipSyncNotice: "",
      lipSync: "auto",
      segments: [{ start: 0, end: 2.5 }],
      anchors: { light: "暖光" },
      continuityFromShotId: "",
      coverageFromShotId: "",
      coveragePreset: "wide",
      screenDirection: "toward-right",
      axisSide: "left",
      actionBeat: "推进",
      dialogueTiming: "00:00",
      soundMood: "紧张",
      notes: "备注",
      cameraFocalLength: 35,
      reworkHistory: [],
      clipTaskId: `clip_${String(i)}`,
      params: { seed: 100 + i, workflow: "wf" },
      prompt: `提示词${String(i)}`,
      negativePrompt: "低质量",
    };
  });
}

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: USER, email: "u1@test.dev" });
});

describe("FR-SR-03 双写与新旧读面", () => {
  it("upsertForUser 同时写 production JSON 与 scene / shot 独立表，新旧读面一致", async () => {
    const scenes = makeScenes();
    const shots = makeShots(scenes);
    await productionRepository.upsertForUser(USER, {
      id: PROJ,
      scenes,
      shots,
      title: "三场十二镜",
    });

    const oldRead = await productionRepository.getForUser(USER, PROJ);
    const newRead = await productionRepository.getEntitiesForUser(USER, PROJ);
    expect(oldRead?.scenes).toEqual(scenes);
    expect(oldRead?.shots).toEqual(shots);
    expect(newRead?.sceneSource).toBe("entity");
    expect(newRead?.shotSource).toBe("entity");
    expect(newRead?.scenes).toEqual(oldRead?.scenes);
    expect(newRead?.shots).toEqual(oldRead?.shots);

    const sceneRows = await tdb
      .select()
      .from(schema.scene)
      .where(eq(schema.scene.projectId, PROJ))
      .orderBy(asc(schema.scene.sortIndex));
    expect(sceneRows.map((row) => row.id)).toEqual(["sc_1", "sc_2", "sc_3"]);
    expect(sceneRows[0]).toMatchObject({
      heading: "场景1 · 标题",
      location: "地点1",
      time: "日",
      action: "动作1",
      dialogue: "台词1",
      shotCount: 4,
      sortIndex: 0,
    });
    expect(sceneRows[0]?.data).toEqual(scenes[0]);

    const shotRows = await tdb
      .select()
      .from(schema.shot)
      .where(eq(schema.shot.projectId, PROJ))
      .orderBy(asc(schema.shot.sortIndex));
    expect(shotRows).toHaveLength(12);
    expect(shotRows[0]).toMatchObject({
      id: "shot_1",
      index: 1,
      sceneId: "sc_1",
      sceneHeading: "场景1 · 标题",
      status: "done",
      taskId: "task_1",
      prompt: "提示词1",
      approved: true,
      characterIds: ["char_a"],
      sortIndex: 0,
    });
    expect(shotRows[0]?.data).toEqual(shots[0]);
    expect(shotRows[2]?.approved).toBe(false);
    expect(shotRows[11]).toMatchObject({ id: "shot_12", index: 12, status: "failed" });
  });

  it("patchContent / patchShotsAndProgress 同步更新实体表，删除的镜头同步消失", async () => {
    const scenes = makeScenes();
    const shots = makeShots(scenes);
    await productionRepository.upsertForUser(USER, { id: PROJ, scenes, shots });

    const changed = shots
      .filter((shot) => shot.id !== "shot_12")
      .map((shot) => (shot.id === "shot_2" ? { ...shot, status: "stale", approved: false } : shot));
    expect(
      await productionRepository.patchContent(USER, PROJ, {
        scenes: scenes.slice(0, 2),
        shots: changed,
      }),
    ).toBe(true);
    let oldRead = await productionRepository.getForUser(USER, PROJ);
    let newRead = await productionRepository.getEntitiesForUser(USER, PROJ);
    expect(newRead?.sceneSource).toBe("entity");
    expect(newRead?.shotSource).toBe("entity");
    expect(newRead?.scenes).toEqual(oldRead?.scenes);
    expect(newRead?.shots).toEqual(oldRead?.shots);
    const afterPatch = await tdb.select().from(schema.shot).where(eq(schema.shot.projectId, PROJ));
    expect(afterPatch).toHaveLength(11);
    expect(afterPatch.find((row) => row.id === "shot_2")).toMatchObject({
      status: "stale",
      approved: false,
    });

    const withExtra = [
      ...changed,
      {
        ...shots[0],
        id: "shot_13",
        index: 13,
        sceneId: "sc_1",
        status: "idle",
        approved: true,
      },
    ];
    expect(
      await productionRepository.patchShotsAndProgress(USER, PROJ, {
        progress: { stage: "storyboard" },
        shots: withExtra,
      }),
    ).toBe(true);
    oldRead = await productionRepository.getForUser(USER, PROJ);
    newRead = await productionRepository.getEntitiesForUser(USER, PROJ);
    expect(newRead?.shots).toEqual(oldRead?.shots);
    const shotRows = await tdb.select().from(schema.shot).where(eq(schema.shot.projectId, PROJ));
    expect(shotRows).toHaveLength(12);
    expect(shotRows.some((row) => row.id === "shot_13")).toBe(true);
  });

  it("未回填项目：新读面回落旧 JSON，行为不变", async () => {
    const scenes = makeScenes();
    const shots = makeShots(scenes);
    seedProduction(tdb, { id: PROJ, userId: USER });
    await tdb
      .update(schema.production)
      .set({ scenes, shots })
      .where(eq(schema.production.id, PROJ));
    const newRead = await productionRepository.getEntitiesForUser(USER, PROJ);
    expect(newRead?.sceneSource).toBe("legacy");
    expect(newRead?.shotSource).toBe("legacy");
    expect(newRead?.scenes).toEqual(scenes);
    expect(newRead?.shots).toEqual(shots);
  });
});

describe("FR-SR-03 存量项目回填", () => {
  it("3 场 12 镜存量项目拆出 3 行 + 12 行，数量与字段逐项相等且归到所属剧集", async () => {
    const scenes = makeScenes();
    const shots = makeShots(scenes);
    seedProduction(tdb, { id: PROJ, userId: USER });
    await tdb.insert(schema.series).values({ id: "ser_1", userId: USER, title: "系列" });
    await tdb.insert(schema.season).values({ id: "season_1", seriesId: "ser_1" });
    await tdb.insert(schema.episode).values({ id: "ep_1", seasonId: "season_1", projectId: PROJ });
    await tdb
      .update(schema.production)
      .set({ scenes, shots })
      .where(eq(schema.production.id, PROJ));

    const report: BackfillReport = await backfillProductionEntities(tdb, { projectId: PROJ });
    expect(report.ok).toBe(true);
    expect(report.projectCount).toBe(1);
    expect(report.sceneCount).toBe(3);
    expect(report.shotCount).toBe(12);
    expect(report.projects[0]).toMatchObject({
      projectId: PROJ,
      expectedScenes: 3,
      expectedShots: 12,
      sceneCount: 3,
      shotCount: 12,
      mismatches: [],
    });

    const sceneRows = await tdb
      .select()
      .from(schema.scene)
      .where(eq(schema.scene.projectId, PROJ))
      .orderBy(asc(schema.scene.sortIndex));
    expect(sceneRows).toHaveLength(3);
    sceneRows.forEach((row, index) => {
      const raw = scenes[index];
      expect(raw).toBeDefined();
      expect(row).toMatchObject({
        id: raw?.id,
        episodeId: "ep_1",
        heading: raw?.heading,
        location: raw?.location,
        time: raw?.time,
        action: raw?.action,
        dialogue: raw?.dialogue,
        shotCount: raw?.shotCount,
        sortIndex: index,
      });
      expect(row.data).toEqual(raw);
    });

    const shotRows = await tdb
      .select()
      .from(schema.shot)
      .where(eq(schema.shot.projectId, PROJ))
      .orderBy(asc(schema.shot.sortIndex));
    expect(shotRows).toHaveLength(12);
    shotRows.forEach((row, index) => {
      const raw = shots[index];
      expect(raw).toBeDefined();
      expect(row).toMatchObject({
        id: raw?.id,
        episodeId: "ep_1",
        index: raw?.index,
        sceneId: raw?.sceneId,
        sceneHeading: raw?.sceneHeading,
        shotType: raw?.shotType,
        cameraAngle: raw?.cameraAngle,
        description: raw?.description,
        characterIds: raw?.characterIds,
        status: raw?.status,
        taskId: raw?.taskId,
        approved: raw?.approved,
        prompt: raw?.prompt,
        negativePrompt: raw?.negativePrompt,
        duration: raw?.duration,
        cameraFocalLength: raw?.cameraFocalLength,
        sortIndex: index,
      });
      expect(row.data).toEqual(raw);
    });

    const newRead = await productionRepository.getEntitiesByProjectId(PROJ);
    expect(newRead?.sceneSource).toBe("entity");
    expect(newRead?.shotSource).toBe("entity");
    expect(newRead?.scenes).toEqual(scenes);
    expect(newRead?.shots).toEqual(shots);
  });

  it("数量对不上时报告 not ok 并点名期望 / 实际行数", async () => {
    const scenes = makeScenes();
    const firstScene = scenes[0];
    if (!firstScene) {
      throw new Error("makeScenes 应至少有一场");
    }
    const duplicate = { ...firstScene, id: "sc_dup" };
    seedProduction(tdb, { id: PROJ, userId: USER });
    await tdb
      .update(schema.production)
      .set({ scenes: [duplicate, duplicate], shots: [] })
      .where(eq(schema.production.id, PROJ));

    const report = await backfillProductionEntities(tdb, { projectId: PROJ });
    expect(report.ok).toBe(false);
    expect(report.projects[0]?.mismatches).toContainEqual({
      kind: "scene",
      index: -1,
      id: PROJ,
      field: "rowCount",
      expected: 2,
      actual: 1,
    });
  });
});
