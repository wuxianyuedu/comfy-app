## Changed

- **「全规则档」A 批第四块：`react/purity`（3 处）与 `react/immutability`（9 处）清零，零台账禁用**
  （挂账 23 → 21 条）。两族是 React Compiler 语义，口径只有一条：**渲染期只读、提交之后才写**。
  - `react/purity`：`WorkflowVersionsTab` 的 `new Date()` 与队列的「今天零点」都改成挂载时
    `useState(() => …)` 取一次（前者标了「不挂定时器」的理由）；`queueStats(buckets, new Date())`
    改成吃同一个零点对象 —— 既去掉不纯调用，也消掉「两张查询用两个边界」的可能。
  - `react/immutability`：`seededFor` 这把 ref 的写入口收回到持有它的 `use-workflow-io`
    （导出 `resetSeededFor()`），回调簇与生成面板不再拿 ref 去写 `.current`；
    `use-stable-history-tasks` 与队列统计的「上一版结果」缓存从 `useState` 对象搬到
    **模块级 WeakMap**（按实例令牌分桶），渲染期只读、写入在 `useEffect`；
    `UseRfTableWriters.test` 的观测棚改成 `onReady` 回传，不再由子组件写父级的 `sink.current`。
- `useQueueMonitor` 因上述改写顶到 415 行（函数长度硬闸 ≤400），把「今天零点 + 统计查询 +
  去重」整段抽成 `hooks/use-queue-summary.ts`；`sameStats` 随之搬进 `queue-monitor-config.ts`
  （两个 hook 都要用，留在 monitor 里会成环）。
- 两条规则同批登记进「已清零规则集」闸（`ZERO_RULES` 53 → 55 条）。
- 台账 §4.2 记本批进度。

## Verified

- `pnpm lint`（全仓 `--type-aware --deny-warnings`）exit 0；`check-oxlint-zero-rules` 55 条 0 命中。
- `pnpm typecheck` 0；受影响用例 30 份 229 条全绿（含 `summary-stability` 与
  `use-stable-history-tasks` 两个专门盯这两处缓存的用例）。
