/**
 * exportForLocalEdit 用例（#5341）：在线行一键转本地编辑副本——落盘 ComfyUI
 * 工作流目录新文件并建同名本地行（拷贝封装底稿）；在线行调用拒之。
 * mock：db（真 Drizzle 内存库）、better-auth、logger（同 generation-control 处置）。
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
import { workflowRouter } from "~/server/api/routers/workflow";
import { workflowTemplate } from "~/server/db/schema";
import { getTestDb, seedUser, type TestDb } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

const RAW = { nodes: [{ id: "n1" }], links: [] };

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("exportForLocalEdit —— 在线转本地编辑副本（#5341）", () => {
  it("在线行调用 → PRECONDITION_FAILED（本地行已跟踪磁盘，无需副本）", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "本地工作流",
      taskType: "T2I",
      rawJson: RAW,
      hasRaw: true,
      sourcePath: "C:/wf/x.json",
    });
    await expect(caller().exportForLocalEdit({ id: "wf-local" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("没有 RAW 原件 → BAD_REQUEST", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-empty",
      userId: "user-a",
      name: "空工作流",
      taskType: "T2I",
      rawJson: null,
      sourcePath: null,
    });
    await expect(caller().exportForLocalEdit({ id: "wf-empty" })).rejects.toMatchObject({
      code: "BAD_REQUEST",
    });
  });
});
