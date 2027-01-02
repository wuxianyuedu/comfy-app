/**
 * `task.delete` 的兜底目录反查。
 *
 * 「产物已落盘、终态还没写进库」的任务没有 TaskImage 行 —— `localPath` 无从反推，
 * 目录留在盘上就成了永久孤儿（历史删除链够不到它）。这一格钉住那条兜底：按 taskId
 * 在产物根里反查，并把反查结果交给同一个 `fs.rm(…, { recursive: true })`。
 *
 * mock 边界与 `task.test.ts` 同源：内存库、auth、logger 静音、`fs/promises` 的 rm
 * 换成可断言句柄（断言真实磁盘的那一半用真 `node:fs` 的同步面建目录）。
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type * as FsPromises from "node:fs/promises";
import { beforeEach, describe, expect, it, vi } from "vitest";

const rmMock = vi.hoisted(() =>
  vi.fn<(target: string, opts?: unknown) => Promise<void>>(() => Promise.resolve(undefined)),
);

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async (importOriginal) =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory06(importOriginal),
);
vi.mock("fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof FsPromises>()),
  rm: rmMock,
}));

import { createCallerFactory } from "~/server/api/trpc";
import { taskRouter } from "~/server/api/routers/task";
import { getTestDb, seedTask, seedUser } from "../../../../tests/harness";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(taskRouter);
const tdb = getTestDb();

let root = "";

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  root = fs.mkdtempSync(path.join(os.tmpdir(), "delete-orphan-"));
  vi.stubEnv("COMFYAPP_GENERATED_ROOT", root);
});

describe("task.delete 拒绝活动任务", () => {
  it("RUNNING 任务被拒（PRECONDITION_FAILED），不删库行也不删目录", async () => {
    seedTask(tdb, { id: "task-running", userId: "user-a", status: "RUNNING" });
    try {
      await expect(createCaller(makeCtx()).delete({ id: "task-running" })).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
        message: "任务正在排队/执行中，请先取消",
      });
      expect(rmMock).not.toHaveBeenCalled();
      expect(tdb.$tables.tasks.find((t) => t["id"] === "task-running")).toBeDefined();
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      vi.unstubAllEnvs();
    }
  });

  it("QUEUED 任务同样被拒，不删库行也不删目录", async () => {
    seedTask(tdb, { id: "task-queued", userId: "user-a", status: "QUEUED" });
    try {
      await expect(createCaller(makeCtx()).delete({ id: "task-queued" })).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
        message: "任务正在排队/执行中，请先取消",
      });
      expect(rmMock).not.toHaveBeenCalled();
      expect(tdb.$tables.tasks.find((t) => t["id"] === "task-queued")).toBeDefined();
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      vi.unstubAllEnvs();
    }
  });
});

describe("task.delete 的 taskId 兜底反查", () => {
  it("没有 TaskImage 行（取消后遗留产物）→ 按 taskId 找回目录并交给 fs.rm", async () => {
    const orphanDir = path.join(root, "image", "TestModel", "T2I", "task-orphan");
    fs.mkdirSync(orphanDir, { recursive: true });
    fs.writeFileSync(path.join(orphanDir, "img_0.png"), "png");
    seedTask(tdb, { id: "task-orphan", userId: "user-a", status: "CANCELLED" });

    try {
      expect(await createCaller(makeCtx()).delete({ id: "task-orphan" })).toEqual({ ok: true });
      expect(rmMock).toHaveBeenCalledWith(orphanDir, { recursive: true, force: true });
      expect(tdb.$tables.tasks.find((t) => t["id"] === "task-orphan")).toBeUndefined();
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      vi.unstubAllEnvs();
    }
  });

  it("盘上没有对应目录 → 只删库行、不调 fs.rm（不猜一个不存在的路径）", async () => {
    seedTask(tdb, { id: "task-plain", userId: "user-a", status: "CANCELLED" });
    try {
      expect(await createCaller(makeCtx()).delete({ id: "task-plain" })).toEqual({ ok: true });
      expect(rmMock).not.toHaveBeenCalled();
    } finally {
      fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      vi.unstubAllEnvs();
    }
  });
});
