/**
 * tests/harness/test-db.ts — 旧数据面 API 的 harness 兼容出口。
 *
 * 新用例优先用 `tests/harness` 的 `createTestDb()`（上下文 API）或 `createCaller()`；
 * 这里保留旧 `createTestDb(): TestDb` 等原始数据面导出，供仍走旧建库形态的存量用例
 * 与 `tests/helpers/test-db.ts` 转发层使用。
 */
export { armStatementFailure, createTestDb, getTestDb } from "./test-db-state";
export {
  insertRawLlmConfigRow,
  seedFilm,
  seedProduction,
  seedProject,
  seedRemoteModel,
  seedTask,
  seedUser,
  seedWorkflowTemplate,
} from "./test-db-seed";
export type {
  SeedRemoteModelInput,
  SeedTaskInput,
  SeedWorkflowTemplateInput,
} from "./test-db-seed";
export type { Row, TestDb, TestTables } from "./test-db-schema";
