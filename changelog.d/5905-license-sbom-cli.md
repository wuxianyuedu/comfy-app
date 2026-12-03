## Fixed

- **`license:check --json` 恢复为真正的布尔开关**（ISSUE #5905）。此前末尾的裸 `--json` 因解析器读取下一参数而被忽略，传占位值后又会在 JSON 前混人人读摘要。现在 stdout 是单一可解析 JSON，包含 `componentCount / ok / denied / unknown`；默认人读摘要、deny 退 1 与 unknown 不阻断的口径不变。
- **`sbom:generate --help` / `license:check --help` 不再直接执行采集**。帮助退 0；未知参数、位置参数、缺失选项值及不适用选项明确退 2 并打印用法。参数解析改用 Node 内置 `parseArgs`，未引入新依赖。
