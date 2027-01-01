## Added

- **AI 原生开发流程第一阶段（入口统一，主单 #8229，并单 #8227 / #8225 / #8230）**：
  - `pnpm gates:which --json` 输出单个机器可读 JSON 文档（门禁 / 用例 / 规范 / E2E 四问 + `nextAction`）；失败路径错误走 stderr、stdout 仍是单个 JSON（#8227）。
  - `pnpm test:affected --json` 收敛为单个 JSON 信封（`stage` / `selection` / `logs` / `nextAction`），子进程日志改走 stderr，不再把散文混进 stdout（#8227）。
  - 新增薄封装 `pnpm ai:brief`（`--changed` / `--json`：拼既有四问成开工上下文包）与 `pnpm ai:verify`（`--json`：把 `verify:changed` 各档归一成 `gates[]` + `nextAction`，判据与退码不变）（#8229）。
  - `AGENTS.md` 增补「日常闭环入口」：`ai:brief` / `ai:verify` / `verify:changed --json` / `test:affected --json` / `worktree:add` / `ship`，并由 `tests/ai-entrypoints.test.ts` 与 `package.json` 双向对账（#8225）。
  - `docs/guides/DEV-QUERIES.md` 的 POSIX-only 示例改为跨平台入口：新增 `pnpm dev:query`（`type-errors` / `find` / `scripts` / `clean-next-types`），环境变量段给 PowerShell 与 sh 两栏，并由 `tests/dev-queries-portability.test.ts` 静态守门（#8230）。

## Fixed

- **`doc:lines --check --staged` 不再把合并进来的上游增长算成当前提交的越线**：合并提交里暂存面相对每个父提交取最大基线行数，只有合并本身再加行才判红；补合并态回归用例。
