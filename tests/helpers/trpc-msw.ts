/**
 * tests/helpers/trpc-msw.ts — 兼容转发层（实现已迁入 `tests/harness/trpc-msw`）。
 *
 * @deprecated 新用例从 `tests/harness` 取 `setupTrpcServer(router)`（或 `createFeatureServer(router)`
 * 起停 / 重置句柄）与 `forwardForTest(...)`；本文件只保留旧路径转发，不再承载实现
 * （`scripts/gates/check-legacy-test-helpers.cjs` 按引用只减不增判）。
 */
export { forwardForTest, setupTrpcServer } from "../harness/trpc-msw";
