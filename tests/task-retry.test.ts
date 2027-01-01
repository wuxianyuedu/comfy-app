import { beforeEach, describe, expect, it, vi } from "vitest";

import { isRecord } from "~/lib/is-record";
import { registerQueueKick } from "~/lib/comfyui/executor-continuation";
import { createCallerFactory } from "~/server/api/trpc";
import { taskRouter } from "~/server/api/routers/task";
import { armStatementFailure, getTestDb, seedTask, seedUser } from "./harness";
import { errorEnvelope, makeCtx } from "./helpers/trpc";

const { kickMock } = vi.hoisted(() => ({
  kickMock: vi.fn<() => void>(() => undefined),
}));

vi.mock("~/server/db", async () => (await import("./helpers/vi-mock-factories")).mockFactory02());
vi.mock("~/server/better-auth", async () =>
  (await import("./helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("./helpers/vi-mock-factories")).mockFactory06(importOriginal),
);
const tdb = getTestDb();
const createCaller = createCallerFactory(taskRouter);
const EXEC_PAYLOAD = { "1": { class_type: "KSampler", inputs: { seed: 7 } } };

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  registerQueueKick(kickMock);
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("task.retry 并发与同镜头守卫", () => {
  it("成功重试：新建 QUEUED 子任务、标记原任务并 kickQueue", async () => {
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      type: "TXT2IMG",
      status: "FAILED",
      prompt: "retry me",
      workflowName: "wf-retry",
      params: { seed: 7 },
      error: "boom",
      execPayload: EXEC_PAYLOAD,
    });

    const result = await createCaller(makeCtx()).retry({ id: "task-failed" });

    expect(result.ok).toBe(true);
    expect(result.newTaskId).not.toBe("task-failed");
    const tasks = tdb.$tables.tasks;
    expect(tasks).toHaveLength(2);
    const child = tasks.find((row) => row["id"] === result.newTaskId);
    expect(child).toMatchObject({
      status: "QUEUED",
      parentId: "task-failed",
      userId: "user-a",
      projectId: null,
      shotId: null,
      claimedBy: "inline",
      execPayload: EXEC_PAYLOAD,
    });
    const original = tasks.find((row) => row["id"] === "task-failed");
    expect(original?.["params"]).toMatchObject({
      seed: 7,
      retriedTaskId: result.newTaskId,
    });
    const originalParams = original?.["params"];
    expect(isRecord(originalParams) ? originalParams["retriedAt"] : null).toEqual(
      expect.any(String),
    );
    expect(kickMock).toHaveBeenCalledTimes(1);
  });

  it("并发两次重试只产生一条新任务，另一次收到已重试冲突", async () => {
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      type: "TXT2IMG",
      status: "FAILED",
      prompt: "retry me",
      workflowName: "wf-retry",
      execPayload: EXEC_PAYLOAD,
    });
    const caller = createCaller(makeCtx());

    const settled = await Promise.allSettled([
      caller.retry({ id: "task-failed" }),
      caller.retry({ id: "task-failed" }),
    ]);

    const fulfilled = settled.filter(
      (item): item is PromiseFulfilledResult<{ newTaskId: string; ok: true }> =>
        item.status === "fulfilled",
    );
    const rejected = settled.filter(
      (item): item is PromiseRejectedResult => item.status === "rejected",
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    const rejectedReason: unknown = rejected[0]?.reason;
    expect(isRecord(rejectedReason) ? rejectedReason["code"] : null).toBe("CONFLICT");
    expect(tdb.$tables.tasks).toHaveLength(2);
    expect(kickMock).toHaveBeenCalledTimes(1);
  });

  it("同镜头已有 RUNNING 任务时重试被拒，不建新行", async () => {
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      status: "FAILED",
      projectId: "project-1",
      shotId: "shot-1",
      execPayload: EXEC_PAYLOAD,
    });
    seedTask(tdb, {
      id: "task-running",
      userId: "user-a",
      status: "RUNNING",
      projectId: "project-1",
      shotId: "shot-1",
    });

    const envelope = await errorEnvelope(createCaller(makeCtx()).retry({ id: "task-failed" }));

    expect(envelope.code).toBe("CONFLICT");
    expect(envelope.message).toContain("该镜头已有进行中的生成任务");
    expect(tdb.$tables.tasks.map((row) => row["id"]).sort()).toEqual([
      "task-failed",
      "task-running",
    ]);
    expect(kickMock).not.toHaveBeenCalled();
  });

  it("重试成功后再次调用 retry 被拒，并返回已重试冲突", async () => {
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      type: "TXT2IMG",
      status: "FAILED",
      prompt: "retry once",
      workflowName: "wf-retry",
      execPayload: EXEC_PAYLOAD,
    });
    const caller = createCaller(makeCtx());

    const first = await caller.retry({ id: "task-failed" });
    const envelope = await errorEnvelope(caller.retry({ id: "task-failed" }));

    expect(envelope.code).toBe("CONFLICT");
    expect(envelope.message).toContain("该任务已重试过");
    expect(envelope.message).toContain(first.newTaskId);
    expect(tdb.$tables.tasks).toHaveLength(2);
  });

  it("task.list 卡片带出原任务的已重试关联字段", async () => {
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      type: "TXT2IMG",
      status: "FAILED",
      prompt: "retry me",
      workflowName: "wf-retry",
      params: {
        seed: 1,
        retriedAt: "2027-01-01T00:00:00.000Z",
        retriedTaskId: "task-new",
      },
      execPayload: EXEC_PAYLOAD,
    });

    const page = await createCaller(makeCtx()).list({ take: 10 });
    const card = page.tasks.find((row) => row.id === "task-failed");

    expect(card).toMatchObject({
      id: "task-failed",
      retriedAt: "2027-01-01T00:00:00.000Z",
      retriedTaskId: "task-new",
    });
  });

  it("原任务已重试标记写入失败时事务回滚，不遗留新任务", async () => {
    seedTask(tdb, {
      id: "task-failed",
      userId: "user-a",
      status: "FAILED",
      execPayload: EXEC_PAYLOAD,
    });
    const injected = armStatementFailure(
      (sql, method) => method === "run" && /update\s+"?task"?/i.test(sql) && /"params"/i.test(sql),
    );

    const envelope = await errorEnvelope(createCaller(makeCtx()).retry({ id: "task-failed" }));

    expect(envelope.code).not.toBe("OK");
    expect(injected.hits()).toBe(1);
    expect(tdb.$tables.tasks.map((row) => row["id"])).toEqual(["task-failed"]);
    expect(kickMock).not.toHaveBeenCalled();
  });
});
