/**
 * 转本地同名冲突（ISSUE #5659）：`localConflicts` 查同名 + 差异；`exportForLocalEdit`
 * 的 `mode` 默认 block、overwrite 不落重复、rename 唯一改名。mock 同 app-mode 用例。
 */
import type * as LoggerModule from "~/lib/core/logger";
import type * as EnvfileModule from "~/lib/envfile";
import type * as AppSettingsModule from "~/lib/app-settings/app-settings.server";
import type * as ImportSourceModule from "~/lib/comfyui/import-source";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { getSessionMock } = vi.hoisted(() => ({
  getSessionMock: vi.fn<(args: { headers: Headers }) => Promise<unknown>>(() =>
    Promise.resolve(null),
  ),
}));
vi.mock("~/server/db", async () => {
  const { createTestDb } = await import("../../../../tests/helpers/test-db");
  return { db: createTestDb() };
});
vi.mock("~/server/better-auth", () => ({ auth: { api: { getSession: getSessionMock } } }));
vi.mock("~/lib/core/logger", async (importOriginal) => ({
  ...(await importOriginal<typeof LoggerModule>()),
  logger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));
vi.mock("~/lib/envfile", async (importOriginal) => ({
  ...(await importOriginal<typeof EnvfileModule>()),
  readEnvVar: vi.fn(() => null),
}));
let workDir: string;
vi.mock("~/lib/app-settings/app-settings.server", async (importOriginal) => {
  const mod = await importOriginal<typeof AppSettingsModule>();
  return {
    ...mod,
    // 本地根唯一来源改为 ComfyUI 路径推导，故测试直接把推导结果桩成临时目录。
    deriveComfyuiWorkflowsDir: vi.fn(() => workDir),
    getSettingsSync: vi.fn(() => ({ ...mod.getSettingsSync(), comfyuiPath: "" })),
  };
});
vi.mock("~/lib/comfyui/import-source", async (importOriginal) => ({
  ...(await importOriginal<typeof ImportSourceModule>()),
  importFromLocalPath: vi.fn((absPath: string) =>
    Promise.resolve({
      sourcePath: absPath,
      sourceChecksum: `checksum-${absPath}`,
      sourceMtime: 1,
      rawJson: null,
      positions: null,
      taskType: "T2I",
      warnings: [],
      format: "raw" as const,
    }),
  ),
}));
import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import {
  getTestDb,
  seedUser,
  seedWorkflowTemplate,
  type TestDb,
} from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb: TestDb = getTestDb();
const caller = () => createCaller(makeCtx());

const RAW = { nodes: [{ id: "n1", type: "KSampler" }], links: [] };

beforeEach(() => {
  tdb.$reset();
  vi.clearAllMocks();
  seedUser(tdb, { id: "user-a", email: "a@test.dev" });
  workDir = mkdtempSync(path.join(tmpdir(), "local-conflict-"));
});

describe("localConflicts（#5659）", () => {
  it("无同名本地行时 hasConflicts=false", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    const res = await caller().localConflicts({ id: "cloud-1" });
    expect(res.hasConflicts).toBe(false);
    expect(res.conflicts).toEqual([]);
  });

  it("同名磁盘行返回 conflicts + diff；排除自己、排除在线行", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      taskType: "T2I",
      rawJson: RAW,
      sourcePath: null,
    });
    seedWorkflowTemplate(tdb, {
      id: "disk-1",
      userId: "user-a",
      name: "x",
      taskType: "I2I",
      rawJson: RAW,
      sourcePath: path.join(workDir, "x.json"),
    });
    seedWorkflowTemplate(tdb, {
      id: "cloud-2",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    const res = await caller().localConflicts({ id: "cloud-1" });
    expect(res.hasConflicts).toBe(true);
    expect(res.conflicts).toHaveLength(1);
    expect(res.conflicts[0]?.template.id).toBe("disk-1");
    expect(res.conflicts[0]?.diff.summary.taskType).toBe(1);
  });
});

describe("exportForLocalEdit mode（#5659）", () => {
  it("默认 block：有同名本地行 → CONFLICT，不落第二条", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    seedWorkflowTemplate(tdb, {
      id: "disk-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: path.join(workDir, "x.json"),
    });
    const before = tdb.$tables.workflowTemplates.filter((r) => r["userId"] === "user-a").length;
    await expect(caller().exportForLocalEdit({ id: "cloud-1" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(tdb.$tables.workflowTemplates.filter((r) => r["userId"] === "user-a").length).toBe(
      before,
    );
  });

  it("overwrite：更新既有本地行，不创建重复", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    seedWorkflowTemplate(tdb, {
      id: "disk-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: path.join(workDir, "x.json"),
    });
    const before = tdb.$tables.workflowTemplates.filter((r) => r["userId"] === "user-a").length;
    const res = await caller().exportForLocalEdit({ id: "cloud-1", mode: "overwrite" });
    expect(res.created).toBe(false);
    expect(res.template.id).toBe("disk-1");
    expect(tdb.$tables.workflowTemplates.filter((r) => r["userId"] === "user-a").length).toBe(
      before,
    );
  });

  it("block：目标文件已存在时 wx 拒绝，既有文件内容不变（#6062）", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    /* 与导出同名（ComfyAPP-cloud-1-x.json）的目标文件已存在，且没有任何本地行占着它 ——
     * block 必须从「探测 + 写」这一步就拒绝，不能靠 existsSync 后再写覆盖。 */
    const target = path.join(workDir, "ComfyAPP-cloud1-x.json");
    writeFileSync(target, "sentinel-existing", "utf8");
    await expect(caller().exportForLocalEdit({ id: "cloud-1" })).rejects.toMatchObject({
      code: "CONFLICT",
    });
    expect(readFileSync(target, "utf8")).toBe("sentinel-existing");
    expect(tdb.$tables.workflowTemplates.some((r) => r["sourcePath"] === target)).toBe(false);
  });

  it("并发两个同名在线来源转本地：只有一个成功，不产生两条磁盘行", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    seedWorkflowTemplate(tdb, {
      id: "cloud-2",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    const results = await Promise.allSettled([
      caller().exportForLocalEdit({ id: "cloud-1" }),
      caller().exportForLocalEdit({ id: "cloud-2" }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect(results.filter((r) => r.status === "rejected").length).toBe(1);
    const localDiskRows = tdb.$tables.workflowTemplates.filter(
      (r) => r["userId"] === "user-a" && r["name"] === "x" && r["sourcePath"] !== null,
    );
    expect(localDiskRows.length).toBe(1);
  });

  it("rename：另存为唯一新名，不覆盖既有本地行", async () => {
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    seedWorkflowTemplate(tdb, {
      id: "disk-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: path.join(workDir, "x.json"),
    });
    seedWorkflowTemplate(tdb, {
      id: "disk-2",
      userId: "user-a",
      name: "x (2)",
      rawJson: RAW,
      sourcePath: path.join(workDir, "x-2.json"),
    });
    const res = await caller().exportForLocalEdit({ id: "cloud-1", mode: "rename" });
    expect(res.created).toBe(true);
    expect(res.template.name).toBe("x (3)");
    const sameName = tdb.$tables.workflowTemplates.filter(
      (r) => r["userId"] === "user-a" && r["name"] === "x",
    );
    expect(sameName.some((r) => r["sourcePath"] === null)).toBe(true); // 在线源还在
    expect(tdb.$tables.workflowTemplates.some((r) => r["name"] === "x (3)")).toBe(true);
  });

  it("rename：同 checksum 也不吞掉显式另存为新名", async () => {
    const target = path.join(workDir, "ComfyAPP-cloud-1-x (2).json");
    seedWorkflowTemplate(tdb, {
      id: "cloud-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: null,
    });
    seedWorkflowTemplate(tdb, {
      id: "disk-1",
      userId: "user-a",
      name: "x",
      rawJson: RAW,
      sourcePath: path.join(workDir, "x.json"),
      sourceChecksum: `checksum-${target}`,
    });
    const res = await caller().exportForLocalEdit({ id: "cloud-1", mode: "rename" });
    expect(res.created).toBe(true);
    expect(res.template.name).toBe("x (2)");
    expect(tdb.$tables.workflowTemplates.filter((r) => r["name"] === "x (2)").length).toBe(1);
  });
});
