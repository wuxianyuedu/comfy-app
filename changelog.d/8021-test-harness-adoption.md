## Changed

- **`tests/helpers/test-db` 的数据面迁入 `tests/harness`**：实现拆分到 `tests/harness/test-db-schema.ts`、`test-db-state.ts`、`test-db-seed.ts`，`tests/harness/test-db.ts` 保留旧数据面 API，旧 `tests/helpers/test-db.ts` 仅留 `@deprecated` 转发；业务测试的旧入口引用统一迁到 `tests/harness`。
- **`check-legacy-test-helpers.cjs` 收紧豁免面并优化盘点**：`tests/helpers/**` 下的测试文件不再整目录豁免；`--report` 改为一次 `git ls-files` + 直接读工作区文件，并输出 `tests/harness` 采用量读数，不再逐文件起 `git show`。
- 测试指南与规范 §11.29 的分批迁移清单更新为四批完成状态。
