## Changed

- **拆文件第三十八刀：`server/api/routers/workflow-mutations.ts` 726 → 四份**。
  - `workflow-mutations-shared.ts`（79 行）：**共用件** —— 按模板 id 的写互斥、建模板撞唯一索引的
    409 归一、坐标覆盖表形状判据、name / taskType 两个归一出口。
  - `workflow-mutations-update.ts`（303 行）：局部更新（PATCH）—— 模板列 / 标签 upsert /
    标签关联重挂收在同一 immediate 事务。
  - `workflow-mutations-restore.ts`（178 行）：两个「从来源重新装上」—— `resync`（本地工作流重扫
    来源）与 `updateFromJson`（在线工作流吃新 JSON）。
  - `workflow-mutations.ts`（226 行）：新建 / 删除 / 启停三件与 `workflowMutationProcedures` 的拼装。

  procedure 的名字与 `workflowMutationProcedures` 的键一字未变；`workflowUpdateMutex` 按原路径
  再导出（`workflow-copy` 从本文件取它）。

## Fixed

- **四条挂账归零**：`max-lines`、`max-nested-callbacks` 1 处（标签 × 模式的占用判断抽成
  `modeClashOf`，事务回调少一层嵌套）、`typescript/no-unnecessary-condition` 1 处
  （`posMap?.[pid]` —— 该表已由 `isPositionMap` 收窄成 `Record<string, [number, number]>`，
  索引处的 `?.` 是死的；写成 `posMap[pid] !== undefined` 保留「没有这一格」的语义）。

判据文案未改：拆件只搬位置，注释与结论口径逐字保留。
