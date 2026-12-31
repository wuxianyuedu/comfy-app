## Changed

- 统一测试脚手架的公开入口补齐前端基建（`createTestQueryClient` / `setupTrpcServer` / `forwardForTest` / `createTestTRPC` / `testTrpcEndpoint`），并把已迁的前端渲染 / MSW / 测试 router 用例（`ModelLibrary.integration` 等 7 份）改从 `tests/harness` 取。
- `tests/helpers` 四份公共基建（`test-db` / `render-with-providers` / `trpc-msw` / `test-trpc`）加 `@deprecated` 指引，指向 harness 的同名入口。

## Added

- 新增「旧测试基建引用只减不增」门禁 `check-legacy-test-helpers`（pre-commit D0）：逐份文件比暂存面与 HEAD 引用这四份旧基建的站点数，计数增长或新文件带引用即阻断；`--report` 出存量趋势，自测 `tests/check-legacy-test-helpers.test.ts`。
- 测试指南与规范 §11.29 补「旧入口 → harness 对照表」与四批迁移清单。
