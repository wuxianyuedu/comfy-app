## Added

- **AI 原生开发流程第二阶段（任务合同、风险分级与过程账本，#8228 / #8229）**：
  - 新增 `pnpm ai:task start/status/list`：按目标生成任务合同（`.workbuddy/tasks/<taskId>/contract.json`）、按声明路径推断 R0..R3 风险与审批矩阵、默认建 `.worktrees/<taskId>` 隔离工作树与 `feat/<taskId>` 分支。
  - 新增任务过程账本 `.workbuddy/runs/<taskId>/events.jsonl` 与 `summary.json`（事件白名单、凭据脱敏、单事件 8KB 上限、单文件 5MB 轮转）；`ai:brief` / `ai:verify` 在 `COMFY_AI_TASK_ID` 绑定时自动追加 `context_loaded` / `verification` / `failure` / `retry` 事件。
  - 新增 `pnpm ai:report --since <窗口> --json` 聚合读账：门禁失败 Top、失败原因 Top、重试、CI 往返、人工介入与首红原因。
  - `pnpm report:session --run <taskId>` 直接按任务账本生成汇报骨架，保留既有 `--range` 入口。
  - `AGENTS.md`、`docs/guides/DEV-QUERIES.md` 与判据执行者台账同步登记新入口；补 `tests/ai-task-phase2.test.ts` 覆盖风险分级、合同、脱敏与聚合。

## Fixed

- `gates:which --json` 入口改用 `process.exitCode` 等待 stdout 冲刷，避免大 JSON 在 Linux CI 管道中截断。
