## Added

- **工坊 CLI（`agent:film`）使用指南（#7042）**：新增 `docs/guides/agent-film-cli.md`，覆盖前置条件与端口解析、最短路径（列项目 → 发起 → 批准 → 取成片）、命令模式、旗标全表、退出码、与 MCP 的分工交接、常见失败与出口，以及照 playbook 五步走的命令序列；登记进 `docs/README.md` 总览表、`README.md` 常用脚本与 `scripts/docs/doc-facts.cjs` 的 `SCOPED_DOCS`。`--help` 补齐并导出，`tests/agent-film-options.test.ts` 新增对账用例：`--help` 与指南里出现的 `--旗标` 集合必须等于 `parseArgs` 认识的旗标集合。
