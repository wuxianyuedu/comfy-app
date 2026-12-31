/**
 * tests/harness/db.ts — 统一测试数据库脚手架入口。
 *
 * 包一层 `tests/helpers/test-db.ts` 的内存 SQLite + Drizzle 实例，提供显式的
 * `reset()` / `dispose()` 与绑定到当前实例的 `seed` 工厂，避免各用例重复拼
 * `createTestDb()` + 清理样板。迁移期旧的 `tests/helpers/test-db.ts` 仍可直接用。
 */
import {
  armStatementFailure,
  createTestDb as createMemoryTestDb,
  getTestDb,
  insertRawLlmConfigRow,
  seedFilm,
  seedProduction,
  seedProject,
  seedRemoteModel,
  seedTask,
  seedUser,
  seedWorkflowTemplate,
  type TestDb,
} from "../helpers/test-db";

export type HarnessTestDb = TestDb;

export type TestDbSeed = {
  film: (input: Parameters<typeof seedFilm>[1]) => ReturnType<typeof seedFilm>;
  production: (input: Parameters<typeof seedProduction>[1]) => ReturnType<typeof seedProduction>;
  project: (input: Parameters<typeof seedProject>[1]) => ReturnType<typeof seedProject>;
  remoteModel: (input: Parameters<typeof seedRemoteModel>[1]) => ReturnType<typeof seedRemoteModel>;
  task: (input: Parameters<typeof seedTask>[1]) => ReturnType<typeof seedTask>;
  user: (input: Parameters<typeof seedUser>[1]) => ReturnType<typeof seedUser>;
  workflowTemplate: (
    input: Parameters<typeof seedWorkflowTemplate>[1],
  ) => ReturnType<typeof seedWorkflowTemplate>;
};

/** 一次测试库生命周期：实例 + 清理出口 + 绑定该实例的 seed 工厂。 */
export type TestDbContext = {
  /** 底层内存 SQLite Drizzle 实例（与 `~/server/db` 替身共用）。 */
  db: HarnessTestDb;
  /** 关闭底层 SQLite 连接并清空当前实例（幂等）。 */
  dispose: () => void;
  /** 清空所有表、SQL trace 与语句钩子（每条用例之间调用）。 */
  reset: () => void;
  /** 绑定当前实例的 seed 工厂。 */
  seed: TestDbSeed;
};

export type CreateTestDbOptions = {
  /** 建库后立刻执行的 seed 回调（抛出时不会留下未清理的实例）。 */
  seed?: (db: HarnessTestDb) => void;
};

/**
 * 建一个独立的测试库上下文。默认兼容全局 `getTestDb()` / `makeCtx()`：
 * 创建后即成为当前测试文件的活动实例；用完调用 `dispose()` 释放连接。
 */
export function createTestDb(options: CreateTestDbOptions = {}): TestDbContext {
  const db = createMemoryTestDb();
  let disposed = false;
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    db.$dispose();
  };
  try {
    options.seed?.(db);
  } catch (error) {
    dispose();
    throw error;
  }
  return {
    db,
    dispose,
    reset: () => {
      db.$reset();
    },
    seed: {
      film: (input) => seedFilm(db, input),
      production: (input) => seedProduction(db, input),
      project: (input) => seedProject(db, input),
      remoteModel: (input) => seedRemoteModel(db, input),
      task: (input) => seedTask(db, input),
      user: (input) => seedUser(db, input),
      workflowTemplate: (input) => seedWorkflowTemplate(db, input),
    },
  };
}

export { armStatementFailure, getTestDb, insertRawLlmConfigRow };
