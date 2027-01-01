/**
 * task.retry 用例：失败/超时任务重试时必须复制执行载荷与归属，缺载荷要前置拒绝。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory04(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { taskRouter } from "~/server/api/routers/task";
import { getTestDb, seedTask, seedUser, type TestDb } from "../../../../tests/harness";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(taskRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("task.retry", () => {
  it("失败任务重试会复制 execPayload 并按当前执行模式写 claimedBy", async () => {
    const execPayload = { "3": { class_type: "KSampler", inputs: { seed: 1 } } };
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      type: "TXT2IMG",
      status: "FAILED",
      prompt: "retry me",
      workflowName: "wf-retry",
      error: "boom",
      createdAt: new Date(3000),
      execPayload,
    });

    const result = await caller().retry({ id: "task-failed" });
    expect(result.ok).toBe(true);

    const created = await tdb.query.task.findFirst({
      where: (t, { eq }) => eq(t.id, result.newTaskId),
    });
    expect(created?.execPayload).toEqual(execPayload);
    expect(created?.claimedBy).toBe("inline");
    expect(created?.parentId).toBe("task-failed");
    expect(created?.status).toBe("QUEUED");
  });

  it("原任务缺少 execPayload 时拒绝重试且不新增行", async () => {
    seedTask(tdb, {
      id: "task-failed-no-payload",
      userId: "user-a",
      type: "TXT2IMG",
      status: "FAILED",
      prompt: "retry me",
      workflowName: "wf-retry",
      error: "boom",
      createdAt: new Date(3001),
    });

    const before = await tdb.query.task.findMany();
    await expect(caller().retry({ id: "task-failed-no-payload" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
    const after = await tdb.query.task.findMany();
    expect(after).toHaveLength(before.length);
  });
});
