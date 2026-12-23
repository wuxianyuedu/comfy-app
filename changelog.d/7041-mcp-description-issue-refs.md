## Fixed

- **MCP 工具描述与可达面注释不再带 tracker 号**：清理 `src/server/mcp/**` 工具描述 / 注释及 `src/server/workshop/**` 服务端注释里的历史编号，改为就地写清结论；`tools/list` 回包中的工具名、描述与入参 schema 里不再出现 `#` 加编号的假出处。防回潮：`check-issue-refs.mjs` 对 `src/server/mcp/**` 按整文件扫（改动即判，不再只看新增行），`workshop-mcp-inventory.test.ts` 同时校验 `tools/list` 外发文本与 `SERVER_INSTRUCTIONS` 无 tracker 引用。
