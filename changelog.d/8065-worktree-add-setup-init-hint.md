## Fixed

- `pnpm worktree:add` 补齐新检出最小可运行初始化：
  - 新增 `--setup`：建树后自动在新树里依次跑 `pnpm install --frozen-lockfile` → `pnpm env:init`
    → `pnpm db:push`，任一步失败退 1 并点明失败步骤与手工重跑命令（worktree 保留）；
  - 不加 `--setup` 时提示写全三步与缺 `.env` 的后果（`Invalid environment variables`），
    不再只提每树自装依赖；
  - 抽出 `parseWorktreeAddArgs` / `formatWorktreeCreated` / `worktreeSetupPlan` /
    `runWorktreeSetup` 纯函数，`--setup` 解析、执行顺序、失败短路与提示文案均有同域用例覆盖。
- `docs/standards/15-附录.md` §15.7 同步 `--setup` 与最小可运行初始化三步说明。
