## Changed

- **拆文件第二十一刀：`studio/queue/hooks/use-queue-monitor.ts` 800 → 四份**。
  - `use-queue-monitor-types.ts`（113 行）：契约层 —— 分页常量、状态筛选 → 查询参数的
    映射，以及视图只消费的那两份形状（`RunningCardView` / `QueueMonitorController`）。
  - `use-queue-batch-actions.ts`（138 行）：勾选状态与批量取消 / 批量置顶 / 重试全部失败。
  - `use-queue-aux-actions.ts`（184 行）：单条辅助动作 —— 取消全部 / 上移 / 移到指定位置 /
    重试 / 暂停 / 日志弹窗 / 详情展开。
  - `use-queue-monitor.ts`（424 行）：含同一份入口 —— 列表查询、统计、筛选与 controller 拼装，
    并原样转出契约层。

  方向单一：入口读两个动作族，动作族只收参数（`action` / `report` / mutation 都是入参，
  不反向读入口）。`useQueueMonitor()` 的签名与返回形状零改动。

## Fixed

- **三条挂账归零**：`max-lines` 1 份；`curly` 15 处（拆后最大一份 424 行，`--fix` 加花括号
  不再撞 R5 收缩棘轮）；`typescript/no-unnecessary-condition` 2 处（两份 React Query 的
  `dataUpdatedAt ?? 0` —— v5 的类型已是非空 `number`，`??` 是死分支）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
