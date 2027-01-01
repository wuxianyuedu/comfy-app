## Added

- **AI 开发过程日志 + 按周聚合报告（`pnpm dev:report`）**：每次 AI 开发任务自动产出结构化
  过程事件（本机 append-only JSONL，落 `.tmp/agent-runs/<日期>/<run-id>.jsonl`，`.tmp/` 已在
  `.gitignore` 里 ⇒ 不进 Git 状态）+ 一份人读摘要 `summary.md`，并尽量关联工单 / 分支 /
  commit / PR（缺失时如实标「未关联」）。事件字段：时间戳、run id、阶段（九阶段词表）、
  工具名、命令与 cwd、退出码、耗时、改动文件清单、门禁/测试四态结果、失败重试、用户介入、
  大输出的 sha256 引用、最终状态。
- **两条自动采集链路**（机械采集，不靠 AI 写日记）：`.githooks/pre-commit` 收尾那一格的
  `scripts/agent-runs/record-commit.mjs`（一次提交 = 一条 `commit` + 每个门禁步骤一条
  `gate`，恒退 0 不拦提交），与代理宿主 PostToolUse 钩子 `scripts/agent-hooks/run-log.mjs`
  （工具名 / 命令 / cwd / 退出码 / 耗时，fail-open 恒退 0）。三处写同一份 JSONL。
- **`pnpm dev:report`**（`scripts/agent-runs/dev-report.mjs`）：按时间范围（`--last 7d|24h|2w`
  或 `--since <日期>`）给出每任务耗时分布、门禁/测试四态计数、失败重试、用户介入、等待、
  返工、首次通过率与 Top 摩擦点（每条指回原始 run 日志）；`--json` 机器读、`--run <run-id>`
  看单份摘要、`--prune [--keep-days N]` 按保留期清理、`record` 手工补录。
- **口径硬化**：脱敏（敏感键 / 凭据形状 / URL 内嵌口令一律 `***`，`.env` 类路径剔除）、
  大输出只留截断预览 + sha256、保留期默认 30 天，全在 `scripts/agent-runs/agent-run-core.mjs`
  一处实现；聚合把「没跑到」与「绿」分四态，「一条门禁事件都没有」的 run 进 `noGateRuns`
  **不算通过**、首次通过率给 `null`（屏上写「未测到」）。配 `docs/guides/dev-report.md`
  与 `tests/agent-runs.test.ts`（25 条）。
