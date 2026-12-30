## Added

- **测试分层命令（#7913）**：新增 `pnpm test:unit`、`pnpm test:integration`、`pnpm test:gates`；默认 `pnpm test` 改走 `vitest.fast.config.ts`，只跑 unit + integration，gate/CI 脚本测试不再挤占日常反馈环。
- 分层归属统一由 `scripts/affected-tests/test-layers.mjs` 判定（gate：`tests/` 下引用 `scripts/**` 或门禁/CI/ship 目录；integration：`*.integration.test.*`、`tests/integration/**`、`src/server/**`、`src/app/api/**` 等；其余 unit），`tests/test-layers.test.ts` 判每个用例恰好落一层。

## Changed

- 全量入口 `pnpm test:full` / `pnpm test:coverage` 仍走 `vitest.config.ts` 收集全部层（含 gate）；gate 层可按需用 `pnpm test:gates` 单独跑。
