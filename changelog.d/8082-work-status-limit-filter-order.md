## Fixed

- **`pnpm work:status --limit N` 的截断改为「先筛选、再截断」**（`scripts/work-status/work-status-core.mjs`）：
  此前 `buildOverview` 先 `withLimit(issues, limit)` 再交给 `claimsCell` 过滤 `处理人:<我的短名>`，
  开放工单多于 limit 且领取中的单排在截断线之外时，`claims` 会显示成空 —— 读出「我没有领取中的单」的假象。
  现在三格（领取中 / 待处理高优 / CI 红单）都在全量开放工单上筛选，再各自 `capped(limit, rows)`；
  高优与 CI 红单此前完全没有吃 `--limit`（拿的是全量 issues），同批收口。
- **渲染层不再留无效的 `limit: 0` 入参**（`scripts/work-status/work-status.mjs`）：截断只发生在一处
  （建格时），`renderCell` 只渲染拿到的条目。
- 判据：`tests/work-status.test.ts` 补 3 条 —— 领取单排在 limit 之外仍要列出来（`limit: 1` 下命中第 3 条）、
  高优与 CI 红单在 `--limit 1` 下各只列 1 条且 `limit: 0` 不限、`buildOverview` 端到端按 `limit: 1` 走通三格。
