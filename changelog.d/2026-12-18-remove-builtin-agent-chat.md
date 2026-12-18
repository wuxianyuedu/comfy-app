## Removed

- 移除应用内内置的「创作指挥 Agent」对话工具（右下角可拖动浮层 / 对话 hook / POST /api/agent/chat / src/lib/agent 整套），AI 指挥统一走 pnpm agent:film CLI 与工坊 MCP（stdio/HTTP）；run 引擎与画布/工坊操纵台保留，仍是 CLI/MCP 的被暴露对象。同步清理门禁台账（覆盖率门槛 / oxlint 存量 / visual-rhythm）与规范里的活跃引用，历史审计与 changelog 作为既成记录保留。
