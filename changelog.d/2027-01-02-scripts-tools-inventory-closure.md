## Changed

- **scripts / tools 治理闭环**：`scripts:inventory --check` 认 gate executor ledger 与 on-demand duties 的按需登记（不再把合法按需脚本误判为仅自身用例），并接入重档静态判据；`tools:check` 增加 `tools/scripts/README.md` 入口/逻辑对照表与磁盘、注册表的一致性校验；同时修正 scripts 盘点基线与 tools 文档的过期描述。
