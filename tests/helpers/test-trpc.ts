/**
 * tests/helpers/test-trpc.ts — 兼容转发层（实现已迁入 `tests/harness/test-trpc`）。
 *
 * @deprecated 新用例从 `tests/harness` 取 `createTestTRPC()` / `testTrpcEndpoint()`；
 * 本文件只保留旧路径转发，不再承载实现（`scripts/gates/check-legacy-test-helpers.cjs` 按引用只减不增判）。
 */
export { createTestTRPC, testTrpcEndpoint } from "../harness/test-trpc";
