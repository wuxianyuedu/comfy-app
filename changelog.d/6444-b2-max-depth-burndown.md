## Changed

- **「全规则档」B 批第二块：`max-depth` 清 12 处 / 12 份**（挂账 45 → 33 份，处数 127 → 114）。
  只做「深度 5」（超标一层）且不受 R5 收缩棘轮约束的文件；深度 6–8 的 13 份与 >500 行的
  文件留给拆文件那一批（在那里抽子文件才顺带把深度降下来，单独抽反而撞 R5）。
  改法三条，判据字面一个没改：
  - **抽内层函数**：`bareCallProblems`（updater-purity）、`r1Problem`（file-structure）、
    `grewEntries`（scripts-typecheck）、`resolveEntryFromTag`（screen-inventory）、
    `changedRow`（lock-diff）、`collectFsWriteBindings`（idempotency-scan）、
    `logShallowReadFailure`（mirror-hosted-await）、`mergeStateVerdict`（ship-preflight）、
    `recordNodeSample`（a11y 用例）、`countTableRows`（db-schema-state）、
    `staleEntryLine`（freshness-ledger）。
  - **合并条件 + 具名常量**：`use-task-step-log-stream` 的「失败状态才补 error 日志行」与
    外层 `error` 判据并成一句，三连 `||` 收成 `FAILURE_STATUSES`。
  - **早退**：`ship-preflight` 的合并态结论改成「red / green / null」三态一处返回。
- 同批复核：这次重构没有让 `no-shadow` 冒出新的命中（按文件逐条与挂账名单比对）。
