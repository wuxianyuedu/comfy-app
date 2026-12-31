/**
 * workflow.diff 的同名变体对比（#5634）：磁盘 / 官方 / 云端的同名工作流
 * 应当一次性全部返回，并按当前行来源挑一个最相关的默认目标。
 * 数据层用真 Drizzle 内存库；rawJson 只放最小可 diff 形状。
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

/* 磁盘当前内容对比（#6314）走只读的 reimportFromSource；这里只覆盖它，其余导出原样转给真实模块。 */
const reimportMock = vi.hoisted(() => vi.fn());
vi.mock("~/lib/comfyui/import-source", async (importOriginal) => {
  const mod = await importOriginal<typeof ImportSourceModule>();
  return { ...mod, reimportFromSource: reimportMock };
});

import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { workflowTemplate } from "~/server/db/schema";
import { DISK_CURRENT_TARGET_ID } from "~/lib/workflow/workflow-list-types";
import type * as ImportSourceModule from "~/lib/comfyui/import-source";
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
    expect(result.variants.map((v) => v.id).sort()).toEqual(["wf-cloud", "wf-official"]);
    expect(result.variants.map((v) => v.source).sort()).toEqual(["cloud", "official"]);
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
    expect(result.metaDiff).toBeNull();
  });

  it("两条库行的应用侧元数据一起返回（连线 / 模式 / 参数整行配置）", async () => {
    await tdb.insert(workflowTemplate).values([
      {
        defaultMode: "T2I",
        id: "wf-meta-official",
        modes: '["T2I"]',
        name: "元数据同名",
        origin: "official",
        paramMap: { source: { "mode:T2I": { prompt: "6.text" } } },
        rawJson: RAW_OFFICIAL,
        hasRaw: true,
        sourcePath: null,
        taskType: "T2I",
        userId: "user-a",
        workflowIO: {
          prompt: {
            defaultValue: "旧描述",
            direction: "input",
            kind: "param",
            label: "提示词",
            name: "text",
            nodeId: "6",
            required: false,
          },
        },
      },
      {
        defaultMode: "I2I",
        id: "wf-meta-cloud",
        modes: '["T2I","I2I"]',
        name: "元数据同名",
        origin: "cloud",
        paramMap: { source: { "mode:T2I": { prompt: "7.text" } } },
        rawJson: RAW_CLOUD,
        hasRaw: true,
        sourcePath: null,
        taskType: "T2I",
        userId: "user-a",
        workflowIO: {
          prompt: {
            defaultValue: "新描述",
            direction: "input",
            kind: "param",
            label: "提示词",
            name: "text",
            nodeId: "6",
            required: true,
          },
        },
      },
    ]);
    const result = await caller().diff({ id: "wf-meta-official", targetId: "wf-meta-cloud" });
    expect(result.metaDiff?.wiring).toEqual([
      {
        after: "7.text",
        before: "6.text",
        kind: "changed",
        mode: "T2I",
        namespace: "source",
        slot: "prompt",
      },
    ]);
    expect(result.metaDiff?.modes).toEqual({
      added: ["I2I"],
      defaultAfter: "I2I",
      defaultBefore: "T2I",
      removed: [],
      reordered: false,
    });
    expect(result.metaDiff?.io).toEqual([
      {
        fields: [
          { after: "新描述", before: "旧描述", field: "defaultValue" },
          { after: true, before: false, field: "required" },
        ],
        ioKey: "prompt",
        kind: "changed",
        title: "提示词",
      },
    ]);
  });

  it("不存在的目标 id → NOT_FOUND", async () => {
    await expect(caller().diff({ id: "wf-disk", targetId: "nope" })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });
});

describe("workflow.diff 磁盘当前内容对比（#6314）", () => {
  beforeEach(() => {
    reimportMock.mockReset();
  });

  it("磁盘行 + 哨兵目标：用只读 reimportFromSource 取磁盘当前内容，diff 快照 vs 磁盘", async () => {
    const RAW_NEW = { nodes: [{ id: "n1" }, { id: "n2" }, { id: "n9" }] };
    reimportMock.mockResolvedValueOnce({
      update: {
        rawJson: RAW_NEW,
        positions: null,
        paramMap: null,
        taskType: "T2I",
        sourceChecksum: "new",
        sourceMtime: 999,
      },
    });
    const result = await caller().diff({ id: "wf-disk", targetId: DISK_CURRENT_TARGET_ID });
    expect(result.target?.id).toBe(DISK_CURRENT_TARGET_ID);
    expect(result.diskNote).toBeNull();
    /* 库里快照 RAW_DISK = [n1,n2] vs 磁盘 [n1,n2,n9] → 新增 n9。 */
    expect(result.diff?.added.map((n) => n.id)).toEqual(["n9"]);
    /* 磁盘文件不带作者元数据（连线 / 模式 / 参数配置在库里）→ 该目标不参与元数据对比。 */
    expect(result.metaDiff).toBeNull();
    expect(reimportMock).toHaveBeenCalledTimes(1);
  });

  it("磁盘文件已丢失 → diskNote 说明、diff 为空、不抛", async () => {
    reimportMock.mockResolvedValueOnce({ missing: true });
    const result = await caller().diff({ id: "wf-disk", targetId: DISK_CURRENT_TARGET_ID });
    expect(result.diff).toBeNull();
    expect(result.diskNote).toContain("磁盘文件已丢失");
    expect(result.target?.id).toBe(DISK_CURRENT_TARGET_ID);
  });

  it("磁盘其实与库一致（旗标过期）→ diskNote 说明、diff 为空", async () => {
    reimportMock.mockResolvedValueOnce({ unchanged: true });
    const result = await caller().diff({ id: "wf-disk", targetId: DISK_CURRENT_TARGET_ID });
    expect(result.diff).toBeNull();
    expect(result.diskNote).toContain("一致");
  });

  it("非磁盘行（官方）用哨兵目标 → BAD_REQUEST", async () => {
    await expect(
      caller().diff({ id: "wf-official", targetId: DISK_CURRENT_TARGET_ID }),
    ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    expect(reimportMock).not.toHaveBeenCalled();
  });
});
