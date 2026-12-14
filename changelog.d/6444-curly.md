## Changed

- **「全规则档」B 批第一段：`curly` 清 386 处 / 108 份**（`oxlint --fix`；`for (…) if (…) …`
  形态有两处产出畸形块，`workflow-local-diff.ts` 手工整理）。
- 剩 13 份 / 68 处**本批不清**：它们都在 >500 行文件上，加花括号必然增长行数，撞 R5 收缩棘轮
  （「改过的超限文件不得增长」）。出口是随这些文件的拆件一起清 —— 挂账名单 `curly.mjs`
  从 121 行删到 13 行，处数按实测重写。
- `scripts/ci/ci-ga-logs-relay.mjs`：加花括号后撞 `max-lines` 400，`resolveRelayContext` 的六条前提
  收成 `REQUIREMENTS` 表、末段 `if/return` 收成三元，回到 400 行内。
