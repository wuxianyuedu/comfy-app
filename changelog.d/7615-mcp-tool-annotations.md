## Added

- 工坊 MCP 的每个工具在 `tools/list` 中都带 `annotations`（`readOnlyHint` / `destructiveHint` / `idempotentHint`），由 `src/server/mcp/mcp-tool-annotations.ts` 统一提供。
- 删除、整幅覆盖、`force` 重生成、取消与 run 控制等破坏性工具补齐后果描述：写明覆盖或中止的内容、是否可恢复，以及不会连带删除绑定项目（或明确删除范围）。
- 新增 `tools/list` 判据：每个工具必须带完整 annotations，只读集合与破坏性集合精确对账且互斥，破坏性工具描述必须包含后果与项目范围说明。
