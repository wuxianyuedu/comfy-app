// 项目设置默认工作流端点：读写归一、只覆盖显式字段、归属隔离。
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));

import { createCallerFactory } from "~/server/api/trpc";
import { projectRouter } from "~/server/api/routers/project";
import { projectRepository } from "~/lib/core/repository";
import * as schema from "~/server/db/schema";
import { getTestDb, seedUser } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(projectRouter);
const tdb = getTestDb();

beforeEach(async () => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
  await projectRepository.upsertForUser("user-a", { id: "proj_1", name: "项目" });
});

describe("project.workflowDefaults", () => {
  it("无 production 行时回空默认；设置后按字段合并并可清空", async () => {
    const caller = createCaller(makeCtx());
    expect((await caller.workflowDefaults({ projectId: "proj_1" })).defaults).toEqual({
      imageWorkflowId: "",
      lipSyncWorkflowId: "",
      ttsWorkflowId: "",
      videoWorkflowId: "",
    });
    await caller.setWorkflowDefaults({
      projectId: "proj_1",
      imageWorkflowId: " wf-i ",
      ttsWorkflowId: "wf-tts",
    });
    await caller.setWorkflowDefaults({ projectId: "proj_1", videoWorkflowId: "wf-v" });
    expect((await caller.workflowDefaults({ projectId: "proj_1" })).defaults).toEqual({
      imageWorkflowId: "wf-i",
      lipSyncWorkflowId: "",
      ttsWorkflowId: "wf-tts",
      videoWorkflowId: "wf-v",
    });
    await caller.setWorkflowDefaults({ projectId: "proj_1", imageWorkflowId: "" });
    const res = await caller.workflowDefaults({ projectId: "proj_1" });
    expect(res.defaults.imageWorkflowId).toBe("");
    expect(res.defaults.videoWorkflowId).toBe("wf-v");
  });

  it("不存在的项目读写均 NOT_FOUND，且不产生孤儿 production 行", async () => {
    const caller = createCaller(makeCtx());
    await expect(caller.workflowDefaults({ projectId: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      caller.setWorkflowDefaults({ projectId: "nope", imageWorkflowId: "wf-x" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await tdb.select().from(schema.production)).toEqual([]);
  });

  it("他人项目读写都拒绝", async () => {
    const other = createCaller(
      makeCtx({ user: { id: "user-b", email: "b@test.dev", name: null } }),
    );
    await expect(other.workflowDefaults({ projectId: "proj_1" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      other.setWorkflowDefaults({ projectId: "proj_1", imageWorkflowId: "wf-x" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});
