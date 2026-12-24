## Fixed

- **工坊 MCP 工具清单三处漂移收口（#7040）**：`docs/workshop-mcp.md` 工具表补齐漏掉的评审 / 重出 7 个工具；`docs/product/{overview,feature-catalog,feature-specs}.md` 不再写死工具数量，统一指向 `docs/workshop-mcp.md` 工具表；`SERVER_INSTRUCTIONS` 改为按工具族覆盖全部已注册工具，并补充推荐用法（自主成片前先预估、改剧本先预览影响面再选择性重生成、长任务用 `taskId` 轮询）。新增 `src/server/mcp/workshop-mcp-inventory.test.ts`，经真实 `tools/list` 对账「文档工具表 == 实际注册集合 == instructions 覆盖集合」，新增工具漏改文档或 instructions 提到未注册工具名都会红。
