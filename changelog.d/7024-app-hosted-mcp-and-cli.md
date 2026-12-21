## Added

- 应用内托管工坊 MCP（`POST /api/mcp`，Streamable HTTP、无状态、随应用启停、只绑回环）与随桌包分发的 `scripts/platform/agent-film.mjs` CLI；设置页新增「AI 指挥」分区展示 MCP 地址、CLI 路径与示例命令，一键复制。
- 分发版 AI 指挥入口的构建期护栏：CLI 与它的端口解析依赖登记进 standalone 白名单，装配后逐件断言产物在位。
