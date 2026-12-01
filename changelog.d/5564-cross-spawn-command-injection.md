## Fixed

- **修复 `cross-spawn` Windows 命令注入漏洞（GHSA-ghv9-86vm-4v8m，critical，ISSUE #5564）**：
  该包在 Windows 上派生 `.bat` / `.cmd` 时未正确转义参数，可被构造出命令注入；
  受影响区间 `>=7.0.0 <7.1.0`，首修版 7.1.0。它是传递依赖（`eslint > execa` 与
  `@modelcontextprotocol/sdk` 都声明 `^7.0.x`），本仓没有直接 import，故按 §13.5.9
  用带 major 的 `overrides`（`cross-spawn@7: 7.1.0`）抬到 advisory 给的最小可达修复版，
  manifest 与 lockfile 同批更新。`pnpm audit` 中该 high/critical 告警由 1 条降到 0。
