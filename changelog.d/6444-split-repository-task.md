## Changed

- **拆文件第二十九刀：`core/repository-task.ts` 880 → 三份**（沿用本家族既有的「段工厂 +
  类里 delegate」口径，与 `repository-task-impl` 那两刀同形）。
  - `repository-task-reads.ts`（279 行）：**只读读侧** —— 五个计数 / 汇总口径（总数、状态计数、
    今日计数、排队位次、总览聚合）+ 执行进度两件 + SSE 快照 + 状态栏两件。
  - `repository-task-writes.ts`（210 行）：**建行与重排** —— `createQueued`、
    `createQueuedForShotIfNoActive`、`reorderQueuedForUser`（含间隙不足时的事务重排）。
  - `repository-task.ts`（555 行）：`TaskRepository` 类本体 —— 列表 / 详情 / 执行链 delegate
    那一族，加上前两份的 `readonly` 段对象与逐方法委托。

  类是公开面：方法名、参数与返回类型一字未变（委托签名走 `Parameters<TaskReads["x"]>` /
  `ReturnType<…>` 反推，与段对象单点绑定 —— 同本类下方 16 个 exec-chain 方法的做法，
  避免两处漂移）。

## Fixed

- **两条挂账归零**：`max-lines` 1 份、`curly` 4 处（`reorderQueuedForUser` 里那四条
  `if (…) return …;` —— `--fix` 加花括号；拆后三份都 ≤400 行，改动不再撞 R5 收缩棘轮）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
