/**
 * publishToOnline 用例（#5338）：本地行推送到同名在线稳定版——在线行不存在时
 * 新建（逐字拷贝封装底稿）；已存在时复用并按 remap 同步内容；在线行调用拒之
 * （PRECONDITION_FAILED）；本地行没有 RAW 原件拒之（BAD_REQUEST）。
 * mock：db（真 Drizzle 内存库）、better-auth、logger（同 generation-control 测试的处置）。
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

const RAW_A = { nodes: [{ id: "n1" }], links: [] };
const RAW_B = { nodes: [{ id: "n1" }, { id: "n2" }], links: [] };

beforeEach(() => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
});

describe("publishToOnline —— 本地推送到同名在线稳定版（#5338）", () => {
  it("在线行不存在 → 新建并拷贝封装底稿；本地行原地不动", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      paramMap: { "source.mode:T2I": { prompt: "n1:1" } },
      sourcePath: "C:/wf/x.json",
    });
    const result = await caller().publishToOnline({ id: "wf-local" });
    expect(result.created).toBe(true);
    const rows = await tdb.select().from(workflowTemplate);
    expect(rows).toHaveLength(2);
    const local = rows.find((r) => r.id === "wf-local");
    expect(local?.sourcePath).toBe("C:/wf/x.json");
    const twin = rows.find((r) => r.id !== "wf-local");
    expect(twin?.sourcePath).toBeNull();
    expect(twin?.name).toBe("同名工作流");
    expect(twin?.rawJson).toEqual(RAW_A);
    expect(twin?.paramMap).toEqual({ "source.mode:T2I": { prompt: "n1:1" } });
  });

  it("同名在线行已存在且未给策略 → 拒绝写入（#5732）", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_B,
      hasRaw: true,
      sourcePath: "C:/wf/x.json",
    });
    await tdb.insert(workflowTemplate).values({
      id: "wf-online",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      sourcePath: null,
    });
    await expect(caller().publishToOnline({ id: "wf-local" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    const rows = await tdb.select().from(workflowTemplate);
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.id === "wf-online")?.rawJson).toEqual(RAW_A);
  });

  it("同名在线行已存在 + overwrite → 复用并同步内容（不新建）", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_B,
      hasRaw: true,
      sourcePath: "C:/wf/x.json",
    });
    await tdb.insert(workflowTemplate).values({
      id: "wf-online",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      sourcePath: null,
    });
    const result = await caller().publishToOnline({ id: "wf-local", strategy: "overwrite" });
    expect(result.created).toBe(false);
    const rows = await tdb.select().from(workflowTemplate);
    expect(rows).toHaveLength(3);
    const twin = rows.find((r) => r.id === "wf-online");
    expect(twin?.rawJson).toEqual(RAW_B);
    const local = rows.find((r) => r.id === "wf-local");
    expect(local?.sourcePath).toBe("C:/wf/x.json");
    const snapshot = rows.find((r) => r.name.includes("覆盖前快照"));
    expect(snapshot?.rawJson).toEqual(RAW_A);
    expect(snapshot?.enabled).toBe(false);
  });

  it("同名在线行已存在 + create-new → 新建云端行，不覆盖既有", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_B,
      hasRaw: true,
      sourcePath: "C:/wf/x.json",
    });
    await tdb.insert(workflowTemplate).values({
      id: "wf-online",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      sourcePath: null,
    });
    const result = await caller().publishToOnline({ id: "wf-local", strategy: "create-new" });
    expect(result.created).toBe(true);
    const rows = await tdb.select().from(workflowTemplate);
    expect(rows).toHaveLength(3);
    expect(rows.find((r) => r.id === "wf-online")?.rawJson).toEqual(RAW_A);
    const created = rows.find((r) => r.id !== "wf-local" && r.id !== "wf-online");
    expect(created?.rawJson).toEqual(RAW_B);
    expect(created?.origin).toBe("cloud");
  });

  it("同名官方行存在时仍新建云端行，不覆盖官方版（#5634）", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_B,
      hasRaw: true,
      sourcePath: "C:/wf/x.json",
    });
    await tdb.insert(workflowTemplate).values({
      id: "wf-official",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      sourcePath: null,
      origin: "official",
    });

    const result = await caller().publishToOnline({ id: "wf-local" });
    expect(result.created).toBe(true);
    const rows = await tdb.select().from(workflowTemplate);
    expect(rows).toHaveLength(3);
    /* 官方行原样不动。 */
    expect(rows.find((r) => r.id === "wf-official")?.rawJson).toEqual(RAW_A);
    /* 新云端行拿到本地内容。 */
    const cloud = rows.find((r) => r.id !== "wf-local" && r.id !== "wf-official");
    expect(cloud?.origin).toBe("cloud");
    expect(cloud?.rawJson).toEqual(RAW_B);
  });

  it("在线行调用 → PRECONDITION_FAILED（在线本身就是稳定版）", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-online",
      userId: "user-a",
      name: "在线工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      sourcePath: null,
    });
    await expect(caller().publishToOnline({ id: "wf-online" })).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });
  });

  it("onlineCopyPreview 返回同名在线目标与 diff（#5732）", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-local",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_B,
      hasRaw: true,
      sourcePath: "C:/wf/x.json",
    });
    await tdb.insert(workflowTemplate).values({
      id: "wf-online",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_A,
      hasRaw: true,
      sourcePath: null,
    });
    const result = await caller().onlineCopyPreview({ id: "wf-local", origin: "cloud" });
    expect(result.target?.id).toBe("wf-online");
    expect(result.diff).not.toBeNull();
  });
});
