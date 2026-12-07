/**
 * workflow.diff 的同名变体对比（#5634）：磁盘 / 官方 / 云端的同名工作流
 * 应当一次性全部返回，并按当前行来源挑一个最相关的默认目标。
 * 数据层用真 Drizzle 内存库；rawJson 只放最小可 diff 形状。
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({
  auth: { api: { getSession: vi.fn(() => null) } },
}));
vi.mock("~/lib/core/logger", () => ({
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { workflowTemplate } from "~/server/db/schema";
import { getTestDb, seedUser, type TestDb } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

const RAW_DISK = { nodes: [{ id: "n1" }, { id: "n2" }] };
const RAW_OFFICIAL = { nodes: [{ id: "n1" }] };
const RAW_CLOUD = { nodes: [{ id: "n1" }, { id: "n3" }] };

beforeEach(async () => {
  tdb.$reset();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  await tdb.insert(workflowTemplate).values([
    {
      id: "wf-disk",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_DISK,
      hasRaw: true,
      sourcePath: "C:/wf/same.json",
      origin: "cloud",
    },
    /* 同名的第二条磁盘行（重复导入 / 重链的现场）：它也不该出现在对比 chip 里
     * —— 同来源互比只会是「0 差异」的自我对比（#5682）。 */
    {
      id: "wf-disk-2",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_DISK,
      hasRaw: true,
      sourcePath: "C:/wf/same-copy.json",
      origin: "cloud",
    },
    {
      id: "wf-official",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_OFFICIAL,
      hasRaw: true,
      sourcePath: null,
      origin: "official",
    },
    {
      id: "wf-cloud",
      userId: "user-a",
      name: "同名工作流",
      taskType: "T2I",
      rawJson: RAW_CLOUD,
      hasRaw: true,
      sourcePath: null,
      origin: "cloud",
    },
  ]);
});

describe("workflow.diff 同名变体", () => {
  it("返回全部同名其他版本（不含自己、也不含同来源的磁盘副本），磁盘行默认对官方版", async () => {
    const result = await caller().diff({ id: "wf-disk" });
    expect(result.variants?.map((v) => v.id).sort()).toEqual(["wf-cloud", "wf-official"]);
    expect(result.variants?.map((v) => v.source).sort()).toEqual(["cloud", "official"]);
    expect(result.target?.id).toBe("wf-official");
    expect(result.target?.source).toBe("official");
    expect(result.diff).not.toBeNull();
    expect(result.fileDiff?.identical).toBe(false);
    expect(result.fileDiff?.hunks.length).toBeGreaterThan(0);
  });

  it("只剩另一条同来源的磁盘行 → variants 为空、target/diff 为空（#5682）", async () => {
    await tdb.insert(workflowTemplate).values([
      {
        id: "wf-pure-disk-a",
        userId: "user-a",
        name: "纯磁盘同名",
        taskType: "T2I",
        rawJson: RAW_DISK,
        hasRaw: true,
        sourcePath: "C:/wf/a.json",
        origin: "cloud",
      },
      {
        id: "wf-pure-disk-b",
        userId: "user-a",
        name: "纯磁盘同名",
        taskType: "T2I",
        rawJson: RAW_DISK,
        hasRaw: true,
        sourcePath: "C:/wf/b.json",
        origin: "cloud",
      },
    ]);
    const result = await caller().diff({ id: "wf-pure-disk-a" });
    expect(result.variants).toEqual([]);
    expect(result.target).toBeNull();
    expect(result.diff).toBeNull();
  });

  it("官方行默认对云端版；云端行默认对官方版", async () => {
    const official = await caller().diff({ id: "wf-official" });
    expect(official.target?.id).toBe("wf-cloud");
    expect(official.target?.source).toBe("cloud");

    const cloud = await caller().diff({ id: "wf-cloud" });
    expect(cloud.target?.id).toBe("wf-official");
    expect(cloud.target?.source).toBe("official");
  });

  it("显式 targetId 覆盖默认目标", async () => {
    const result = await caller().diff({ id: "wf-disk", targetId: "wf-cloud" });
    expect(result.target?.id).toBe("wf-cloud");
    expect(result.diff).not.toBeNull();
  });

  it("没有同名其他版本 → target/diff 为空、variants 为空数组", async () => {
    await tdb.insert(workflowTemplate).values({
      id: "wf-alone",
      userId: "user-a",
      name: "孤立工作流",
      taskType: "T2I",
      rawJson: RAW_DISK,
      hasRaw: true,
      sourcePath: null,
      origin: "cloud",
    });
    const result = await caller().diff({ id: "wf-alone" });
    expect(result.variants).toEqual([]);
    expect(result.target).toBeNull();
    expect(result.diff).toBeNull();
  });

  it("不存在的目标 id → NOT_FOUND", async () => {
    await expect(caller().diff({ id: "wf-disk", targetId: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});
