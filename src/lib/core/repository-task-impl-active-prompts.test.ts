/** `listActivePromptIds` 的契约（/queue 外部任务识别用的本应用在途 prompt）。
 *  单独成文件：`repository-task-impl.test.ts` 已超文件长度基线与收缩上限，不得再增长。 */
import { beforeAll, beforeEach, describe, expect, it } from "vitest";

import { createTestDb, seedUser, type TestDb } from "../../../tests/helpers/test-db";
import { task } from "~/server/db/schema";
import { isRecord } from "~/lib/is-record";
import { createTaskRepoImpl, type TaskRepoImpl } from "./repository-task-impl";
import type { TaskRepoDb } from "./repository-task-impl-types";

let tdb: TestDb;
let repoDb: TaskRepoDb;
let impl: TaskRepoImpl;
let userId: string;

function isTaskRepoDb(value: unknown): value is TaskRepoDb {
  if (!isRecord(value)) {
    return false;
  }
  const required: Array<string> = ["select", "insert", "update", "delete", "transaction"];
  return required.every((method) => typeof value[method] === "function");
}

function requireTaskRepoDb(value: unknown): TaskRepoDb {
  if (!isTaskRepoDb(value)) {
    throw new Error("测试库缺少 drizzle 客户端方法");
  }
  return value;
}

beforeAll(() => {
  tdb = createTestDb();
  repoDb = requireTaskRepoDb(tdb);
  impl = createTaskRepoImpl(repoDb, { owner: "inline" });
});

beforeEach(() => {
  tdb.$reset();
  userId = `u-${Math.random().toString(36).slice(2, 8)}`;
  seedUser(tdb, { id: userId, email: `${userId}@x.io` });
});

async function seed(extra: Partial<typeof task.$inferInsert> = {}): Promise<string> {
  const id = `t-${Math.random().toString(36).slice(2, 10)}`;
  const row: typeof task.$inferInsert = {
    id,
    userId,
    type: "TXT2IMG",
    prompt: "p",
    params: {},
    workflowName: "w",
    status: "QUEUED",
  };
  const resolvedId = extra.id ?? id;
  await repoDb.insert(task).values({ ...row, ...extra, id: resolvedId });
  return resolvedId;
}

describe("listActivePromptIds（/queue 外部任务识别用的本应用在途 prompt）", () => {
  it("只返回 QUEUED / RUNNING 且 promptId 非空的行（终态与空 promptId 不算）", async () => {
    await seed({ status: "RUNNING", promptId: "p-run" });
    await seed({ status: "QUEUED", promptId: "p-q" });
    await seed({ status: "SUCCEEDED", promptId: "p-done" });
    await seed({ status: "RUNNING", promptId: null });
    const ids = await impl.listActivePromptIds();
    expect(ids.sort()).toEqual(["p-q", "p-run"]);
  });
});
