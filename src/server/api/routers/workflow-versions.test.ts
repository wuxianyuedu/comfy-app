/**
 * 工作流历史版本的**还原链路**（ISSUE #6355）：这条单的核心诉求是「同步覆盖之后
 * 还能还原回上一个版本」，所以用例必须走真库、真路由，而不是只测仓储的增删。
 *
 * 覆盖三件用户真会遇到的事：
 *  1) 同步（resync）覆盖前留一份；还原把 RAW **和连线 / IO / 坐标**一起还回去；
 *  2) 还原自己也可撤销（当前版先被存成 reason=restore）；
 *  3) 校验和与 mtime 跟着回填 —— 不还这两列，还原完界面会挂一个假的「磁盘有更新」。
 */
import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("~/server/db", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory02(),
);
vi.mock("~/server/better-auth", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory01(),
);
vi.mock("~/lib/core/logger", async () =>
  (await import("../../../../tests/helpers/vi-mock-factories")).mockFactory67(),
);

import { createCallerFactory } from "~/server/api/trpc";
import { workflowRouter } from "~/server/api/routers/workflow";
import { workflowTemplateRepository } from "~/lib/core/repository-workflow-template";
import { getTestDb, seedUser, seedWorkflowTemplate } from "../../../../tests/helpers/test-db";
import { makeCtx } from "../../../../tests/helpers/trpc";

const createCaller = createCallerFactory(workflowRouter);
const tdb = getTestDb();
const USER_ID = "user-a";

/** 一份最小的合法 RAW 工作流（nodes 非空 = 可执行，`parseWorkflowContent` 认得）。 */
function rawWorkflow(seedValue: number) {
  return {
    nodes: [{ id: 1, type: "KSampler", widgets_values: [seedValue] }],
    links: [],
    version: 0.4,
  };
}

let dir: string;

/* 用户只在整组开头种一次：内存夹具在**整个文件**内是同一份库（`getTestDb`
 *  单例），每个用例各种一次会撞 `user.email` 唯一约束。 */
beforeAll(() => {
  seedUser(tdb, { id: USER_ID, email: "a@test.dev" });
  seedUser(tdb, { id: "user-b", email: "b@test.dev" });
});

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(tmpdir(), "wf-versions-"));
});

afterAll(() => {
  vi.restoreAllMocks();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await fs.rm(dir, { recursive: true, force: true });
});

/** 种一条**跟踪磁盘文件**的工作流：文件内容 = v1，库里 = v1（已同步态）。 */
async function seedDiskWorkflow() {
  const file = path.join(dir, "ComfyAPP-film.json");
  await fs.writeFile(file, JSON.stringify(rawWorkflow(1)), "utf8");
  const stat = await fs.stat(file);
  const row = seedWorkflowTemplate(tdb, {
    userId: USER_ID,
    name: "film",
    rawJson: rawWorkflow(1),
    paramMap: { source: { "mode:T2I": [{ entryId: "seed", ioKey: "1::input::seed" }] } },
    workflowIO: { "1::input::seed": { label: "种子" } },
    positions: { "1": [10, 20] },
    sourcePath: file,
    sourceChecksum: "v1-checksum",
    sourceMtime: Math.floor(stat.mtimeMs / 1000),
  });
  return { file, id: String(row["id"]) };
}

/** 磁盘文件改成 v2，并把 mtime 拨到「确实更新过」的位置。 */
async function bumpDiskToV2(file: string): Promise<void> {
  await fs.writeFile(file, JSON.stringify(rawWorkflow(2)), "utf8");
  const future = new Date(Date.now() + 5000);
  await fs.utimes(file, future, future);
}

describe("workflow.resync + versions + restoreVersion", () => {
  it("同步覆盖前留一份；还原把 RAW 与连线 / IO / 坐标一起还回去", async () => {
    const { file, id } = await seedDiskWorkflow();
    const caller = () => createCaller(makeCtx());

    await bumpDiskToV2(file);
    const synced = await caller().resync({ id });
    expect(synced).toMatchObject({ updated: true });

    const { versions } = await caller().versions({ id });
    expect(versions).toHaveLength(1);
    expect(versions[0]?.reason).toBe("resync");
    expect(versions[0]?.nodeCount).toBe(1);

    /* 还原回同步前那一版：RAW、连线、IO 编辑、坐标都要回来。 */
    const restored = await caller().restoreVersion({ id, versionId: versions[0]!.id });
    expect(restored.ok).toBe(true);

    const latest = await workflowTemplateRepository.findByIdForUser(USER_ID, id);
    expect(latest?.rawJson).toEqual(rawWorkflow(1));
    expect(latest?.paramMap).toEqual({
      source: { "mode:T2I": [{ entryId: "seed", ioKey: "1::input::seed" }] },
    });
    expect(latest?.workflowIO).toEqual({ "1::input::seed": { label: "种子" } });
    expect(latest?.positions).toEqual({ "1": [10, 20] });
  });

  it("还原自己也可撤销：当前版先被存成 reason=restore", async () => {
    const { file, id } = await seedDiskWorkflow();
    const caller = () => createCaller(makeCtx());
    await bumpDiskToV2(file);
    await caller().resync({ id });
    const before = await caller().versions({ id });

    await caller().restoreVersion({ id, versionId: before.versions[0]!.id });
    const after = await caller().versions({ id });

    expect(after.versions).toHaveLength(2);
    /* 顺序无所谓（同一毫秒内按 id 兜序），集合对上即可。 */
    const reasons = after.versions
      .map((version) => version.reason)
      .sort((a, b) => a.localeCompare(b));
    expect(reasons).toEqual(["restore", "resync"]);
  });

  it("校验和与 mtime 跟着回填：还原后磁盘「有没有更新」的判据对得上", async () => {
    const { file, id } = await seedDiskWorkflow();
    const caller = () => createCaller(makeCtx());
    const before = await workflowTemplateRepository.findByIdForUser(USER_ID, id);

    await bumpDiskToV2(file);
    await caller().resync({ id });
    const synced = await workflowTemplateRepository.findByIdForUser(USER_ID, id);
    expect(synced?.sourceChecksum).not.toBe(before?.sourceChecksum);

    const { versions } = await caller().versions({ id });
    await caller().restoreVersion({ id, versionId: versions[0]!.id });

    const restored = await workflowTemplateRepository.findByIdForUser(USER_ID, id);
    expect(restored?.sourceChecksum).toBe(before?.sourceChecksum);
    expect(restored?.sourceMtime).toBe(before?.sourceMtime);
  });

  it("别的用户还不了、也读不到这条工作流的版本", async () => {
    const { file, id } = await seedDiskWorkflow();
    const caller = () => createCaller(makeCtx());
    await bumpDiskToV2(file);
    await caller().resync({ id });
    const { versions } = await caller().versions({ id });

    const intruder = createCaller(
      makeCtx({ user: { email: "b@test.dev", id: "user-b", name: "B" } }),
    );
    await expect(intruder.versions({ id })).rejects.toThrow();
    await expect(intruder.restoreVersion({ id, versionId: versions[0]!.id })).rejects.toThrow();
  });
});

describe("workflow.deleteVersion", () => {
  it("删掉某一版只删这一条，工作流本身不动", async () => {
    const { file, id } = await seedDiskWorkflow();
    const caller = () => createCaller(makeCtx());
    await bumpDiskToV2(file);
    await caller().resync({ id });
    const { versions } = await caller().versions({ id });

    await caller().deleteVersion({ id, versionId: versions[0]!.id });

    expect((await caller().versions({ id })).versions).toHaveLength(0);
    expect(await workflowTemplateRepository.findByIdForUser(USER_ID, id)).not.toBeNull();
  });
});
