/**
 * 工坊侧项目级联删除：MCP `workshop_delete_project` 走 `workshopDb`
 * 调与 tRPC `project.delete` 同一份级联核心。本文件走内存 SQLite + 真 Drizzle，
 * 判「删项目 = 删掉库与盘上的全部痕迹」与归属闸，而不是 mock 调用次数。
 */
import type * as FsPromises from "node:fs/promises";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./db", async () => {
  const { createTestDb } = await import("../../../tests/helpers/test-db");
  return { workshopDb: createTestDb() };
});
const { rmMock } = vi.hoisted(() => ({
  rmMock: vi.fn<(path: string, opts?: unknown) => Promise<void>>(() => Promise.resolve(undefined)),
}));
vi.mock("fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof FsPromises>()),
  rm: rmMock,
}));

import { generatedRoot } from "~/lib/media/output-paths";
import * as schema from "~/server/db/schema";
import {
  getTestDb,
  seedFilm,
  seedProject,
  seedProduction,
  seedTask,
  seedUser,
} from "../../../tests/helpers/test-db";
import { deleteProject } from "./repository";

const tdb = getTestDb();

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "u1", email: "u1@test.dev" });
  seedUser(tdb, { id: "u2", email: "u2@test.dev" });
});

describe("repository.deleteProject", () => {
  it("删项目并级联清理 production / 绑定会话 / 成片 / 任务行与磁盘产物", async () => {
    seedProject(tdb, { id: "proj_del", userId: "u1", name: "要删的" });
    seedProject(tdb, { id: "proj_keep", userId: "u1", name: "保留的" });
    seedProduction(tdb, { id: "proj_del", userId: "u1" });
    seedProduction(tdb, { id: "proj_keep", userId: "u1" });
    await tdb.insert(schema.workshopSession).values({ id: "ws-del", projectId: "proj_del" });
    await tdb.insert(schema.workshopSession).values({ id: "ws-keep", projectId: "proj_keep" });
    seedTask(tdb, {
      id: "t-del",
      userId: "u1",
      projectId: "proj_del",
      type: "TXT2IMG",
      images: [{ id: "img-del", localPath: "/api/generated/projects/proj_del/t-del/a.png" }],
    });
    await tdb
      .insert(schema.taskLog)
      .values({ taskId: "t-del", seq: 0, t: 1, level: "info", msg: "x" });
    seedFilm(tdb, { id: "film-del", userId: "u1", projectId: "proj_del" });
    await tdb
      .insert(schema.filmShot)
      .values({ id: "fsh-del", filmId: "film-del", order: 0, prompt: "镜" });

    expect(await deleteProject("proj_del")).toBe(true);

    expect(tdb.$tables.projects.find((p) => p["id"] === "proj_del")).toBeUndefined();
    expect(tdb.$tables.projects.find((p) => p["id"] === "proj_keep")).toBeDefined();
    expect(await tdb.select().from(schema.production)).toHaveLength(1);
    expect(await tdb.select().from(schema.workshopSession)).toHaveLength(1);
    expect(tdb.$tables.tasks.find((t) => t["id"] === "t-del")).toBeUndefined();
    expect(tdb.$tables.taskImages.find((i) => i["id"] === "img-del")).toBeUndefined();
    expect(tdb.$tables.taskLogs.find((l) => l["taskId"] === "t-del")).toBeUndefined();
    expect(await tdb.select().from(schema.filmProject)).toEqual([]);
    expect(await tdb.select().from(schema.filmShot)).toEqual([]);
    expect(rmMock).toHaveBeenCalledWith(path.resolve(generatedRoot(), "projects", "proj_del"), {
      recursive: true,
      force: true,
    });
    expect(rmMock).toHaveBeenCalledWith(path.resolve(generatedRoot(), "films", "film-del.mp4"), {
      force: true,
    });
  });

  it("项目不存在返回 false 且不碰磁盘", async () => {
    expect(await deleteProject("proj_missing")).toBe(false);
    expect(rmMock).not.toHaveBeenCalled();
  });

  it("显式 userId 与项目归属不一致时一行不动（归属闸）", async () => {
    seedProject(tdb, { id: "proj_u2", userId: "u2", name: "别人的" });
    expect(await deleteProject("proj_u2", "u1")).toBe(false);
    expect(tdb.$tables.projects.find((p) => p["id"] === "proj_u2")).toBeDefined();
    expect(rmMock).not.toHaveBeenCalled();

    expect(await deleteProject("proj_u2", "u2")).toBe(true);
    expect(tdb.$tables.projects.find((p) => p["id"] === "proj_u2")).toBeUndefined();
  });
});
