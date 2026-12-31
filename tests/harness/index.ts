/**
 * tests/harness/index.ts — 统一测试脚手架公开入口。
 *
 * 业务用例优先从这里导入：数据库（`createTestDb`）、tRPC caller
 * （`createCaller`）、临时仓库（`createTempRepo`）、前端渲染与 MSW 基建
 * （`renderFeature` / `createFeatureServer` / `createTestQueryClient` /
 * `setupTrpcServer` / `createTestTRPC` / `testTrpcEndpoint`）、边界 fake
 * （`createFakeComfy` / `createFakeClock` / `createFakeIds`）与 Vitest fixture
 * （`test` / `expect`）。
 */

export { createCaller, type CreateCallerOptions } from "./caller";
export {
  createTestDb,
  type CreateTestDbOptions,
  type HarnessTestDb,
  type TestDbContext,
  type TestDbSeed,
} from "./db";
export {
  createFakeClock,
  createFakeComfy,
  createFakeIds,
  type FakeClock,
  type FakeComfy,
  type FakeComfyCompleteOptions,
  type FakeComfyOptions,
  type FakeComfyPrompt,
  type FakeIds,
} from "./fakes";
export { expect, test, type HarnessFixtures } from "./fixtures";
export {
  createFeatureServer,
  createTestQueryClient,
  createTestTRPC,
  forwardForTest,
  renderFeature,
  setupTrpcServer,
  testTrpcEndpoint,
  type FeatureServer,
  type RenderFeatureOptions,
} from "./render";
export {
  armStatementFailure,
  getTestDb,
  insertRawLlmConfigRow,
  seedFilm,
  seedProduction,
  seedProject,
  seedRemoteModel,
  seedTask,
  seedUser,
  seedWorkflowTemplate,
  type Row,
  type SeedRemoteModelInput,
  type SeedTaskInput,
  type SeedWorkflowTemplateInput,
  type TestDb,
  type TestTables,
} from "./test-db";
export {
  createTempRepo,
  DEFAULT_TEMP_REPO_PACKAGE_MARKER,
  type TempRepo,
  type TempRepoHandle,
  type TempRepoOptions,
} from "./temp-repo";
