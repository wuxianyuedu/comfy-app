## Changed

- **拆文件第二十八刀：`core/repository-task-impl.ts` 810 → 三份**（沿用本文件既有的
  「段工厂 + 主工厂 `...` 并入」口径，与 `-logs` 那一刀同形）。
  - `repository-task-impl-ownership.ts`（61 行）：**归属守卫** —— SQL 侧 `ownedBy`、
    内存侧 `isOwnedBy`、回收器要的补集清单 `KNOWN_CLAIM_MODES`、`TaskClaimMode`，
    以及生图暂停态与「一次收口写入的结果」四态。
  - `repository-task-impl-queue-scan.ts`（370 行）：**队列领取 / 孤儿扫描 / 产物落表**
    这一组（`createQueueScanSection`）。
  - `repository-task-impl.ts`（421 行）：主工厂 —— 单条任务的执行写入（`writeGuard` /
    `classifySkipped` / `claimStamp`）+ 两处 `...` 并入。

  `TaskRepoImpl` 的形状与 `createTaskRepoImpl` 的签名一字未变，调用方零改动。

## Fixed

- **一条挂账归零**：`max-lines` 1 份。
- 判据文案未改：拆件只搬位置，注释与结论口径逐字保留（`ownedBy` 那条「一条行的归属
  判定必须全局只有一个定义」的注释跟着判据一起搬进归属件）。
