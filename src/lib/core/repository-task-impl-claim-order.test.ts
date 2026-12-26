/* sequential-await: 先顺序种任务再逐轮并发领取以验证不重不漏 */
/**
 * FR-TM-07 领活排序与多宿主原子领取：
 *   · priority 降序优先于 sortOrder / createdAt；
 *   · 两个宿主实例并发从同一张表逐条领取 → 不重不漏；
 *   · 候选 / 活跃用量 / 配额配置取数面供派发层做配额判决。
 */
import { beforeEach, describe, expect, it } from "vitest";

import { createTaskRepoImpl } from "./repository-task-impl";
import { createRenderFarmRepo } from "./repository-render-farm";
import { task } from "~/server/db/schema";
import { createTestDb, seedUser } from "../../../tests/helpers/test-db";

const db = createTestDb();

beforeEach(() => {
  db.$reset();
  seedUser(db, { id: "u1", email: "u1@test.dev" });
});

async function seedTask(over: Partial<typeof task.$inferInsert> & { id: string }): Promise<void> {
  await db.insert(task).values({
    claimedBy: "host",
    params: {},
    prompt: "p",
    type: "T2I",
    userId: "u1",
    workflowName: "wf",
    ...over,
  });
}

describe("任务优先级与多宿主领取", () => {
  it("优先级高的先领；同优先级再按 sortOrder / createdAt / id", async () => {
    const repo = createTaskRepoImpl(db, { owner: "host" });
    await seedTask({ id: "low", priority: 0, sortOrder: -100 });
    await seedTask({ id: "high-b", priority: 5, sortOrder: 1, createdAt: new Date(1000) });
    await seedTask({ id: "high-a", priority: 5, sortOrder: 0, createdAt: new Date(2000) });
    expect(await repo.peekNextQueued("host")).toMatchObject({ id: "high-a" });
    expect(await repo.listQueuedIds("host", 10)).toEqual(["high-a", "high-b", "low"]);
    expect(await repo.claimNextQueued("host", 1)).toEqual(["high-a"]);
    expect(await repo.claimNextQueued("host", 1)).toEqual(["high-b"]);
    expect(await repo.claimNextQueued("host", 1)).toEqual(["low"]);
  });

  it("两个宿主并发从同一张表领活：全部任务恰好领走一次（不重不漏）", async () => {
    const hostA = createTaskRepoImpl(db, { owner: "host" });
    const hostB = createTaskRepoImpl(db, { owner: "host" });
    const ids = Array.from({ length: 12 }, (_, i) => `t-${String(i).padStart(2, "0")}`);
    for (const [index, id] of ids.entries()) {
      await seedTask({ id, priority: index % 3, sortOrder: index });
    }
    const claimed: Array<string> = [];
    for (const id of ids) {
      if (!id.startsWith("t-")) {
        break;
      }
      const [a, b] = await Promise.all([
        hostA.claimNextQueued("host", 1),
        hostB.claimNextQueued("host", 1),
      ]);
      claimed.push(...a, ...b);
      if (a.length === 0 && b.length === 0) {
        break;
      }
    }
    expect(claimed).toHaveLength(ids.length);
    expect(new Set(claimed).size).toBe(ids.length);
    expect([...claimed].sort()).toEqual([...ids].sort());
    expect(await hostA.claimNextQueued("host", 10)).toEqual([]);
  });

  it("候选 / 活跃用量 / 配额配置取数面与 Render Farm 配置同源", async () => {
    const taskRepo = createTaskRepoImpl(db, { owner: "host" });
    const farmRepo = createRenderFarmRepo(db);
    await seedTask({ id: "queued-1", priority: 3, projectId: "p1" });
    await seedTask({ id: "running-1", projectId: "p1", status: "RUNNING" });
    await farmRepo.setRenderFarmQuotaPolicy({ maxActiveByProject: { p1: 2 } });
    expect(await taskRepo.listQueuedCandidates("host", 10)).toEqual([
      { id: "queued-1", priority: 3, projectId: "p1", type: "T2I", userId: "u1" },
    ]);
    expect(await taskRepo.listActiveTaskOwners()).toEqual([{ projectId: "p1", userId: "u1" }]);
    expect(await taskRepo.getFarmQuotaPolicy()).toEqual({ maxActiveByProject: { p1: 2 } });
  });
});
