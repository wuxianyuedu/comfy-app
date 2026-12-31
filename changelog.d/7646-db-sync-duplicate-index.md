## Fixed

- **schema 同步遇到「重建表」计划永远不收敛（ISSUE 7646）**：drizzle-kit 0.31.11 为「ALTER 加列后补外键」的表生成重建计划时会把同名索引列两遍，第二批 `CREATE INDEX` 撞 `already exists` 中断整批，`--force` 确认后状态仍恒 stale。修法：`db-push-core.mjs::normalizeCreateIndexes` 按索引名去重（保留首次出现），`db-schema-state.mjs` 的 force 分支在计划含重复索引时用 `applyDuplicateIndexPlan` 按归一后的同一份 DDL 单事务落地（外键开关由连接统一处理），跳过重复语句并逐条打印可行动提示，随后 dry-run 复核收敛并登记指纹。补去重单测与「带加列 + 外键 + 索引的旧库收敛到 ready」回归用例。
